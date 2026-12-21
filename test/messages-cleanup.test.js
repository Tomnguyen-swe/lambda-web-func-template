import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

test("nightly cleanup copies deletion times once and reports D1 failures", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(readFileSync(new URL("../dbo/tables.sql", import.meta.url), "utf8"));
  db.exec(`
    INSERT INTO chats (id, user_id, date_deleted) VALUES
      ('active', 'alice', NULL), ('deleted', 'alice', '2026-12-19 18:00:00');
    INSERT INTO messages (id, chat_id, message, date_deleted) VALUES
      ('1', 'active', 'keep', NULL),
      ('2', 'deleted', 'update', NULL),
      ('3', 'deleted', 'preserve', '2026-12-01 12:00:00');
  `);
  Object.assign(process.env, {
    METRICS_FUNCTION_NAME: "test-messages-cleanup",
    CLOUDFLARE_API_TOKEN: "test",
    CLOUDFLARE_ID: "account",
    CLOUDFLARE_D1_DB_ID: "database",
  });
  const events = [];
  const write = process.stdout.write.bind(process.stdout);
  t.mock.method(process.stdout, "write", (line, ...args) => {
    if (typeof line !== "string" || !line.startsWith('{"_aws":')) return write(line, ...args);
    events.push(JSON.parse(line));
    return true;
  });
  const transport = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.match(String(url), /accounts\/account\/d1\/database\/database\/query$/);
    const { sql } = JSON.parse(options.body);
    const { changes } = db.prepare(sql).run();
    return Response.json({ success: true, result: [{ success: true, meta: { changes } }] });
  });
  const { handler } = await import("../triggers/messages-cleanup.mjs");
  assert.deepEqual(await handler(), { updated: 1 });
  assert.deepEqual(await handler(), { updated: 0 });
  assert.deepEqual(db.prepare("SELECT date_deleted FROM messages ORDER BY id").all()
    .map(row => row.date_deleted), [null, "2026-12-19 18:00:00", "2026-12-01 12:00:00"]);

  transport.mock.mockImplementation(async () =>
    Response.json({ success: true, result: [{ success: false }] }));
  await assert.rejects(handler(), /D1 message cleanup failed/);

  const counts = events.filter(event => "MessagesSoftDeleted" in event);
  assert.deepEqual(counts.map(event => event.MessagesSoftDeleted), [1, 0]);
  assert.deepEqual(counts[0]._aws.CloudWatchMetrics[0].Metrics, [
    { Name: "MessagesSoftDeleted", Unit: "Count" },
  ]);
  const timings = events.filter(event => "Duration" in event);
  assert.deepEqual(timings.map(event => event.Failures), [0, 0, 1]);
  for (const event of events) {
    assert.equal(event.FunctionName, "test-messages-cleanup");
    assert.equal(event.Operation, "D1Query");
    assert.equal(event._aws.CloudWatchMetrics[0].Namespace, "CatGPT");
  }
});
