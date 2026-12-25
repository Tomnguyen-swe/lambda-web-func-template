import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test, { mock, after } from "node:test";

// Cloudflare captures fetch when its client is constructed.
const transport = mock.method(globalThis, "fetch", () => { throw new Error("Unexpected request"); });
after(() => transport.mock.restore());

Object.assign(process.env, {
  CLOUDFLARE_API_TOKEN: "test",
  CLOUDFLARE_ID: "account",
  CLOUDFLARE_D1_DB_ID: "database",
  UPSTASH_REDIS_REST_URL: "https://redis.example.com",
  UPSTASH_REDIS_REST_TOKEN: "test",
});
const { handler, meows } = await import("../triggers/ai.mjs");

test("meows range from a single word to paragraphs and both list styles", () => {
  function generate(...choices) {
    return meows(max => choices.shift() ?? max - 1);
  }
  assert.equal(generate(0, 1, 0), "Meow");
  assert.equal(generate(0, 0, 24), "Me" + "o".repeat(30) + "w");
  assert.equal(generate(1, 0, 1, 0, 2), "Meow?");
  assert.equal(generate(2).split("...").length - 1, 5);
  assert.equal(generate(3).split("\n\n").length, 4);
  assert.match(generate(4, 0), /\n\n• Meo.*\n• Meo/);
  assert.match(generate(4, 1), /\n\n1\. Meo.*\n2\. Meo/);
});

function captureMetrics(t) {
  const previous = process.env.METRICS_FUNCTION_NAME;
  process.env.METRICS_FUNCTION_NAME = "test-worker";
  t.after(() => {
    if (previous === undefined) delete process.env.METRICS_FUNCTION_NAME;
    else process.env.METRICS_FUNCTION_NAME = previous;
  });
  const events = [];
  const write = process.stdout.write.bind(process.stdout);
  t.mock.method(process.stdout, "write", (line, ...args) => {
    if (typeof line !== "string" || !line.startsWith('{"_aws":')) return write(line, ...args);
    events.push(JSON.parse(line));
    return true;
  });
  return events;
}

function setup(t, failure) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  sql.exec(readFileSync(new URL("../dbo/tables.sql", import.meta.url), "utf8"));
  sql.exec("INSERT INTO chats(id,user_id) VALUES ('chat','alice')");
  const id = crypto.randomUUID();
  sql.prepare("INSERT INTO messages(id,chat_id,message) VALUES (?,'chat','Hi')").run(id);
  const saved = sql.prepare("SELECT id, chat_id, role, message, date_created, date_updated, CAST(rowid AS TEXT) cursor_rowid, NULL previous_id FROM messages").get();
  const event = { Records: [{ body: JSON.stringify({ saved, user_id: "alice" }) }] };
  const list = [];
  const transactions = [];
  const queries = [];
  const chunks = [];
  const replies = () => sql.prepare("SELECT * FROM messages WHERE role='assistant'").all();
  transport.mock.mockImplementation(async (url, init) => {
    const body = JSON.parse(init.body);
    if (body.sql) {
      queries.push(body.sql);
      if (failure === "query") {
        return Response.json({ success: false, errors: [{ code: 1000, message: "D1 failed" }] }, { status: 500 });
      }
      assert.match(String(url), /accounts\/account\/d1\/database\/database\/query$/);
      const results = sql.prepare(body.sql).all(...body.params);
      return Response.json({ success: true, result: [{ success: true, results }] });
    }
    assert.equal(replies().length, 1);
    if (Array.isArray(body[0])) {
      transactions.push(body);
      return Response.json(body.map(([command, key, ...args]) => {
        if (command === "del") {
          assert.equal(key, "fill:messages:v2:alice:chat");
          return { result: 1 };
        }
        assert.equal(key, "messages:v2:alice:chat");
        switch (command) {
          case "lrem": {
            const index = list.findIndex(row => JSON.stringify(row) === args[1]);
            if (index >= 0) list.splice(index, 1);
            return { result: Number(index >= 0) };
          }
          case "lpush":
            for (const item of args) list.unshift(JSON.parse(item));
            return { result: list.length };
          case "ltrim": list.splice(Number(args[1]) + 1); return { result: "OK" };
          case "expire": return { result: 1 };
          default: throw new Error(command);
        }
      }));
    }
    if (body[0] === "del") return Response.json({ result: 1 });
    assert.equal(body[0], "publish");
    assert.equal(body[1], id);
    assert.doesNotMatch(body[2], /\n/);
    const event = JSON.parse(body[2]);
    if (failure === event.type) return Response.json({ error: "publish failed" });
    chunks.push(event);
    return Response.json({ result: 1 });
  });
  return { sql, event, chunks, replies, list, transactions, queries };
}

