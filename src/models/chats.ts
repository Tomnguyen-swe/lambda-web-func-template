import { randomUUID } from "node:crypto";
import { query } from "../../shared/cloudflare.ts";

export class ChatModel {
  static getChats(userId: string, search: string, cursor: string[], limit: number) {
    // Load one extra active chat to determine whether another page exists.
    return query(
      `SELECT * FROM vw_chats WHERE user_id = ?
       ${search ? "AND instr(lower(coalesce(name, 'New chat')), lower(?)) > 0" : ""}
       ${cursor.length ? "AND (date_created, id) < (?, ?)" : ""}
       ORDER BY date_created DESC, id DESC LIMIT ?`,
      [userId, ...(search ? [search] : []), ...cursor, String(limit + 1)],
    );
  }

  static getChat(userId: string, chatId: string) {
    return query(
      "SELECT * FROM vw_chats WHERE id = ? AND user_id = ?",
      [chatId, userId],
    );
  }

  static createChat(userId: string, name?: string | null) {
    // Let D1 supply the default title when the caller omits it.
    const params = [randomUUID(), userId];
    const returning = "RETURNING id, name, user_id, date_created, date_updated";
    if (name == null) {
      return query(`INSERT INTO chats (id, user_id) VALUES (?, ?) ${returning}`, params);
    }
    return query(`INSERT INTO chats (id, user_id, name) VALUES (?, ?, ?) ${returning}`, [...params, name.trim()]);
  }

  static renameChat(userId: string, chatId: string, name: string) {
    return query(
      `UPDATE chats SET name = ?, date_updated = CURRENT_TIMESTAMP
       WHERE id = ? AND user_id = ? AND date_deleted IS NULL
       RETURNING id, name, user_id, date_created, date_updated`,
      [name.trim(), chatId, userId],
    );
  }

  static deleteChat(userId: string, chatId: string) {
    // The nightly worker copies this timestamp to the chat's messages.
    return query(
      `UPDATE chats SET date_deleted = CURRENT_TIMESTAMP
       WHERE id = ? AND user_id = ? AND date_deleted IS NULL RETURNING id`,
      [chatId, userId],
    );
  }
}
