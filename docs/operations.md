# CatGPT setup and operations

[Back to CatGPT](../README.md)

## Getting started

Use Node.js 24, npm, zip, Terraform 1.10+ and AWS credentials for the target account.
Run `npm ci` and `npm ci --prefix triggers` before building. Run `node --test test/*.test.js` to run the test suite.

## Chat API

Apply [the SQLite schema](../dbo/tables.sql) to D1 and configure `CLOUDFLARE_API_TOKEN`,
`CLOUDFLARE_ID` (account ID), and `CLOUDFLARE_D1_DB_ID` before starting the server.
For databases created before message roles were added, apply
[the message role migration](../dbo/migrations/001_message_role.sql) once.
Existing rows default to `user`. Set `role` to `assistant` when saving AI replies.

If `chats.name` is still required, apply [the nullable name migration](../dbo/migrations/002_nullable_chat_name.sql) once.
All chat operations use the signed-in user's Cognito ID.

| Method | Path | Result |
| --- | --- | --- |
| GET | `/api/v1/chats` | Active chats, newest first |
| GET | `/api/v1/messages?chat_id=<id>` | Active messages in one chat, newest first |
| GET | `/api/v1/chats/:id` | One active chat |
| POST | `/api/v1/messages` | Send `{"chat_id":"<id>","message":"Hello"}`. The API assigns `user` (201). Blank messages and messages over 5,000 Unicode code points return HTTP 400. |
| POST | `/api/v1/chats` | Send an empty request or `{}` to create a chat (201). The name defaults to `NULL`. |
| PUT | `/api/v1/chats/:id` | Rename an active chat with `{"name":"New title"}` |
| DELETE | `/api/v1/chats/:id` | Soft-delete the chat (204) |

Both list endpoints return `{"data": [...], "next_cursor": "…"}` with up to 20 chats or 30 messages, newest first. Start without a cursor, then pass the returned token as `cursor` on the next request. Stop when `next_cursor` is `null`. Keep the same `chat_id` for messages or the same optional `q` title search for chats. Invalid cursors return 400.

The Base64URL cursor contains the last creation timestamp and a tie-breaker (chat ID or message rowid). Every request checks ownership and excludes deleted records. No database migration is required.

Express reads the first message page from the Redis list `messages:v2:<userId>:<chatId>`. Cache misses, Redis errors and older pages go to D1. A first-page miss, including a prefetch, populates Redis from the same nonempty D1 result for seven days. Hits leave the TTL unchanged. Older pages and Redis read errors bypass population. After saving a reply, the AI worker adds the saved user and assistant rows, keeps the newest 30 messages and renews the whole key for seven days. The worker uses the queued user row and the assistant insert result without additional D1 requests. Incomplete lists trigger a first-page refill. A worker update cancels any staged fill and removes matching prefetched rows before adding the pair. Deleting a chat clears its key. While a reply is pending, a cached page may still show the previous turn. If a job never runs, the previous cached page can remain visible until the next successful turn or expiration.

The browser prefetches only the newest message page for each selected conversation. Scrolling up prepends older pages. Sidebar search also checks message text already in memory.

Missing, deleted, and other users' chats return 404 on individual requests.

## Local Terraform settings

On a fresh checkout, run `cp terraform/terraform.tfvars.example terraform/terraform.tfvars`
from the project root. Keep the local file private. Set `cloudflare_terraform_token`
to the DNS account token with Zone Read and DNS Edit for `catgpt.stream`.
The app uses the separate `cloudflare_api_token` for D1. Terraform passes the DNS
token only to the Cloudflare provider and omits it from state and saved plans.

## Terraform state

The S3 backend uses `s3://sample-app-tf-state/sample-app/terraform.tfstate`
in us-west-2 with encryption and native S3 locking. Keep bucket versioning enabled.
This bucket is managed independently of the application.

For the initial move, run `terraform init -migrate-state` inside `terraform/` with
the original local state present. Confirm copying to an empty destination. If Terraform
finds an existing remote state, stop and compare it before overwriting anything.
Verify `terraform state list` before planning. After migration use `terraform init`
on new checkouts.

Keep .terraform/terraform.tfstate for backend metadata. S3 object versioning
preserves state history when enabled on the bucket.

## Account pages and sign-in

Signed-out visitors to `/` or `/c/<chat-id>` land on `/login`. The login, registration and password recovery pages use server-rendered HTML with `private, no-store`. Only the stylesheet, password visibility control and illustration under `/public/auth/` use the shared asset cache.

| Route | Cognito operation |
| --- | --- |
| `/login` | Sign in with `USER_PASSWORD_AUTH`, or start Google OAuth through `/api/v1/auth/login?provider=Google`. |
| `/register` | Create a user with an email address and password. |
| `/verify-email` | Confirm the email code or resend it. |
| `/forgot-password` | Request a password reset code. |
| `/reset-password` | Submit the code and a new password, or resend the code. |

