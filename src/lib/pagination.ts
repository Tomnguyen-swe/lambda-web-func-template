import type { Request, Response } from "express";
import { query } from "./cloudflare.ts";

function parseCursor(cursor: unknown) {
  if (typeof cursor !== "string" || !/^[A-Za-z0-9_-]{1,256}$/.test(cursor)) return;
  const decoded = Buffer.from(cursor, "base64url").toString();
  const match = /^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)\|([^|]+)$/.exec(decoded);
  if (match) return [match[1], match[2]];
}

// Callers supply a fixed SELECT with an ownership WHERE clause.
// The ID breaks ties when several rows share the same creation second.
export async function sendPage(req: Request, res: Response, sql: string, params: string[]) {
  const { limit = "25", cursor } = req.query;
  if (typeof limit !== "string" || !/^(?:[1-9]\d?|100)$/.test(limit)) {
    return void res.status(400).json({ error: "limit must be between 1 and 100" });
  }
  if (cursor !== undefined) {
    const position = parseCursor(cursor);
    if (!position) return void res.status(400).json({ error: "Invalid cursor" });
    sql += " AND (date_created, id) < (?, ?)";
    params.push(...position);
  }

  const size = Number(limit);
  const [rows, error] = await query(sql + " ORDER BY date_created DESC, id DESC LIMIT ?", [
    ...params, String(size + 1),
  ]);
  if (error) return void res.sendStatus(502);
  if (rows.length > size) {
    const last = rows[size - 1] as { date_created: string; id: string };
    const next = Buffer.from(last.date_created + "|" + last.id).toString("base64url");
    res.set("X-Next-Cursor", next);
  }
  res.json(rows.slice(0, size));
}
