import { randomUUID } from "node:crypto";
import { query } from "../lib/cloudflare.ts";

export class MessageModel {
  static getMessages(userId: string, chatId: string, cursor: string[], limit: number) {
    // The row ID breaks ties between messages sent in the same second.
    return query(
      `SELECT m.id, m.message, m.role, m.chat_id, c.user_id, m.date_created, m.date_updated,
              CAST(m.rowid AS TEXT) AS cursor_rowid
       FROM messages m JOIN vw_chats c ON c.id = m.chat_id
       WHERE c.user_id = ? AND m.chat_id = ? AND m.date_deleted IS NULL
       ${cursor.length ? "AND (m.date_created, m.rowid) < (?, CAST(? AS INTEGER))" : ""}
       ORDER BY m.date_created DESC, m.rowid DESC LIMIT ?`,
      [userId, chatId, ...cursor, String(limit + 1)],
    );
  }

  static createMessage(userId: string, chatId: string, message: string) {
    // Check ownership in the insert. Only the worker writes assistant messages.
    return query(
      `INSERT INTO messages (id, message, role, chat_id)
       SELECT ?, ?, 'user', id FROM vw_chats WHERE id = ? AND user_id = ?
       RETURNING id, message, role, chat_id, date_created, date_updated`,
      [randomUUID(), message, chatId, userId],
    );
  }
}
