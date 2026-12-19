import assert from "node:assert/strict";
import test from "node:test";
import { SQSClient, SendMessageCommand } from "@aws-sdk/client-sqs";
import { enqueueAI } from "../src/lib/sqs.ts";
import { handler } from "../triggers/ai.mjs";

test("backend sends only IDs and the unfinished worker never acknowledges the job", async t => {
  const previous = process.env.AI_QUEUE_URL;
  t.after(() => {
    if (previous === undefined) delete process.env.AI_QUEUE_URL;
    else process.env.AI_QUEUE_URL = previous;
  });
  delete process.env.AI_QUEUE_URL;
  await assert.rejects(enqueueAI("user", "chat", "msg"), /AI_QUEUE_URL/);
  process.env.AI_QUEUE_URL = "https://sqs.us-west-2.amazonaws.com/123456789012/test";
  const send = t.mock.method(SQSClient.prototype, "send", async () => ({ MessageId: "job" }));
  await enqueueAI("user", "chat", "msg");
  const [command] = send.mock.calls[0].arguments;
  assert.ok(command instanceof SendMessageCommand);
  assert.equal(command.input.QueueUrl, process.env.AI_QUEUE_URL);
  const body = command.input.MessageBody;
  assert.deepEqual(JSON.parse(body), { userId: "user", chatId: "chat", messageId: "msg" });
  await assert.rejects(handler({ Records: [{ body }] }), /not implemented/);
});

test("worker rejects malformed jobs", async () => {
  await assert.rejects(handler({ Records: [{ body: "{}" }] }), /Invalid AI request/);
});
