import { databaseFailure } from "../lib/request-log.ts";
import { randomUUID } from "node:crypto";
import { json, Router } from "express";
import { query } from "../lib/cloudflare.ts";

export const chats = Router();

chats.get("/", async (_req, res) => {
  const [rows, error] = await query(
    "SELECT * FROM vw_chats WHERE user_id = ? ORDER BY date_created DESC, id DESC",
    [res.locals.userId],
  );
  if (error) return databaseFailure(res, error);
  res.json(rows);
});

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
  const name = req.body?.name;
  if (name != null && (typeof name !== "string" || !name.trim())) {
    return void res.status(400).json({ error: "Chat name must be a nonblank string or null" });
  }

  const params = [randomUUID(), res.locals.userId];
  const returning = "RETURNING id, name, user_id, date_created, date_updated";
  const [rows, error] = name == null
    ? await query(`INSERT INTO chats (id, user_id) VALUES (?, ?) ${returning}`, params)
    : await query(`INSERT INTO chats (id, user_id, name) VALUES (?, ?, ?) ${returning}`, [...params, name.trim()]);
  if (error || !rows.length) return databaseFailure(res, error);
  res.status(201).json(rows[0]);
});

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

chats.delete("/:id", async (req, res) => {
  const [rows, error] = await query(
    `UPDATE chats SET date_deleted = CURRENT_TIMESTAMP
     WHERE id = ? AND user_id = ? AND date_deleted IS NULL RETURNING id`,
    [req.params.id, res.locals.userId],
  );
  if (error) return databaseFailure(res, error);
  res.sendStatus(rows.length ? 204 : 404);
});
