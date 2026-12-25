import Cloudflare from "cloudflare";
import { emitCount, measure } from "../shared/metrics.mjs";

const cloudflare = new Cloudflare({
  apiToken: process.env.CLOUDFLARE_API_TOKEN,
  timeout: 45000,
  maxRetries: 0,
});

const sql = `
UPDATE messages
SET date_deleted = (
    SELECT chats.date_deleted
    FROM chats
    WHERE chats.id = messages.chat_id
)
WHERE messages.date_deleted IS NULL
  AND messages.chat_id IN (
      SELECT id
      FROM chats
      WHERE date_deleted IS NOT NULL
  );`;

export async function handler() {
  return measure("D1Query", async () => {
    const page = await cloudflare.d1.database.query(
      process.env.CLOUDFLARE_D1_DB_ID,
      {
        account_id: process.env.CLOUDFLARE_ID,
        sql,
      },
    );
    const result = page.result?.[0];
    if (!result?.success) throw new Error("D1 message cleanup failed");
    const updated = result.meta?.changes;
    emitCount("D1Query", "MessagesSoftDeleted", updated);
    return { updated };
  });
}