test("worker saves before publishing, streams exact text and ignores redelivery", async t => {
  const { event, chunks, replies, list, transactions, queries } = setup(t);
  const events = captureMetrics(t);
  await handler(event);
  assert.deepEqual(list.map(row => row.role), ["assistant", "user"]);
  assert.equal(list[0].previous_id, list[1].id);
  assert.equal(queries.length, 1);
  assert.match(queries[0], /^INSERT INTO messages/);
  assert.equal(Number(transactions[0].at(-1)[2]), 604800);
  assert.deepEqual(events.map(e => e.Operation), ["MeowGeneration", "D1Query", "RedisPublish", "RedisStream"]);
  const publish = events[2];
  assert.equal(publish.Duration.length, chunks.length);
  assert.ok(publish.Duration.every(ms => Number.isFinite(ms) && ms >= 0));
  assert.equal(publish.Failures, 0);
  await handler(event);
  assert.equal(queries.length, 2);
  assert.equal(transactions.length, 1);
  assert.equal(replies().length, 1);
  assert.equal(replies()[0].chat_id, "chat");
  assert.match(replies()[0].message, /^Meo+w/);
  assert.deepEqual(chunks.pop(), { type: "done" });
  assert.ok(chunks.every(chunk => chunk.type === "chunk"));
  assert.equal(chunks.map(chunk => chunk.message).join(""), replies()[0].message);
  assert.ok(chunks.length <= 32);
});

test("deleted chats receive no reply", async t => {
  const { sql, event, chunks, replies } = setup(t);
  sql.exec("UPDATE chats SET date_deleted = CURRENT_TIMESTAMP");
  await handler(event);
  assert.deepEqual(chunks, []);
  assert.deepEqual(replies(), []);
});

test("worker rejects malformed jobs", async () => {
  await assert.rejects(handler({ Records: [{ body: "{}" }] }), /Invalid AI request/);
});

test("invalid JSON throws before any SDK call", async () => {
  await assert.rejects(handler({ Records: [{ body: "{" }] }), SyntaxError);
});

for (const failure of ["query", "chunk", "done"]) {
  test(`worker throws when ${failure} fails`, async t => {
    const { event, replies, chunks } = setup(t, failure);
    const events = captureMetrics(t);
    await assert.rejects(handler(event), failure === "query" ? /D1 failed/ : /publish failed/);
    const publishes = events.filter(e => e.Operation === "RedisPublish");
    assert.equal(publishes.length, failure === "query" ? 0 : 1);
    if (publishes.length) {
      assert.equal(publishes[0].Failures, 1);
      assert.equal(publishes[0].Duration.length, chunks.length + 1);
    }
    assert.equal(replies().length, failure === "query" ? 0 : 1);
    assert.equal(chunks.length > 0, failure === "done");
  });
}

test("warm turns prepend the persisted pair, trim to 30 and renew only that chat for seven days", async t => {
  const { sql, event, list, transactions, queries } = setup(t);
  const job = JSON.parse(event.Records[0].body);
  const insert = sql.prepare("INSERT INTO messages(id,chat_id,message,date_created) VALUES (?,'chat','old','2020-01-01')");
  for (let i = 1; i <= 30; i++) {
    insert.run(String(i));
    list.unshift({ id: String(i) });
  }
  job.saved.previous_id = "30";
  event.Records[0].body = JSON.stringify(job);
  await handler(event);
  assert.deepEqual(transactions.map(tx => tx.map(cmd => cmd[0])), [["del", "lrem", "lrem", "lpush", "ltrim", "expire"]]);
  assert.equal(queries.length, 1);
  assert.match(queries[0], /^INSERT INTO messages/);
  assert.equal(Number(transactions[0].at(-1)[2]), 604800);
  assert.equal(list.length, 30);
  assert.equal(list.at(-1).id, "3");
  assert.equal(list[0].previous_id, job.saved.id);
  assert.deepEqual(list[1], { ...job.saved, user_id: "alice" });
});

test("a prefetched user row appears only once after the assistant write", async t => {
  const { event, list, queries } = setup(t);
  const { saved } = JSON.parse(event.Records[0].body);
  const { id, message, role, chat_id, date_created, date_updated, cursor_rowid } = saved;
  list.push({ id, message, role, chat_id, user_id: "alice", date_created, date_updated, cursor_rowid, previous_id: null });
  await handler(event);
  assert.deepEqual(list.map(row => row.id), ["assistant:" + id, id]);
  assert.equal(queries.length, 1);
});
