import { createResponseStream } from "../lib/response-stream.ts";
import { decodeCursor } from "../lib/cursor.ts";
import { databaseFailure, recordFailure } from "../lib/request-log.ts";
import { json, Router } from "express";
import { MessageModel } from "../models/messages.ts";
import { enqueueAiRequest, type SavedMessage } from "../lib/sqs.ts";
import { RedisAiResponseSubscriber } from "../models/redis-ai-response-subscriber.ts";

export const messages = Router();

messages.get("/", async (req, res) => {
  // Validate the chat ID and cursor before querying D1.
  const chatId = req.query.chat_id;
  if (typeof chatId !== "string" || !chatId.trim()) {
    return void res.status(400).json({ error: "chat_id is required" });
  }
  const cursor = decodeCursor(req.query.cursor, "messages");
  if (!cursor) return void res.status(400).json({ error: "Invalid cursor" });

  const [result, error] = await MessageModel.getMessages(res.locals.userId, chatId, cursor);
  if (error) return databaseFailure(res, error);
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

  // Count Unicode code points so a supplementary character counts once.
  if (Array.from(message).length > 5000) {
    return void res.status(400).json({ error: "Messages cannot exceed 5,000 characters." });
  }

  const [rows, error] = await MessageModel.createMessage(
    res.locals.userId,
    chatId,
    message,
  );
  if (error) return databaseFailure(res, error);
  if (!rows.length) return void res.sendStatus(404);
  if (res.destroyed) return;

  const saved = rows[0] as SavedMessage;
  const { cursor_rowid, previous_id, ...publicMessage } = saved;
  const messageId = saved.id;
  const stream = createResponseStream(res, publicMessage);
  const subscriber = new RedisAiResponseSubscriber(messageId, {
    onChunk: stream.writeChunk,
    onDone: stream.finish,
    onError(operation, error) {
      recordFailure(res, operation, error);
      stream.fail("stream_failed");
    },
  });
  res.once("close", subscriber.close);

  if (!(await subscriber.waitForSubscription()) || res.destroyed) return;

  // Keep internal pagination fields in the job only.
  const [, queueError] = await enqueueAiRequest(res.locals.userId, saved);

  if (subscriber.closed || res.destroyed) return;
  if (queueError) {
    subscriber.close();
    recordFailure(res, "SqsSend", queueError);
    return stream.fail("queue_failed");
  }
  stream.startStream();
});
