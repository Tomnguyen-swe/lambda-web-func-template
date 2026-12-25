import { messageKey, messageLimit } from "../../shared/message-cache.mjs";
import { Redis } from "@upstash/redis";
import { emitCount } from "../../shared/metrics.mjs";
import { page } from "../lib/cursor.ts";
import { attempt } from "../../shared/https.ts";

// Cache requests can time out quickly without interrupting Pub/Sub.
export const cacheRedis = Redis.fromEnv({
  enableAutoPipelining: false,
  retry: false,
  signal: () => AbortSignal.timeout(500),
});

type CachedRow = {
  id: string;
  previous_id: string | null;
  cursor_rowid: string;
  chat_id: string;
  user_id: string;
};

export class MessageCache {
  #key: string;
  #userId: string;
  #chatId: string;

  constructor(userId: string, chatId: string) {
    this.#userId = userId;
    this.#chatId = chatId;
    this.#key = messageKey(userId, chatId);
  }

  async read() {
    const [rows, error] = await attempt(() =>
      cacheRedis.lrange<CachedRow>(this.#key, 0, messageLimit - 1),
    );
    if (error) {
      emitCount("MessageCache", "CacheError", 1);
      return null;
    }
    // Reject incomplete or overlapping turns while the worker repairs them.
    const last = rows.at(-1);
    if (!last || (rows.length < messageLimit && last.previous_id !== null) ||
        rows.some((row, i) => !row?.cursor_rowid || row.user_id !== this.#userId ||
          row.chat_id !== this.#chatId || (i > 0 && rows[i - 1].previous_id !== row.id))) {
      emitCount("MessageCache", "CacheMiss", 1);
      return null;
    }
    emitCount("MessageCache", "CacheHit", 1);
    return page(rows.map(({ previous_id, ...row }) => row), "messages", messageLimit, last.previous_id !== null);
  }

  async invalidate() {
    const [, error] = await attempt(() => cacheRedis.del(this.#key));
    if (error) emitCount("MessageCache", "CacheError", 1);
  }
}
