import { randomUUID } from "node:crypto";
import { json, Router } from "express";
import { query } from "../lib/cloudflare.ts";
import { sendPage } from "../lib/pagination.ts";

export const messages = Router();

messages.get("/", (req, res) => {
  const chatId = req.query.chat_id;
  if (typeof chatId !== "string" || !chatId.trim()) {
    return void res.status(400).json({ error: "chat_id is required" });
  }
  return sendPage(req, res, "SELECT * FROM vw_messages WHERE user_id = ? AND chat_id = ?", [
    res.locals.userId, chatId,
  ]);
});
messages.get("/:id", (_req, res) => res.sendStatus(501));

messages.post("/", json(), async (req, res) => {
  const { chat_id: chatId, message } = req.body ?? {};
  if (typeof chatId !== "string" || !chatId.trim() ||
      typeof message !== "string" || !message.trim()) {
    return void res.status(400).json({ error: "chat_id and message are required" });
  }

  // Only the worker writes assistant messages. Check ownership in the insert itself.
  const [rows, error] = await query(
    `INSERT INTO messages (id, message, role, chat_id)
     SELECT ?, ?, 'user', id FROM vw_chats WHERE id = ? AND user_id = ?
     RETURNING id, message, role, chat_id, date_created, date_updated`,
    [randomUUID(), message, chatId, res.locals.userId],
  );
  if (error) return void res.sendStatus(502);
  if (!rows.length) return void res.sendStatus(404);
  res.status(201).json(rows[0]);
});

messages.put("/:id", (_req, res) => res.sendStatus(501));
