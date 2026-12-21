type Kind = "chats" | "messages";
type Row = { date_created: string; id: string; cursor_rowid?: string };

// The token carries the last sort key, so the boundary row can disappear between requests.
export function decodeCursor(token: unknown, kind: Kind): string[] | null {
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

export function page(rows: unknown[], kind: Kind, limit: number) {
  const data = rows.slice(0, limit) as Row[];
  const last = data.at(-1);
  const key = kind === "messages" ? last?.cursor_rowid : last?.id;
  const next_cursor = rows.length > limit && last
    ? Buffer.from(JSON.stringify([kind, last.date_created, key])).toString("base64url")
    : null;
  for (const row of data) delete row.cursor_rowid;
  return { data, next_cursor };
}