The Cognito web client needs `ALLOW_USER_PASSWORD_AUTH` enabled for email sign-in. Apply the Terraform client update before testing that flow. Express forwards submitted credentials and codes over HTTPS to the Cognito user pool API. Keep request bodies, cookies and authorization headers out of logs. Password sign-in uses `GetUser` for profile attributes. Google sign-in uses the existing PKCE callback at `/api/v1/auth/callback` and the OAuth userInfo endpoint. Both paths verify access tokens and issue the same HTTP-only session cookie.

For extra challenges such as an invited user's temporary password, the app redirects to Cognito managed login. Users may need to re-enter their credentials there. The fallback is also available through `terraform output -raw managed_login_url` from the Terraform directory. Signing out clears the browser cookie and redirects to Cognito logout. Expired sessions require a new sign-in.

The [auth module](../terraform/modules/auth) manages the Cognito user pool, app
client, sign-in domains, branding and Google identity provider. Its nested
[link_google module](../terraform/modules/auth/link_google) manages the pre-sign-up
Lambda and its permissions. The [DNS module](../terraform/modules/dns) manages
the certificate and DNS records for `auth.catgpt.stream`.

Terraform derives the production callback and logout URLs from the domain in
`terraform/modules/dns/variables.tf`. The public origin is `https://catgpt.stream` and CloudFront
redirects `www` to that host before login.
For local development, run `terraform output -json auth_environment` from terraform/
after deployment. Copy the values to the root .env as KEY=value lines.
Terraform sets `COGNITO_GOOGLE_ENABLED` from the configured provider. Set it to `false` locally to hide Google sign-in when unavailable. OAuth requests `openid email profile`. Set
`COGNITO_PROFILE_SCOPE=false` only for a client without profile access.
Google sign-in syncs the picture URL to Cognito. Linked password logins can
display the same picture. If unavailable, the sidebar uses the CatGPT avatar.
Run `npm run dev` from the project root and open http://localhost:3000/.
Use localhost for the registered redirect and leave APP_ORIGIN unset locally.

## DNS and edge protection

The [dns module](../terraform/modules/dns) manages Cloudflare DNS, ACM, CloudFront,
WAF and the Lambda origin access policy. The root module passes in the Lambda endpoint and configures the AWS and Cloudflare providers.

Cloudflare serves DNS only. Terraform creates the ACM validation CNAMEs and keeps
them for renewal. A single certificate in us-east-1 covers the apex and www.
CloudFront signs origin requests to the IAM-protected Lambda Web endpoint. The default behavior forwards cookies and query strings with caching disabled. Both behaviors run a viewer-response CloudFront Function to remove `lambda-web-logstream` and `lambda-web-request-id`. [CloudFront skips that event for origin errors](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/edge-function-restrictions-all.html), so HTTP 400 and higher may expose those identifiers.

The `/public/*` behavior in [edge.tf](../terraform/modules/dns/edge.tf) uses `Managed-CachingOptimized` for GET and HEAD without forwarding cookies or query strings. The managed policy has a one-second minimum TTL, so keep this prefix exclusively public. [Express](../src/lib/public-assets.ts) sets browser and shared cache lifetimes using `max-age` and `s-maxage`.

| Paths | Browser | CloudFront |
| --- | --- | --- |
| `/public/tabby.svg`, `/public/icon-180.png`, `/public/icon-192.png`, `/public/icon-512.png` | 7 days | 30 days |
| `/public/site.webmanifest` | 1 day | 1 day |

Files added to `src/public/` are available without authentication at `/public/<filename>` and use the same CloudFront behavior. Keep the app shell in `src/frontend/` so the session check runs before Express serves HTML for `/` and direct chat links. For immediate updates, use versioned filenames and update references. Query strings do not change the cache key. CloudFront invalidations do not evict browser copies.

After deployment, run `curl -sSI https://catgpt.stream/public/tabby.svg` twice from the same location and check for `X-Cache: Hit from cloudfront` on a warm edge. Verify that both Lambda headers are absent there and on an authenticated HTTP 200 response from `/api/v1/chats`.

### AWS WAF enforcement

The default ACL matches the deployed Free-plan baseline. `limit-all` blocks traffic above approximately 2,000 requests per IP in five minutes with HTTP 403. Users sharing an IP share this limit.

Leave `optional_waf_rules` empty for the baseline. AWS rejected the combined configuration below under the [CloudFront Free plan](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html). Neither the five-entry limit, a successful Terraform plan nor WAF CheckCapacity establishes feature eligibility. The rejection did not identify which entry triggered it.

