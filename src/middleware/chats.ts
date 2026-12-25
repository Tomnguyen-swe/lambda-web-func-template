import { MessageCache } from "../models/message-cache.ts";
import { decodeCursor, page } from "../lib/cursor.ts";
import { databaseFailure } from "../lib/request-log.ts";
import { json, Router } from "express";
import { ChatModel } from "../models/chats.ts";

export const chats = Router();

chats.get("/", async (req, res) => {
  // Validate the optional title search and pagination cursor.
  const search = req.query.q ?? "";
  if (typeof search !== "string") return void res.sendStatus(400);
  const limit = 20;
  const cursor = decodeCursor(req.query.cursor, "chats");
  if (!cursor) return void res.status(400).json({ error: "Invalid cursor" });
  const [rows, error] = await ChatModel.getChats(res.locals.userId, search, cursor, limit);
  if (error) return databaseFailure(res, error);
  res.json(page(rows, "chats", limit));
});

// Look up a direct chat link. Missing, deleted and other users’ chats all return 404.
chats.get("/:id", async (req, res) => {
  const [rows, error] = await ChatModel.getChat(res.locals.userId, req.params.id);
  if (error) return databaseFailure(res, error);
  if (!rows.length) return void res.sendStatus(404);
  res.json(rows[0]);
});

chats.post("/", json(), async (req, res) => {
  // A new chat can be unnamed, but a supplied title must contain text.
  const name = req.body?.name;
  if (name != null && (typeof name !== "string" || !name.trim())) {
    return void res.status(400).json({ error: "Chat name must be a nonblank string or null" });
  }

  const [rows, error] = await ChatModel.createChat(res.locals.userId, name);
  if (error || !rows.length) return databaseFailure(res, error);
  res.status(201).json(rows[0]);
});

// Require a nonblank title and rename only an active chat owned by this user.
chats.put("/:id", json(), async (req, res) => {
  const name = req.body?.name;
  if (typeof name !== "string" || !name.trim()) {
    return void res.status(400).json({ error: "Chat name must be a nonblank string" });
  }
  const [rows, error] = await ChatModel.renameChat(res.locals.userId, req.params.id, name);
  if (error) return databaseFailure(res, error);
  if (!rows.length) return void res.sendStatus(404);
  res.json(rows[0]);
});

// Hide the chat immediately. The nightly worker copies its deletion time to the messages.
chats.delete("/:id", async (req, res) => {
  const [rows, error] = await ChatModel.deleteChat(res.locals.userId, req.params.id);
  if (error) return databaseFailure(res, error);
  if (rows.length) await new MessageCache(res.locals.userId, req.params.id).invalidate();
  res.sendStatus(rows.length ? 204 : 404);
});
