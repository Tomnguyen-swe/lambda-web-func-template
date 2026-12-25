import { cacheRow, fillKey, messageKey, messageLimit, messageTtl } from "../../shared/message-cache.mjs";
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
  #deadline = 0;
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
    // An incomplete or overlapping list needs a fresh D1 snapshot.
    const last = rows.at(-1);
    if (!last || (rows.length < messageLimit && last.previous_id !== null) ||
        rows.some((row, i) => !row?.cursor_rowid || row.user_id !== this.#userId ||
          row.chat_id !== this.#chatId || (i > 0 && rows[i - 1].previous_id !== row.id))) {
      emitCount("MessageCache", "CacheMiss", 1);
      const [, failure] = await attempt(() => this.#reserve());
      if (failure) emitCount("MessageCache", "CacheError", 1);
      return null;
    }
    emitCount("MessageCache", "CacheHit", 1);
    return page(rows.map(({ previous_id, ...row }) => row), "messages", messageLimit, last.previous_id !== null);
  }

  // Only one reader can stage a page. A worker or deletion can cancel the
  // staging list without letting another reader reuse it during this query.
  async #reserve() {
    const staging = fillKey(this.#key);
    const started = Date.now();
    if (!await cacheRedis.set(`lease:${staging}`, "1", { nx: true, ex: 15 })) return;
    await cacheRedis.multi().del(staging).rpush(staging, "pending").expire(staging, 15).exec();
    this.#deadline = started + 10_000;
  }

  async fill(rows: unknown[]) {
    if (Date.now() >= this.#deadline) return;
    const staging = fillKey(this.#key);
    const lease = `lease:${staging}`;
    if (!rows.length) return cacheRedis.del(staging, lease);
    const snapshot = rows as CachedRow[];
    const items = snapshot.slice(0, messageLimit).map((row, i) =>
      cacheRow(row, snapshot[i + 1]?.id ?? null));
    // RPUSHX cannot recreate a canceled list. RENAME publishes the whole
    // snapshot or fails with a missing source, leaving the live key alone.
    return cacheRedis.multi()
      .rpushx(staging, ...items)
      .lpop(staging)
      .expire(staging, messageTtl)
      .rename(staging, this.#key)
      .del(lease)
      .exec();
  }

  async invalidate() {
    const [, error] = await attempt(() => cacheRedis.del(this.#key, fillKey(this.#key)));
    if (error) emitCount("MessageCache", "CacheError", 1);
  }
}