| Optional rule name | Behavior if enabled |
| --- | --- |
| `limit-message-posts` | Block above 100 POST requests per IP in five minutes on the messages path. GET prefetches are excluded. |
| `AWSManagedRulesCommonRuleSet` | Count common web threat matches, including potential false positives on large messages. |
| `AWSManagedRulesKnownBadInputsRuleSet` | Count known bad input matches. |
| `AWSManagedRulesAmazonIpReputationList` | Count IP reputation matches. |

If plan support is confirmed, set `optional_waf_rules` in the root Terraform variables to the set of desired names. Review additions individually. Managed groups use Count mode and request sampling stays disabled.

Renaming the Web Function changes its AWS hostname. CloudFront follows the
endpoint resource, so the public origin stays the same. Use `terraform output
-raw endpoint_url` for the public URL and `terraform output -raw origin_url`
for the signed-request origin.

## Build and deploy

After Terraform is initialized, run `npm run deploy` from the project root to
rebuild all four archives and run Terraform apply with `--auto-approve`.
After a successful deploy, npm deletes all four local ZIPs. Rebuild them
before running Terraform directly.

For a saved plan, start from the project root and rebuild before planning.

```sh
npm run build
npm run build:oauth
npm run build:ai-worker
npm run build:messages-cleanup
cd terraform
terraform init
terraform validate
terraform plan -out=deploy.tfplan
```

`npm run build` compiles TypeScript into `dist/`, packages the app and production
dependencies into `prod.zip` at the project root, then removes `dist/`.
Terraform uses the ZIP hash to detect changes and uploads new versions to S3
under the same key. Keep the ZIP unchanged between plan and apply.

Review the plan, then run `terraform apply deploy.tfplan` and
`terraform output -raw endpoint_url`. Commit `.terraform.lock.hcl` and keep local state backups private.

Terraform does not manage the old CLI-created roles, deployment artifacts or prior
revisions. Check these separately during cleanup. A nonempty versioned bucket can
block destruction until its remaining versions and delete markers are removed.

## CloudWatch alarms

[Terraform](../terraform/modules/monitoring/alerts.tf) creates an SNS topic named `${var.function_name}-cloudwatch-alerts`.
After the first apply, open the AWS email sent to `keith.chen.dev@gmail.com` and select
**Confirm subscription** to start receiving alerts. No second apply is needed.

| Component | Alarm threshold (five minutes unless noted) |
| --- | --- |
| Web app | At least one HTTP 5xx response from the `-dev` endpoint |
| AI worker | At least five Lambda execution errors while processing SQS messages |
| AI dead-letter queue | At least one visible message in a one-minute period (Maximum) |
| Messages cleanup | At least one Lambda execution error during cleanup |
| Google account linking | At least one Lambda execution error, when Google sign-in is enabled |

The worker alarm catches bursts of errors. The DLQ alarm catches jobs that exhausted their retries, even when the failures were spread out. One incident can trigger both alarms.

SNS sends an email when an alarm enters `ALARM`. Repeated errors during the same
alarm and recovery do not trigger additional emails. Missing data counts as healthy. If EventBridge never invokes the cleanup worker, its Lambda error alarm stays silent.

These alarms detect Cloudflare D1 or Upstash Redis failures only when they cause
a monitored error. Terraform runs no scheduled database checks. Configure any
provider-side alerts separately in Cloudflare and Upstash.

## Tracing Express failures

Copy the `X-Request-ID` response header from the browser's Network panel. In CloudWatch Logs Insights, select the web function log group and replace `REQUEST_ID` in this query.

```text
fields @timestamp, requestId, method, route, status, operation, errorType, upstreamStatus, durationMs
| filter event = "request_failed" and requestId = "REQUEST_ID"
| sort @timestamp desc
```

Express emits one JSON error record on response close for HTTP 5xx responses and recorded failures. A saved message can return 201 even if queue delivery or streaming fails. Check `operation` for `SqsSend`, `RedisSubscribe` or `ReplyStream`. The web 5xx alarm does not cover those 201 responses.

The ID identifies one Express request and is separate from Lambda invocation IDs. It stays out of metric dimensions. Error records omit raw URLs, message text, tokens, stack traces and SDK error messages.

## CloudWatch custom metrics

In CloudWatch, open **Metrics → All metrics → CatGPT** and select **FunctionName, Operation**.
Use p95 of `Duration` (milliseconds) for latency and Sum of `Failures` for failed operations.
The functions write Embedded Metric Format events to stdout without message text or user identifiers.

| Function | Operations |
| --- | --- |
| Web app | `ApiRequest` (through response close), `D1Query`, `RedisSubscribe` (until acknowledgment), `SqsSend`, `ReplyStream` (from subscription acknowledgment through completion or disconnect) |
| AI worker | `MeowGeneration`, `D1Query` (save reply), `RedisPublish` (each chunk and completion marker), `RedisStream` (whole stream including pacing delays) |
| Messages cleanup | `D1Query` also reports `MessagesSoftDeleted`. Use Sum to count newly marked messages, including zero on successful runs with no changes. |
| Google account linking | `PreSignup`, `CognitoLookup`, `CognitoLink` (only when linking an existing account) |

