type Kind = "chats" | "messages";
type Row = { date_created: string; id: string; cursor_rowid?: string };

// The token carries the last sort key, so the boundary row can disappear between requests.
export function decodeCursor(token: unknown, kind: Kind): string[] | null {
  // An empty array starts the first page. A null result signals an invalid cursor.
  if (token === undefined) return [];
  if (typeof token !== "string" || token.length > 512 || !/^[\w-]+$/.test(token)) return null;
  try {
    const cursor = JSON.parse(Buffer.from(token, "base64url").toString());
    if (!Array.isArray(cursor) || cursor.length !== 3) return null;
    const [type, date, key] = cursor;
    if (type !== kind || typeof date !== "string" || !date ||
        typeof key !== "string" || !key) return null;
    if (kind === "messages" && !/^[1-9]\d{0,18}$/.test(key)) return null;
    return [date, key];
  } catch {
    return null;
  }
}

export function page(rows: unknown[], kind: Kind, limit: number, hasMore = rows.length > limit) {
  // Keep the extra row out of the response and use it to decide whether to issue a cursor.
  const data = rows.slice(0, limit) as Row[];
  const last = data.at(-1);
  const key = kind === "messages" ? last?.cursor_rowid : last?.id;
  const next_cursor = hasMore && last
    ? Buffer.from(JSON.stringify([kind, last.date_created, key])).toString("base64url")
    : null;
  // Keep the internal SQLite row ID out of the message objects.
  for (const row of data) delete row.cursor_rowid;
  return { data, next_cursor };
}
