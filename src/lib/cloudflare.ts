import { measure } from "../../triggers/metrics.mjs";
import { attempt } from "./https.ts";
import Cloudflare from "cloudflare";

const {
  CLOUDFLARE_API_TOKEN: apiToken,
  CLOUDFLARE_ID: accountId,
  CLOUDFLARE_D1_DB_ID: databaseId,
} = process.env;

if (!apiToken || !accountId || !databaseId) {
  throw new Error(
    "Configure CLOUDFLARE_API_TOKEN, CLOUDFLARE_ID and CLOUDFLARE_D1_DB_ID",
  );
}

export const cloudflare = new Cloudflare({ apiToken });

export const db = (sql: string, params: string[] = []) =>
  cloudflare.d1.database.query(databaseId, {
    account_id: accountId,
    sql,
    params,
  });

// D1 returns one result per SQL statement inside the SDK's page.
export function query(sql: string, params: string[]) {
  // Time the query and return either rows or an error to the route.
  return attempt(() => measure("D1Query", async () => {
    const [result] = (await db(sql, params)).result;
    if (!result?.success || !Array.isArray(result.results)) {
      throw new Error("D1 query failed");
    }
    return result.results;
  }));
}