The AI worker batches up to 32 chunk timings and the completion marker into one
`RedisPublish` event per stream. Individual samples remain available for latency
percentiles. A complete reply emits four metric events, regardless of chunk count.

Timings overlap. A failed Redis publish can count as both a publish and a stream failure.
A missing Cognito account is an expected lookup result. API failures include HTTP 5xx
responses and premature disconnects. These metrics cover actual requests and have no
additional SNS alarms. CloudWatch custom metric and log ingestion charges may apply.

## CloudWatch costs and retention

[Terraform](../terraform/modules/monitoring/monitoring.tf) adopts existing log groups or creates them
before deployment. It sets 30-day retention on the web logs, their regional
`.local` copy, the AI worker, the cleanup worker and the Google trigger when enabled. Applying this
policy makes older events eligible for deletion without an archive. Export any
history you need before applying.

AWS Budgets emails `keith.chen.dev@gmail.com` directly when actual monthly
CloudWatch costs exceed **$1 USD** across the account. The alert uses billing
data, which can lag usage. It does not cap spending. Batching reduces log
ingestion while preserving the same custom metric series.

## Registration links

The public [privacy policy](https://catgpt.stream/privacy) and
[terms of use](https://catgpt.stream/terms) are served by Express before
authentication. Cognito displays both links during registration. They are
configured directly on the web app client outside Terraform. If the client
is replaced, register both documents again with the Cognito CreateTerms API
using the language key `cognito:default`.

## Google sign-in and account linking

Register a Google web OAuth client with the Cognito domain from
`terraform -chdir=terraform output -json auth_environment` as its JavaScript
origin and that domain plus `/oauth2/idpresponse` as its redirect URI.
Set `TF_VAR_google_client_id` and `TF_VAR_google_client_secret` for every
Terraform run that manages Google login. Omitting both disables it.
Protect Terraform state and plans because they contain the secret.
Run `npm run build:oauth` to package the Google account linking trigger as `link-google.zip`.

On first Google sign-in the pre-sign-up Lambda looks up the email in this
email-based pool. It links matching verified Gmail addresses only for enabled,
confirmed native accounts. Existing non-Gmail matches must use their original
login. New verified addresses can register normally. Previously created
separate profiles are not merged.

Run `node --test test/link-google.test.js`. In staging, record a confirmed
Gmail user's Cognito sub, sign out, then use Google with the same address.
Check that the sub is unchanged and both login methods still work.

## AI request queue

After saving an owned user message, the API subscribes to the Redis channel
named by the saved UUID. It waits up to 10 seconds for acknowledgment.
Only after acknowledgment does it send
`{"message":"Hello","message_id":"<saved-message-uuid>"}` to SQS.
The API returns a 201 `application/x-ndjson` stream. The first
line is the saved user row. The worker publishes JSON events such as
`{"type":"chunk","message":"Meow"}` and a final `{"type":"done"}`.
Express forwards chunks as `{"chunk":"Meow"}`, unsubscribes on completion,
forwards the done event and ends the response. A 60-second deadline starts
at queue submission. A timeout or Redis error reports `stream_failed`.
The browser disconnects on the next send or chat change.
Pub/Sub cannot replay chunks missed during a disconnect.
Set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` locally.
If delivery fails, the saved message includes `reply_status: "queue_failed"`.
Terraform sets `AI_QUEUE_URL` for the web function.
For local submissions, run `terraform -chdir=terraform output -json sqs_environment`
after applying Terraform. Copy `AI_QUEUE_URL` and `AWS_REGION` into the root
`.env` and use AWS credentials with `sqs:SendMessage` access to the queue.

`npm run build:ai-worker` packages `triggers/ai.mjs`, `shared/metrics.mjs`, `shared/message-cache.mjs` and the Cloudflare and Upstash Redis SDKs in `ai.zip`. Terraform enables
SQS polling by default. Set `ai_worker_enabled = false` to pause it.
The worker generates one meow, a sentence, a paragraph, multiple paragraphs,
or a bulleted or numbered list. It saves the assistant reply with ID
`assistant:<user-message-uuid>` before publishing up to 32 chunks.
Duplicate jobs skip saved replies. If streaming fails, reopening the chat
retrieves the full reply from D1. Jobs that repeatedly fail before saving
move to the dead-letter queue after five receives.

## Nightly message cleanup

`npm run build:messages-cleanup` packages `triggers/messages-cleanup.mjs` in `messages-cleanup.zip`. EventBridge runs it daily at midnight UTC. It copies each deleted chat’s deletion timestamp to messages whose `date_deleted` is still null. All rows are retained.
