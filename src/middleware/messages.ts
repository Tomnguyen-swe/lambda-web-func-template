import { decodeCursor, page } from "../lib/cursor.ts";
import { databaseFailure, recordFailure } from "../lib/request-log.ts";
import { randomUUID } from "node:crypto";
import { json, Router } from "express";
import { query } from "../lib/cloudflare.ts";
import { measure, startTimer } from "../../triggers/metrics.mjs";
import { redis } from "../lib/redis.ts";
import { attempt } from "../lib/https.ts";
import { SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";

type ReplyEvent = { type: "chunk"; message: string } | { type: "done" };

const sqs = new SQSClient({});

export const messages = Router();

messages.get("/", async (req, res) => {
  // Validate the chat ID and cursor before querying D1.
  const chatId = req.query.chat_id;
  if (typeof chatId !== "string" || !chatId.trim()) {
    return void res.status(400).json({ error: "chat_id is required" });
  }
  const limit = 30;
  const cursor = decodeCursor(req.query.cursor, "messages");
  if (!cursor) return void res.status(400).json({ error: "Invalid cursor" });
  const userId = res.locals.userId;
  // Fetch one extra row for pagination. The row ID breaks ties between messages sent in the same second.
  const [rows, error] = await query(
    `SELECT m.id, m.message, m.role, m.chat_id, c.user_id, m.date_created, m.date_updated,
            CAST(m.rowid AS TEXT) AS cursor_rowid
     FROM messages m JOIN vw_chats c ON c.id = m.chat_id
     WHERE c.user_id = ? AND m.chat_id = ? AND m.date_deleted IS NULL
     ${cursor.length ? "AND (m.date_created, m.rowid) < (?, CAST(? AS INTEGER))" : ""}
     ORDER BY m.date_created DESC, m.rowid DESC LIMIT ?`,
    [userId, chatId, ...cursor, String(limit + 1)],
  );
  if (error) return databaseFailure(res, error);
  // Build the response and its cursor from the last message on this page.
  const result = page(rows, "messages", limit);
  res.json(result);
});

messages.post("/", json(), async (req, res) => {
  // Require a chat ID and nonblank message before saving anything.
  const { chat_id: chatId, message } = req.body ?? {};
  if (
    typeof chatId !== "string" ||
    !chatId.trim() ||
    typeof message !== "string" ||
    !message.trim()
  ) {
    return void res
      .status(400)
      .json({ error: "chat_id and message are required" });
  }

  // Only the worker writes assistant messages. Check ownership in the insert itself.
  const messageId = randomUUID();
  const [rows, error] = await query(
    `INSERT INTO messages (id, message, role, chat_id)
     SELECT ?, ?, 'user', id FROM vw_chats WHERE id = ? AND user_id = ?
     RETURNING id, message, role, chat_id, date_created, date_updated`,
    [messageId, message, chatId, res.locals.userId],
  );
  if (error) return databaseFailure(res, error);
  if (!rows.length) return void res.sendStatus(404);

  if (res.destroyed) return;
  const saved = rows[0] as object;
  let unsubscribe: (() => Promise<void>) | undefined;
  const subscribed = startTimer("RedisSubscribe");
  let finishStream: ReturnType<typeof startTimer> | undefined;
  let closed = false;
  let streaming = false;
  // Wait up to ten seconds for Redis to confirm the subscription before queuing work.
  const ready = Promise.withResolvers<void>();
  let timeout = setTimeout(
    () => fail("stream_failed", new DOMException("Timeout", "TimeoutError")),
    10000,
  );
  // Stop timers and release the subscription once, including on browser disconnect.
  const cleanup = (failed = true) => {
    if (closed) return;
    closed = true;
    if (finishStream) finishStream(failed);
    else subscribed(true);
    ready.resolve();
    clearTimeout(timeout);
    if (unsubscribe) void attempt(unsubscribe);
  };
  // The user message is already saved. Report the reply failure in JSON or in the open stream.
  const fail = (
    reply_status: "queue_failed" | "stream_failed",
    error?: unknown,
  ) => {
    if (closed) return;
    const operation =
      reply_status === "queue_failed"
        ? "SqsSend"
        : finishStream
          ? "ReplyStream"
          : "RedisSubscribe";
    recordFailure(res, operation, error);
    cleanup();
    if (res.destroyed) return;
    if (streaming) res.end(JSON.stringify({ reply_status }) + "\n");
    else res.status(201).json({ ...saved, reply_status });
  };
  res.once("close", cleanup);

  // A worker can publish before the SQS send promise resolves.
  const startStream = () => {
    if (streaming || closed || res.destroyed) return;
    streaming = true;
    res.status(201).set({
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    });
    // Send the saved message first, then one JSON line per reply event.
    res.write(JSON.stringify(saved) + "\n");
  };

  // Attach listeners before yielding so even an immediate acknowledgment is observed.
  const [, subscribeError] = await attempt(() => {
    // Use the saved message ID as the channel for this reply.
    const subscriber = redis.subscribe<ReplyEvent | string>(messageId);
    unsubscribe = () => {
      subscriber.removeAllListeners();
      return subscriber.unsubscribe();
    };
    subscriber.on("error", (error) => fail("stream_failed", error));
    subscriber.on("subscribe", (count) => {
      if (count > 0 && !closed && !finishStream) {
        subscribed();
        finishStream = startTimer("ReplyStream");
        ready.resolve();
      }
    });
    // Forward each chunk to the browser and end the response on the completion event.
    subscriber.on("message", ({ message }) => {
      if (closed || res.destroyed) return;
      startStream();
      if (typeof message !== "string" && message?.type === "done") {
        cleanup(false);
        return void res.end(JSON.stringify({ type: "done" }) + "\n");
      }
      // Accept plain chunks from workers still running during a rollout.
      const chunk = typeof message === "string" ? message : message?.message;
      if (typeof chunk !== "string") return fail("stream_failed");
      // Disconnect a slow client before more reply data accumulates in memory.
      if (res.writableLength > 1024 * 1024) return void res.destroy();
      res.write(JSON.stringify({ chunk }) + "\n");
    });
    return ready.promise;
  });
  clearTimeout(timeout);
  if (subscribeError) return fail("stream_failed", subscribeError);
  if (closed || res.destroyed) return;

  // Cover queue delivery and streaming, including a worker that never publishes.
  timeout = setTimeout(
    () => fail("stream_failed", new DOMException("Timeout", "TimeoutError")),
    60_000,
  );
  // Send the text and message ID to SQS so the worker can save and publish the reply.
  const [, queueError] = await attempt(() =>
    measure("SqsSend", () => {
      const queueUrl = process.env.AI_QUEUE_URL;
      if (!queueUrl) throw new Error("Missing AI_QUEUE_URL");
      return sqs.send(
        new SendMessageCommand({
          QueueUrl: queueUrl,
          MessageBody: JSON.stringify({ message, message_id: messageId }),
        }),
      );
    }),
  );

  if (queueError) {
    return fail("queue_failed", queueError);
  }
  startStream();
});

// Editing saved messages is not implemented yet.
messages.put("/:id", (_req, res) => res.sendStatus(501));
