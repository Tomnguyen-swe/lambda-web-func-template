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
