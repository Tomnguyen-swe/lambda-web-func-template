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

function setup(t, failure) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  sql.exec(readFileSync(new URL("../dbo/tables.sql", import.meta.url), "utf8"));
  sql.exec("INSERT INTO chats(id,user_id) VALUES ('chat','alice')");
  const id = crypto.randomUUID();
  sql.prepare("INSERT INTO messages(id,chat_id,message) VALUES (?,'chat','Hi')").run(id);
  const event = { Records: [{ body: JSON.stringify({ message: "Hi", message_id: id }) }] };
  const chunks = [];
  const replies = () => sql.prepare("SELECT * FROM messages WHERE role='assistant'").all();
  transport.mock.mockImplementation(async (url, init) => {
    const body = JSON.parse(init.body);
    if (body.sql) {
      if (failure === "query") {
        return Response.json({ success: false, errors: [{ code: 1000, message: "D1 failed" }] }, { status: 500 });
      }
      assert.match(String(url), /accounts\/account\/d1\/database\/database\/query$/);
      const results = sql.prepare(body.sql).all(...body.params);
      return Response.json({ success: true, result: [{ success: true, results }] });
    }
    assert.equal(replies().length, 1);
    assert.equal(body[0], "publish");
    assert.equal(body[1], id);
    assert.doesNotMatch(body[2], /\n/);
    const event = JSON.parse(body[2]);
    if (failure === event.type) return Response.json({ error: "publish failed" });
    chunks.push(event);
    return Response.json({ result: 1 });
  });
  return { sql, event, chunks, replies };
}

test("worker saves before publishing, streams exact text and ignores redelivery", async t => {
  const { event, chunks, replies } = setup(t);
  await handler(event);
  await handler(event);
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
    await assert.rejects(handler(event), failure === "query" ? /D1 failed/ : /publish failed/);
    assert.equal(replies().length, failure === "query" ? 0 : 1);
    assert.equal(chunks.length > 0, failure === "done");
  });
}
