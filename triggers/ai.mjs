import { cacheRow, fillKey, messageKey, messageLimit, messageTtl, returningMessage } from "../shared/message-cache.mjs";
import { emitCount, emitMetric, measure, startTimer } from "../shared/metrics.mjs";
import Cloudflare from "cloudflare";
import { Redis } from "@upstash/redis";
import { randomInt } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

// Match shared/https.ts in the standalone Lambda package.
async function attempt(run) {
  try {
    return [await run(), null];
  } catch (cause) {
    return [null, cause instanceof Error ? cause : new Error("Operation failed", { cause })];
  }
}

export function meows(pick = randomInt) {
  const repeat = (count, generate, separator = " ") =>
    Array.from({ length: count }, (_, i) => generate(i)).join(separator);
  const word = (i) => {
    const length = pick(5) === 0 ? 6 + pick(25) : 1 + pick(4);
    return (i === 0 ? "Me" : "me") + "o".repeat(length) + "w";
  };
  const sentence = () =>
    repeat(1 + pick(10), word) + [".", "!", "?", "..."][pick(4)];
  const paragraph = () => repeat(2 + pick(4), sentence);

  switch (pick(5)) {
    case 0:
      return word(0);
    case 1:
      return sentence();
    case 2:
      return paragraph();
    case 3:
      return repeat(2 + pick(3), paragraph, "\n\n");
    default: {
      const numbered = pick(2);
      const list = repeat(
        3 + pick(5),
        (i) => (numbered ? `${i + 1}. ` : "• ") + sentence(),
        "\n",
      );
      return paragraph() + "\n\n" + list;
    }
  }
}

const cloudflare = new Cloudflare({
  apiToken: process.env.CLOUDFLARE_API_TOKEN,
  timeout: 5000,
  maxRetries: 0,
});
const redis = Redis.fromEnv({
  enableAutoPipelining: false,
  retry: false,
  signal: () => AbortSignal.timeout(5000),
});

// The SQS mapping delivers one job per invocation.
export async function handler(event) {
  if (event.Records?.length !== 1) throw new Error("Expected one SQS record");
  const [job, parseError] = await attempt(() => JSON.parse(event.Records[0].body));
  if (parseError) throw parseError;
  // Accept older jobs queued before persisted rows were included.
  const { message, id } = job?.saved ?? { message: job?.message, id: job?.message_id };
  if (
    ![message, id].every((value) => typeof value === "string" && value.trim())
  ) {
    throw new Error("Invalid AI request");
  }

  // A stable primary key prevents duplicate replies on SQS redelivery.
  const generated = startTimer("MeowGeneration");
  const text = meows();
  generated();
  const replies = await measure("D1Query", async () => {
    const page = await cloudflare.d1.database.query(process.env.CLOUDFLARE_D1_DB_ID, {
      account_id: process.env.CLOUDFLARE_ID,
      sql: `INSERT INTO messages (id, message, role, chat_id)
            SELECT ?, ?, 'assistant', chat_id FROM vw_messages
            WHERE id = ? AND role = 'user' AND message = ?
            ON CONFLICT(id) DO NOTHING ${returningMessage},
            (SELECT user_id FROM chats WHERE chats.id = messages.chat_id) AS user_id`,
      params: [`assistant:${id}`, text, id, message],
    });
    const result = page.result?.[0];
    if (!result?.success || !Array.isArray(result.results)) {
      throw new Error("Failed to save assistant reply");
    }
    return result.results;
  });
  const [reply] = replies;
  // Deleted chats and duplicate deliveries produced no new row.
  if (!reply) return;
  const key = messageKey(reply.user_id, reply.chat_id);
  const [, cacheError] = await attempt(() => updateCache(key, job, reply));
  if (cacheError) {
    emitCount("MessageCache", "CacheError", 1);
    await attempt(() => redis.del(key, fillKey(key)));
  }
  await measure("RedisStream", () => stream(id, reply.message));
}

async function updateCache(key, job, reply) {
  const user = job.saved;
  if (!user || user.role !== "user" || user.chat_id !== reply.chat_id ||
      job.user_id !== reply.user_id || reply.previous_id !== user.id) {
    // Legacy jobs and interleaved turns cannot provide a contiguous pair.
    return redis.del(key, fillKey(key));
  }
  // A concurrent prefetch may already contain either persisted row.
  const prompt = cacheRow({ ...user, user_id: reply.user_id });
  const response = cacheRow(reply);
  await redis.multi()
    .del(fillKey(key))
    .lrem(key, 1, prompt)
    .lrem(key, 1, response)
    .lpush(key, prompt, response)
    .ltrim(key, 0, messageLimit - 1)
    .expire(key, messageTtl)
    .exec();
}

async function stream(id, message) {
  // At most 32 chunks and one completion marker, below the EMF limit of 100.
  const durations = [];
  let failures = 0;
  async function publish(payload) {
    const start = performance.now();
    try {
      return await redis.publish(id, payload);
    } catch (error) {
      failures++;
      throw error;
    } finally {
      durations.push(performance.now() - start);
    }
  }

  try {
    // Group longer replies to bound Redis round trips without losing whitespace.
    const words = message.match(/\s*\S+/gu);
    const size = Math.ceil(words.length / 32);
    for (let i = 0; i < words.length; i += size) {
      if (i) await delay(120);
      const chunk = words.slice(i, i + size).join("");
      const listeners = await publish({ type: "chunk", message: chunk });
      if (!listeners) return;
    }
    await publish({ type: "done" });
  } finally {
    if (durations.length) emitMetric("RedisPublish", durations, failures);
  }
}
