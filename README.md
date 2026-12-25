# CatGPT

[Try CatGPT](https://catgpt.stream) · [Explore the architecture](docs/architecture.dot.png?raw=true) · [Setup, API and deployment](docs/operations.md)

CatGPT is a serverless chat application that generates and streams cat replies. An Express API on AWS Lambda handles authenticated requests. Amazon SQS decouples reply generation from the HTTP request, and a separate Lambda persists each reply before streaming it to the browser.

**Cloudflare D1 is the system of record.** Upstash Redis serves two independent purposes. A bounded list accelerates reads of recent messages, while Pub/Sub delivers live reply chunks. The browser maintains a separate in-memory cache for conversation switching.

## System architecture

Cloudflare DNS routes traffic to Amazon CloudFront. AWS WAF filters requests, and Amazon Cognito supports password and Google sign-in. The web Lambda verifies the session and scopes database queries and Redis keys to the authenticated user. Terraform provisions the infrastructure, IAM roles and versioned deployment packages in S3.

CloudFront caches the public logo and icons for up to 30 days and the web manifest for one day. One `/public/*` behavior covers files in `src/public/`. Express checks the session before serving the HTML app shell at `/` and direct chat links. Those routes and the API bypass shared caching. A [CloudFront Function](terraform/modules/dns/edge.tf) strips Lambda log stream and request identifiers on viewer responses. CloudFront skips this function on origin errors (HTTP 400 and above).

The [infrastructure diagram](docs/architecture.dot.png?raw=true) traces request processing in steps 1–5, CloudWatch and SNS alerts in steps 6–8, and scheduled message cleanup in steps 9–11. The teal strip (12–15) shows how the browser prefetches a page, how Express handles a Redis hit or miss, and how the worker refreshes the cache after a reply.

<details open>
<summary>Expand or collapse the diagram</summary>

<a href="docs/architecture.dot.png?raw=true"><img src="docs/architecture.svg" width="100%" alt="CatGPT architecture showing CloudFront, Cognito, the web Lambda, SQS reply processing, browser prefetching, Redis cache hits, D1 fallback, incremental cache writes, Redis streaming, nightly EventBridge cleanup in D1, and CloudWatch alerts through SNS"></a>

</details>

[Zoomable SVG](docs/architecture.svg) · [Editable draw.io file](docs/architecture.drawio) · [TerraVision graph](docs/architecture.tvg.json) · [Flow annotations](docs/architecture.annotations.yml)

## Systems Design Strategies

### Prefetching recent conversations from cache

The first page is the part of a conversation a returning user usually sees. CatGPT starts that read while the browser is idle, so a sidebar click can render **the latest 30 messages** immediately from memory. Older pages load only when the user scrolls up.

The [prefetcher](src/frontend/src/chats/prefetch.js) queues up to three recent conversations, excluding the active chat. It runs one background request at a time. Hovering over a chat for 150 ms moves it to the front of the queue. Background work pauses when the tab is hidden or the browser goes offline, and the scheduler respects data saver mode.

Consider someone who sends a message on Monday and returns on Tuesday. The worker saved Monday’s exchange in D1 and updated the conversation’s Redis list. Tuesday’s new browser session starts with empty memory, but the prefetch can still avoid a database read.

| What happens when the user selects the chat? | Work required |
| --- | --- |
| The prefetch already finished | Render the fresh page from [browser memory](src/frontend/src/messages/model.js). No network request is needed. |
| The prefetch is still running | Reuse the pending request. The click takes ownership so canceling background work won’t abort it. |
| The browser has no fresh page or pending request | Ask Express for the first page. A complete [Redis list](src/models/message-cache.ts) serves it with zero D1 reads. |
| Redis has expired or contains a gap | [Express](src/models/messages.ts) queries D1 once and uses the result for both the response and the cache fill. |

The browser retains up to 20 conversations and considers a page fresh for five minutes. Redis retains the first page across sessions for seven days after a fill or completed turn. A prefetch hit leaves the TTL unchanged. A miss can start a new seven-day window even if the user never opens the chat. Limiting speculative reads to three recent chats bounds that extra work during idle time.

### Combining cache-aside reads with incremental writes

A long conversation can receive many new replies between visits. Reloading the first page after every send would repeatedly transfer the same history from D1. Instead, Express fills missing pages and the AI worker updates active conversations one turn at a time.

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

A reader checks that each row belongs to the requested user and chat and that adjacent messages link through `previous_id`. A short list is complete only if its oldest message has no predecessor. For example, if a seven-day expiration leaves Redis empty and the worker adds two messages to a long thread, the next prefetch detects the missing history and rebuilds the page. Empty results and older pages bypass cache population.

A short-lived per-conversation lease selects one reader to stage the fill before querying D1. Other readers can still fetch their own page. The worker and chat deletion both remove the staging key. Express uses `RPUSHX` and `RENAME` in a transaction so a canceled fill cannot recreate its staging list and overwrite a newer turn. A failed cache write still returns the D1 result to the browser.

### Keeping pagination stable across Redis and D1

The [cursor implementation](src/lib/cursor.ts) encodes the resource type and last sort key in a Base64URL token. The sidebar uses `(date_created, id)` for pages of 20 chats. Message history uses `(date_created, rowid)` for pages of 30 messages. The tie-breaker preserves ordering when timestamps share the same second. Any Lambda instance can resume the query even if the boundary row has been deleted.

D1 fetches one extra row to detect more history. On a Redis hit, the oldest retained row’s `previous_id` determines whether to issue a cursor. Its timestamp and SQLite row ID define the boundary for the next D1 query. This keeps pagination consistent across storage layers without caching a 31st message.

### Decoupling reply generation from HTTP delivery

A browser connection can disappear while a reply is being generated. Once SQS accepts the job, the worker can finish independently. The API holds the connection open to relay chunks, while D1 preserves the complete reply for a later read.

A completed turn normally requires **two D1 requests**. Each Lambda issues one insert and uses SQLite’s `RETURNING` clause to obtain the persisted row. Cache maintenance requires no additional D1 request.

1. **Persist the user message.** The [Express route](src/middleware/messages.ts) accepts the chat ID and message text. The [insert](src/models/messages.ts) checks ownership against active chats and assigns the user role. It returns the saved row with its ID, timestamps, pagination key and preceding message ID.
2. **Subscribe before enqueueing.** The web Lambda waits for Redis to confirm a subscription on the user message ID. It then [sends the saved row and authenticated user ID to SQS](src/lib/sqs.ts). This ordering prevents a fast worker from publishing before the subscriber is ready.
3. **Persist the assistant reply.** The [worker](triggers/ai.mjs) generates the complete response and inserts it only if the original message still belongs to an active chat. The assistant ID is derived from the user message ID.
4. **Update the first-page cache.** The worker combines the queued user row with the returned assistant row and writes both to Redis in one transaction.
5. **Stream the saved response.** The worker publishes chunks followed by a completion marker. The web Lambda forwards the saved user row and reply events as newline-delimited JSON (NDJSON). Disconnecting the browser after enqueueing does not cancel the worker.

### Idempotent retries and recovery after disconnects

The D1 commits, SQS handoff, Redis transaction and Pub/Sub delivery are separate operations. **Idempotency applies to the assistant insert.** End-to-end delivery and cache freshness have different guarantees.

| Failure mode | System behavior |
| --- | --- |
| Subscription or enqueue fails | The user row remains in D1. A previous cached page can remain visible until another successful update or expiration. |
| SQS redelivers a job | The stable ID `assistant:<userMessageId>` and `ON CONFLICT DO NOTHING` prevent duplicate replies. A duplicate insert returns no row, so the worker skips cache updates and streaming. |
| Concurrent turns interleave | The worker invalidates the key if the assistant does not immediately follow its user message. The reader rejects gaps between cached rows and falls back to D1. |
| Redis update fails | The worker records a cache error, attempts to evict the key and continues to the publish step. |
| Stream disconnects | Pub/Sub has no replay. The browser marks an incomplete reply stale and requests history again when the chat reopens. |
| Worker stops after the D1 commit | The saved reply survives. Redelivery skips the existing row, so it cannot repair a missed cache update or replay the stream. A complete but stale list can remain readable until invalidation or expiration. |

### Deferring work on large conversations

Deleting a conversation timestamps one chat row and invalidates its Redis key. D1 views immediately exclude the chat and its messages from active queries. At midnight UTC, EventBridge invokes the [cleanup Lambda](triggers/messages-cleanup.mjs) to propagate deletion timestamps to remaining message rows. The operation is idempotent and keeps work proportional to conversation length off the interactive request path. Soft-deleted rows remain in D1.

### Security at the edge and in the application

A request to send a message passes through three layers. CloudFront controls how traffic reaches the origin, AWS WAF limits traffic by source IP, and Express decides whether the signed-in user can write to the requested conversation.

#### CloudFront and origin access

The [CloudFront distribution](terraform/modules/dns/edge.tf) redirects HTTP to HTTPS and sends visitors to one canonical hostname for cookies and Cognito callbacks. Origin Access Control signs requests to the IAM-protected Lambda Web endpoint. The Lambda resource policy scopes CloudFront access to this distribution.

Only `/public/*` uses shared caching. CloudFront omits cookies and query strings when fetching those assets. The default behavior forwards session cookies to Express with caching disabled. Authenticated responses also carry `Cache-Control: private, no-store`. The application can still reuse messages in Redis because each cache key includes the authenticated user ID and chat ID.

#### AWS WAF traffic controls

The [Terraform web ACL](terraform/modules/dns/waf.tf) applies a site-wide limit of 2,000 requests per source IP over five minutes. WAF enforcement is approximate. Accounts sharing a network share the limit, so it cannot enforce an individual account’s allowance.

The [optional WAF rules](docs/operations.md#aws-waf-enforcement) are disabled by default. They include a message POST limit and three managed groups for monitoring. CloudFront checks feature eligibility separately from the number of rules.

#### Application controls

Express renders the [account pages](src/views/account.ts) at `/login`, `/register` and `/forgot-password`. The [account routes](src/middleware/account-pages.ts) forward password and verification requests to Cognito over HTTPS. The [Google sign-in flow](src/middleware/auth.ts) uses the authorization code flow with PKCE and checks OAuth state on callback. Both methods preserve validated chat links.

In production, Express stores the access token in a host-only cookie with `Secure`, `HttpOnly` and `SameSite=Lax`. It checks the request origin on state-changing routes and [verifies the access token](src/lib/verification.ts) before using its subject as the user ID.

Knowing a chat ID is insufficient to read or modify it. The [message model](src/models/messages.ts) binds user input as SQL parameters and checks ownership against active chats within the insert. The API rejects blank messages and messages over 5,000 Unicode code points before writing to D1 or submitting a job. [Browser security headers](src/lib/security-headers.ts) restrict script execution, framing and access to device features.

### Session lifecycle and planned revocation

**Current behavior.** Signing out clears the browser’s session and login cookies and redirects to Cognito to end the browser session. The API verifies JWTs locally and has no server-side revocation check. A copied access token can therefore remain usable until it expires, even after [revocation in Cognito](https://docs.aws.amazon.com/cognito/latest/developerguide/token-revocation.html).

**Planned behavior.** Add a user-facing sign-out option for all devices and an administrator action for suspected account compromise. Record a per-user cutoff time in a durable store and reject tokens issued at or before that cutoff on subsequent authenticated requests. Pair this check with Cognito global sign-out. Audit who initiated each revocation and when, without recording token values.

## Monitoring strategy

A message can be saved successfully even when its reply stream fails. The API may already have returned HTTP 201, so a dashboard based only on HTTP errors would miss that failure. The [request logger](src/lib/request-log.ts) records failed operations with a request ID, route pattern and error type. It omits cookies, message text and raw URLs. The same request ID appears in the response so a client report can be correlated with application logs.

[CloudWatch alarms](terraform/modules/monitoring/alerts.tf) send email through SNS. The alert thresholds reflect how often each operation runs and whether it can recover through retries.

| Signal | Alert threshold | What to investigate |
| --- | --- | --- |
| Web endpoint | One or more 5xx responses in five minutes | Match the request ID to the failed operation and upstream status. |
| AI worker | Five or more errors in five minutes | Check for repeated failures across message jobs. |
| SQS dead-letter queue | At least one visible message in a one-minute interval | Inspect the job and worker logs before redriving. Retries can exhaust the five-receive limit without triggering the worker alarm. |
| Nightly cleanup or Google account linking | One or more execution errors in five minutes per function | Check the individual invocation. A second failure could be hours or days away. |

Cache hits, misses and errors help distinguish a cold cache from a Redis outage. D1 query latency and Redis publish and stream timings help isolate slow replies. The cleanup job reports the number of messages updated, including zero. A missing run currently produces no execution error, so it requires a separate alert.

## To do

### CI/CD pipeline

The current [deployment workflow](docs/operations.md#build-and-deploy) runs locally. The planned GitHub Actions pipeline will separate validation from production deployment.

- [ ] Run TypeScript checks, automated tests, Terraform formatting and validation on pull requests.
- [ ] Build all four Lambda deployment packages and review the Terraform plan before release.
- [ ] Use short-lived AWS credentials through GitHub OIDC and require approval for the production environment.
- [ ] Deploy the reviewed artifacts and smoke-test sign-in, public asset caching and an authenticated message round trip.

### Operational follow-up

- [ ] Implement and test session revocation across devices, including rejection of a copied token after sign-out.
- [ ] Alert when the midnight cleanup misses its scheduled run.
- [ ] Build a CloudWatch dashboard for cache hit rate, reply latency, stream failures, queue depth and cleanup counts.
- [ ] Measure how browser prefetching and server-side rendering affect initial load times.

## Scaling the template beyond Lambda

This template starts with **scale-to-zero application compute**. The Express API runs as a Lambda Web Function and the AI worker runs on demand from SQS. When traffic stops and the queue drains, neither workload needs an always-running application server.

The HTTP interface and SQS message format give each workload an independent upgrade path. If generation becomes the bottleneck, the worker can move first. If long-lived streams drive capacity needs, the API can move first.

1. **Move compute to ECS tasks or EC2 instances.** Run Express as a long-lived Node.js process. For the worker, replace Lambda’s SQS event source mapping with a polling loop that acknowledges jobs after processing and preserves retry and dead-letter behavior. The existing queue, D1 schema and Redis keys can stay in place.
2. **Add an Application Load Balancer when running multiple API replicas.** Route CloudFront origin traffic through the load balancer, restrict direct access to the origin and set the idle timeout to accommodate streamed replies. Workers continue consuming SQS directly.
3. **Scale the two workloads independently.** Use active connections and request latency to size the API. Use queue depth and the age of the oldest waiting job to size the workers. Monitor D1 latency and Redis utilization as concurrency rises.

This path leaves room for substantial traffic growth while preserving the browser API, conversation history and delivery model. Measurements can guide when to add capacity and when a storage change is worth the migration.
