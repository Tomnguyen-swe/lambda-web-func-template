# CatGPT

[Try CatGPT](https://catgpt.stream) · [Explore the architecture](docs/architecture.dot.png?raw=true) · [Setup, API and deployment](docs/operations.md)

CatGPT is a serverless chat application that generates and streams cat replies. An Express API on AWS Lambda handles authenticated requests. Amazon SQS decouples reply generation from the HTTP request, and a separate Lambda persists each reply before streaming it to the browser.

**Cloudflare D1 is the system of record.** Upstash Redis serves two independent purposes. A bounded list accelerates reads of recent messages, while Pub/Sub delivers live reply chunks. The browser maintains a separate in-memory cache for conversation switching.

## System architecture

Cloudflare DNS routes traffic to Amazon CloudFront. AWS WAF filters requests, and Amazon Cognito supports password and Google sign-in. The web Lambda verifies the session and scopes database queries and Redis keys to the authenticated user. Terraform provisions the infrastructure, IAM roles and versioned deployment packages in S3.

CloudFront caches the public logo and icons for up to 30 days and the web manifest for one day. One `/public/*` behavior covers files in `src/public/`. Express checks the session before serving the HTML app shell at `/` and direct chat links. Those routes and the API bypass shared caching. A [CloudFront Function](terraform/modules/dns/edge.tf) strips Lambda log stream and request identifiers on viewer responses. CloudFront skips this function on origin errors (HTTP 400 and above).

The [infrastructure diagram](docs/architecture.dot.png?raw=true) traces request processing in steps 1–5, CloudWatch and SNS alerts in steps 6–8, and scheduled message cleanup in steps 9–11.

<details open>
<summary>Expand or collapse the diagram</summary>

<a href="docs/architecture.dot.png?raw=true"><img src="docs/architecture.svg" width="100%" alt="CatGPT architecture showing CloudFront, Cognito, the web Lambda, SQS reply processing, Redis streaming, nightly EventBridge cleanup in D1, and CloudWatch alerts through SNS"></a>

</details>

[Zoomable SVG](docs/architecture.svg) · [Editable draw.io file](docs/architecture.drawio) · [TerraVision graph](docs/architecture.tvg.json) · [Flow annotations](docs/architecture.annotations.yml)

## Message write path

A completed turn normally requires **two D1 requests**. Each Lambda issues one insert and uses SQLite’s `RETURNING` clause to obtain the persisted row. Cache maintenance requires no additional D1 request.

1. **Persist the user message.** The [Express route](src/middleware/messages.ts) accepts the chat ID and message text. The [insert](src/models/messages.ts) checks ownership against active chats and assigns the user role. It returns the saved row with its ID, timestamps, pagination key and preceding message ID.
2. **Subscribe before enqueueing.** The web Lambda waits for Redis to confirm a subscription on the user message ID. It then [sends the saved row and authenticated user ID to SQS](src/lib/sqs.ts). This ordering prevents a fast worker from publishing before the subscriber is ready.
3. **Persist the assistant reply.** The [worker](triggers/ai.mjs) generates the complete response and inserts it only if the original message still belongs to an active chat. The assistant ID is derived from the user message ID.
4. **Update the first-page cache.** The worker combines the queued user row with the returned assistant row and writes both to Redis in one transaction.
5. **Stream the saved response.** The worker publishes chunks followed by a completion marker. The web Lambda forwards the saved user row and reply events as newline-delimited JSON (NDJSON). Disconnecting the browser after enqueueing does not cancel the worker.

## Message caching and pagination

### First-page prefetching

CatGPT prefetches **only the newest 30 messages** of a conversation. The goal is to finish the read before the user selects a chat. Older pages load on demand when the user scrolls up.

The [browser prefetcher](src/frontend/src/chats/prefetch.js) queues up to three recent conversations, excluding the active chat. It starts one background request at a time during idle periods. Hovering over a sidebar entry for 150 ms moves it to the front of the queue. Prefetching pauses when the page is hidden or offline and skips scheduling when the browser reports data saver mode.

| Layer | Read policy | Miss or failure |
| --- | --- | --- |
| [Browser memory](src/frontend/src/messages/model.js) | Retain up to 20 conversations with a five-minute freshness window. Share an in-flight prefetch with a foreground navigation. | Request the first page from Express. |
| [Redis list](src/models/message-cache.ts) | Use `LRANGE key 0 29` only for the first page. Validate ownership, chat ID and message continuity. | Fetch the page from D1 and populate Redis on a miss. Bypass the cache on Redis errors. |
| [D1](src/models/messages.ts) | Serve first-page fallbacks and all older pages. Fetch one extra row to detect another page. | Report a database error to the client. |

**Example across sessions.** A user sends a message on Monday. After persisting the reply, the worker adds both messages to Redis and renews the seven-day TTL. On Tuesday, a fresh browser session has no in-memory history. An idle prefetch calls Express, which can serve a complete Redis list with zero D1 reads. If the user clicks while that request is running, the browser reuses it. If it has already completed, the browser renders the fresh page from memory without another request.

Prefetch hits never extend Redis expiration. After seven days without a write, the next prefetch can repopulate Redis from one D1 query. A sidebar prefetch can therefore start a new seven-day window on a miss, even if the user never opens that conversation.

### Bounded Redis lists with write-based expiration

Each key `messages:v2:<userId>:<chatId>` stores up to **30 individual messages**, newest first. The worker executes the following commands in a Redis transaction for each contiguous user and assistant pair.

```redis
MULTI
DEL stagingKey
LREM key 1 userRow
LREM key 1 assistantRow
LPUSH key userRow assistantRow
LTRIM key 0 29
EXPIRE key 604800
EXEC
```

The worker cancels any in-flight fill and removes matching rows that a prefetch may have already loaded from D1. Both writers serialize fields in the same order because `LREM` compares bytes. `LPUSH` places the assistant at index 0 and the user at index 1. A full list grows from 30 to 32 entries before `LTRIM` removes the oldest two. Redis executes the commands without interleaving other clients’ requests. The seven-day TTL applies to the entire key and resets on each successful pair write. Cache hits leave it unchanged, including hits from background prefetches.

### Cache-aside population on first-page misses

When a conversation expires, the next prefetch or foreground read queries D1 once. Express uses the same result to return the page and populate Redis with up to 30 individual rows for seven days. The optional 31st row supplies the predecessor ID for the oldest cached message. A short list whose oldest row still has a predecessor, or a list with a gap, triggers the same repair path. Empty results and older pages bypass population.

A short-lived per-conversation lease selects one reader to stage the fill before querying D1. Other readers can still fetch their own page. The worker and chat deletion both remove the staging key. Express uses `RPUSHX` and `RENAME` in a transaction so a canceled fill cannot recreate its staging list and overwrite a newer turn. A failed cache write still returns the D1 result to the browser.

### Keyset pagination

The [cursor implementation](src/lib/cursor.ts) encodes the resource type and last sort key in a Base64URL token. The sidebar uses `(date_created, id)` for pages of 20 chats. Message history uses `(date_created, rowid)` for pages of 30 messages. The tie-breaker preserves ordering when timestamps share the same second. Any Lambda instance can resume the query even if the boundary row has been deleted.

On a Redis hit, the oldest retained row’s `previous_id` determines whether to issue a cursor. Its timestamp and SQLite row ID define the boundary for the next D1 query. This keeps pagination consistent across storage layers without caching a 31st message.

## Consistency and failure handling

The D1 commits, SQS handoff, Redis transaction and Pub/Sub delivery are separate operations. **Idempotency applies to the assistant insert.** End-to-end delivery and cache freshness have different guarantees.

| Failure mode | System behavior |
| --- | --- |
| Subscription or enqueue fails | The user row remains in D1. A previous cached page can remain visible until another successful update or expiration. |
| SQS redelivers a job | The stable ID `assistant:<userMessageId>` and `ON CONFLICT DO NOTHING` prevent duplicate replies. A duplicate insert returns no row, so the worker skips cache updates and streaming. |
| Concurrent turns interleave | The worker invalidates the key if the assistant does not immediately follow its user message. The reader rejects gaps between cached rows and falls back to D1. |
| Redis update fails | The worker records a cache error, attempts to evict the key and continues to the publish step. |
| Stream disconnects | Pub/Sub has no replay. The browser marks an incomplete reply stale and requests history again when the chat reopens. |
| Worker stops after the D1 commit | The saved reply survives. Redelivery skips the existing row, so it cannot repair a missed cache update or replay the stream. A complete but stale list can remain readable until invalidation or expiration. |

## Asynchronous deletion and observability

**Deferred cleanup.** Deleting a conversation timestamps one chat row and invalidates its Redis key. D1 views immediately exclude the chat and its messages from active queries. At midnight UTC, EventBridge invokes the [cleanup Lambda](triggers/messages-cleanup.mjs) to propagate deletion timestamps to remaining message rows. The operation is idempotent and keeps work proportional to conversation length off the interactive request path. Soft-deleted rows remain in D1.

**Failure isolation.** SQS moves a job to the dead-letter queue after five unsuccessful receives. CloudWatch alerts through SNS on five worker errors in five minutes or one visible dead-letter message. These alarms distinguish clustered execution failures from a job that exhausted retries over a longer interval.

**Operational metrics.** The application records cache hits, misses and errors, D1 query latency, and Redis publish and stream timings. A single cleanup execution error triggers an alarm. A successful run reports the number of messages updated, including zero. Detecting a missed invocation requires a separate alarm.

## Engineering roadmap

- Alert if the midnight cleanup never runs.
- Build a CloudWatch dashboard for reply latency, stream failures, queue depth and daily cleanup counts.
- Add a GitHub Actions workflow to run tests and review Terraform plans before deployment.
- Measure how browser prefetching and server-side rendering affect initial load times.
