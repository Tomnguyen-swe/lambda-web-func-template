# CatGPT

[Try CatGPT](https://catgpt.stream) · [Explore the architecture](docs/architecture.dot.png?raw=true) · [Setup, API and deployment](docs/operations.md)

CatGPT is a chat app where every reply is a meow. I built it to learn how to deliver a live response, keep a conversation available after a disconnect, and find out when something goes wrong. The worker generates the meows, and the browser offers a playful translation.

## 🎯 Goals of this project

- Provision a serverless chat app and its supporting infrastructure with Terraform.
- Keep conversations private to the signed-in user across password and Google sign-in.
- Stream replies as they arrive and let users recover them if the connection drops.
- Make failed jobs visible and safe to retry without creating duplicate replies.
- Keep chat deletion fast even when a conversation has thousands of messages.
- Make CatGPT fast to open and quick to switch between chats. Prefetch likely conversations and deliver static assets through CloudFront. Explore edge caching and server-side rendering to speed up the first page load.

## 🧰 Key skills used

| Area | Tools and techniques |
| --- | --- |
| Infrastructure and delivery | Terraform modules, AWS IAM roles, versioned Amazon S3 deployment packages |
| Web and identity | Cloudflare DNS, Amazon CloudFront, AWS WAF, ACM, Amazon Cognito, Google sign-in |
| Background work | AWS Lambda, Amazon SQS, dead-letter queues, Amazon EventBridge |
| Data and streaming | Cloudflare D1, SQLite, cursor-based pagination, Upstash Redis Pub/Sub, streamed JSON |
| Monitoring | Amazon CloudWatch logs, custom metrics and alarms, Amazon SNS, AWS Budgets |
| Application development | TypeScript, Node.js, Express, browser JavaScript, automated tests |

### Architecture

[Open the full-size TerraVision diagram](docs/architecture.dot.png?raw=true) to zoom and scroll. Steps 1–5 follow a chat request and steps 6–8 show how errors reach my inbox.

**Nightly cleanup (steps 9–11)** runs at midnight UTC. EventBridge invokes the [Messages Cleanup Lambda](triggers/messages-cleanup.mjs) at **step 10**, in the upper right above Cloudflare D1. It copies deletion timestamps from chats to messages in Cloudflare D1.

<details open>
<summary>Expand or collapse the diagram</summary>

<a href="docs/architecture.dot.png?raw=true"><img src="docs/architecture.svg" width="100%" alt="CatGPT architecture showing CloudFront, Cognito, the web Lambda, SQS reply processing, Redis streaming, nightly EventBridge cleanup in D1, and CloudWatch alerts through SNS"></a>

</details>

[Zoomable SVG](docs/architecture.svg) · [Editable draw.io file](docs/architecture.drawio) · [TerraVision graph](docs/architecture.tvg.json) · [Flow annotations](docs/architecture.annotations.yml)

## 💭 Reflection / what I learned

### What happens if the browser misses a reply?

The most useful question I asked while building CatGPT was what a user would see if they lost their connection halfway through a meow. Redis Pub/Sub delivers live chunks, but it can't replay the ones the browser missed.

That changed the order of operations. The web app waits for Redis to confirm the subscription before sending a job to SQS. The worker saves the complete reply in D1 before publishing the first chunk. If the stream breaks, reopening the chat brings back the full reply.

### SQS retries and the dead-letter queue

A retry could generate a completely different meow for the same message. I give each reply an ID derived from the original message ID so the worker can recognize a reply it already saved. After five unsuccessful receives, SQS moves the job to a dead-letter queue where I can investigate it.

I monitor the worker and the queue separately. Five worker errors in five minutes tell me failures are clustering. A single visible message in the dead-letter queue tells me a job needs investigation, even if its retries were too far apart to trigger the worker alarm.

### Deleting a long conversation

I wanted a chat to disappear as soon as someone confirmed deletion. The API timestamps one chat row. The database views immediately hide the chat and its messages, so the user can move on without waiting for every message to be updated.

At midnight UTC, EventBridge invokes a Lambda that copies each deleted chat’s timestamp to messages that still need it. Running it twice leaves existing timestamps alone. This is a soft delete, so the rows remain in D1.

### Knowing when a scheduled job fails

For a job that runs once a day, waiting for several failures could leave me unaware of a problem for days. I configured CloudWatch to alert through SNS on a single cleanup execution error. I also track how many messages the worker marks on each successful run. A count of zero tells me it ran and found nothing to do. A missing run is a separate problem that the error alarm can't detect.

### Cursor-based pagination

I wanted to keep the first page small even as chat histories grew. The sidebar loads 20 chats at a time, and opening a conversation fetches the latest 30 messages. Scrolling up loads older messages while keeping the reader’s place.

The tricky part was handling two messages created in the same second. A timestamp alone could skip one at a page boundary. I paired `date_created` with SQLite’s `rowid` for messages and with the existing UUIDv4 for chats. The [API](docs/operations.md#chat-api) returns that pair in `next_cursor`, so any Lambda instance can pick up where the previous request stopped, even if the last row has since been deleted.

### Making CatGPT feel fast

I started with the delay I noticed when switching chats. The browser uses idle time to prefetch up to three recent conversations and gives priority to a chat I hover over. That also gives phone users a head start without requiring a mouse. For the next minute, opening a prefetched chat can show its messages straight from memory.

The first visit is a different challenge. CloudFront already serves the app, but edge caching is disabled. I want to cache public assets like the logo and app icons close to users while keeping private chat responses out of shared caches. I also want to test whether server-side rendering gets the first conversation on screen sooner. Both ideas are still on the roadmap.

## ✨ Final thoughts

The feature I learned the most from was reopening a chat. It looks simple on screen, but it depends on saving the reply at the right time, handling retries safely, and checking who owns the conversation. I now think about what a user can recover after a failure while I'm designing the request itself.

## 🚀 Possible next steps

- Alert if the midnight cleanup never runs.
- Build a CloudWatch dashboard for reply latency, stream failures, queue depth and daily cleanup counts.
- Add a GitHub Actions workflow to run tests and review Terraform plans before deployment.
- Measure how browser prefetching and server-side rendering affect initial load times.
