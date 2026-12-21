import { decodeCursor, page } from "../lib/cursor.ts";
import { databaseFailure } from "../lib/request-log.ts";
import { randomUUID } from "node:crypto";
import { json, Router } from "express";
import { query } from "../lib/cloudflare.ts";

export const chats = Router();

chats.get("/", async (req, res) => {
  // Validate the optional title search and pagination cursor.
  const search = req.query.q ?? "";
  if (typeof search !== "string") return void res.sendStatus(400);
  const limit = 20;
  const cursor = decodeCursor(req.query.cursor, "chats");
  if (!cursor) return void res.status(400).json({ error: "Invalid cursor" });
  // Load active chats for this user. One extra row tells us if another page exists.
  const [rows, error] = await query(
    `SELECT * FROM vw_chats WHERE user_id = ?
     ${search ? "AND instr(lower(coalesce(name, 'New chat')), lower(?)) > 0" : ""}
     ${cursor.length ? "AND (date_created, id) < (?, ?)" : ""}
     ORDER BY date_created DESC, id DESC LIMIT ?`,
    [res.locals.userId, ...(search ? [search] : []), ...cursor, String(limit + 1)],
  );
  if (error) return databaseFailure(res, error);
  res.json(page(rows, "chats", limit));
});

// Look up a direct chat link. Missing, deleted and other users’ chats all return 404.
chats.get("/:id", async (req, res) => {
  const [rows, error] = await query(
    "SELECT * FROM vw_chats WHERE id = ? AND user_id = ?",
    [req.params.id, res.locals.userId],
  );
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

  // Generate the ID on the server and take the owner from the verified session.
  const params = [randomUUID(), res.locals.userId];
  // Return the saved chat without a separate lookup.
  const returning = "RETURNING id, name, user_id, date_created, date_updated";
  const [rows, error] = name == null
    ? await query(`INSERT INTO chats (id, user_id) VALUES (?, ?) ${returning}`, params)
    : await query(`INSERT INTO chats (id, user_id, name) VALUES (?, ?, ?) ${returning}`, [...params, name.trim()]);
  if (error || !rows.length) return databaseFailure(res, error);
  res.status(201).json(rows[0]);
});

// Require a nonblank title and rename only an active chat owned by this user.
chats.put("/:id", json(), async (req, res) => {
  const name = req.body?.name;
  if (typeof name !== "string" || !name.trim()) {
    return void res.status(400).json({ error: "Chat name must be a nonblank string" });
  }
  const [rows, error] = await query(
    `UPDATE chats SET name = ?, date_updated = CURRENT_TIMESTAMP
     WHERE id = ? AND user_id = ? AND date_deleted IS NULL
     RETURNING id, name, user_id, date_created, date_updated`,
    [name.trim(), req.params.id, res.locals.userId],
  );
  if (error) return databaseFailure(res, error);
  if (!rows.length) return void res.sendStatus(404);
  res.json(rows[0]);
});

// Hide the chat immediately. The nightly worker copies its deletion time to the messages.
chats.delete("/:id", async (req, res) => {
  const [rows, error] = await query(
    `UPDATE chats SET date_deleted = CURRENT_TIMESTAMP
     WHERE id = ? AND user_id = ? AND date_deleted IS NULL RETURNING id`,
    [req.params.id, res.locals.userId],
  );
  if (error) return databaseFailure(res, error);
  res.sendStatus(rows.length ? 204 : 404);
});
