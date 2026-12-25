import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { SQSClient, SendMessageCommand } from "@aws-sdk/client-sqs";
import { EventEmitter } from "node:events";
import express from "express";

Object.assign(process.env, {
  UPSTASH_REDIS_REST_URL: "https://redis.example.com",
  UPSTASH_REDIS_REST_TOKEN: "test",
  AI_QUEUE_URL: "https://sqs.us-west-2.amazonaws.com/123456789012/test",
  CLOUDFLARE_API_TOKEN: "test",
  CLOUDFLARE_ID: "account",
  CLOUDFLARE_D1_DB_ID: "database",
});
const { cloudflare } = await import("../shared/cloudflare.ts");
const { chats } = await import("../src/middleware/chats.ts");

const { redis } = await import("../src/models/redis-ai-response-subscriber.ts");
const { cacheRedis, MessageCache } = await import("../src/models/message-cache.ts");

const entries = new Map();
test.beforeEach(t => {
  entries.clear();
  t.mock.method(cacheRedis, "set", async (key, value) => {
    if (entries.has(key)) return null;
    entries.set(key, value);
    return "OK";
  });
  t.mock.method(cacheRedis, "del", async (...keys) => keys.filter(key => entries.delete(key)).length);
  t.mock.method(cacheRedis, "multi", () => {
    const tx = {
      del(key) { entries.delete(key); return tx; },
      rpush(key, item) { entries.set(key, [item]); return tx; },
      rpushx(key, ...items) { entries.get(key)?.push(...items); return tx; },
      lpop(key) { entries.get(key)?.shift(); return tx; },
      expire(key, seconds) { tx.ttl = seconds; return tx; },
      rename(from, to) {
        if (entries.has(from)) entries.set(to, entries.get(from));
        entries.delete(from);
        return tx;
      },
      async exec() { return []; },
    };
    return tx;
  });
  t.mock.method(cacheRedis, "lrange", async key => entries.get(key) ?? []);
});

const { messages } = await import("../src/middleware/messages.ts");

const { startRequestLog, sendError } = await import("../src/lib/request-log.ts");
const app = express();
app.use((req, res, next) => {
  startRequestLog(req, res);
  res.locals.userId = req.testUser;
  next();
});
app.get("/api/v1/fault", async () => { throw new TypeError("private"); });
app.use("/api/v1/chats", chats);
app.use("/api/v1/messages", messages);
app.use((_req, res) => res.sendStatus(404));
app.use((error, _req, res, _next) => sendError(res, error));

function captureErrors(t) {
  const logs = [];
  t.mock.method(console, "error", line => logs.push(JSON.parse(line)));
  return logs;
}

async function request(method, path, body, user = "alice") {
  const req = new IncomingMessage(new Socket());
  req.testUser = user;
  req.method = method;
  req.url = "/api/v1" + path;
  if (body !== undefined) {
    const payload = Buffer.from(JSON.stringify(body));
    req.headers["content-type"] = "application/json";
    req.headers["content-length"] = String(payload.length);
    req.push(payload);
  }
  req.push(null);
  const res = new ServerResponse(req);
  const records = [];
  let ended = false;
  const data = await new Promise(resolve => {
    res.write = line => {
      records.push(JSON.parse(line));
      resolve();
      return true;
    };
    res.end = data => {
      res.emit("close");
      if (records.length && data) records.push(JSON.parse(data));
      ended = true;
      resolve(data);
    };
    app(req, res);
  });
  if (records.length) return { status: res.statusCode, body: records[0], records, res, ended: () => ended };
  return {
    status: res.statusCode,
    body: res.getHeader("content-type")?.includes("application/json") ? JSON.parse(data) : data,
  };
}

function setupDatabase(t) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  sql.exec(readFileSync(new URL("../dbo/tables.sql", import.meta.url), "utf8"));
  t.mock.method(cloudflare.d1.database, "query", async (_, { sql: statement, params }) => ({
    result: [{ success: true, results: sql.prepare(statement).all(...params) }],
  }));
  return sql;
}

test("messages accept 5,000 Unicode code points and reject longer input before any downstream calls", async t => {
  const sql = setupDatabase(t);
  sql.exec("INSERT INTO chats(id,user_id) VALUES ('chat','alice')");
  const subscribe = t.mock.method(redis, "subscribe", () => { throw new Error("offline"); });
  const send = t.mock.method(SQSClient.prototype, "send", async () => {});
  const post = message => request("POST", "/messages", { chat_id: "chat", message });
  const text = "🐈".repeat(5000);
  for (const oversized of [text + "x", "a".repeat(5001)]) {
    const response = await post(oversized);
    assert.equal(response.status, 400);
    assert.match(response.body.error, /5,000/);
  }
  assert.equal(cloudflare.d1.database.query.mock.callCount(), 0);
  assert.equal(subscribe.mock.callCount(), 0);
  assert.equal(send.mock.callCount(), 0);
  assert.equal((await post(text)).status, 201);
  assert.equal(sql.prepare("SELECT message FROM messages").get().message, text);
});

test("message creation ignores spoofed roles and only writes to owned active chats", async t => {
  const sql = setupDatabase(t);
  sql.exec("INSERT INTO chats(id,name,user_id) VALUES ('chat','Test','alice')");
  const payload = { chat_id: "chat", message: "Hello", role: "assistant", user_id: "alice" };
  const jobs = [];
  const subscriber = new EventEmitter();
  subscriber.unsubscribe = t.mock.fn(async () => {});
  const subscribe = t.mock.method(redis, "subscribe", () => subscriber);
  t.mock.method(SQSClient.prototype, "send", async command => {
    jobs.push(command);
    subscriber.emit("message", { message: { type: "chunk", message: "Hi" } });
  });
  const post = (body, user) => request("POST", "/messages", body, user);
  assert.equal((await post(payload, "bob")).status, 404);
  assert.equal((await post({ ...payload, chat_id: "missing" })).status, 404);
  assert.equal((await post({ ...payload, message: "  " })).status, 400);
  const pending = post(payload);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(subscribe.mock.callCount(), 1);
  assert.equal(jobs.length, 0);
  subscriber.emit("subscribe", 1);
  const created = await pending;
  assert.equal(created.status, 201);
  assert.equal(cacheRedis.del.mock.callCount(), 0);
  assert.equal(jobs.length, 1);
  assert.ok(jobs[0] instanceof SendMessageCommand);
  assert.equal(jobs[0].input.QueueUrl, process.env.AI_QUEUE_URL);
  assert.deepEqual(JSON.parse(jobs[0].input.MessageBody), {
    user_id: "alice",
    saved: { ...created.body, cursor_rowid: "1", previous_id: null },
  });
  assert.deepEqual(subscribe.mock.calls.map(call => call.arguments), [[created.body.id]]);
  assert.match(created.res.getHeader("content-type"), /application\/x-ndjson/);
  subscriber.emit("message", { message: " there!\n" });
  assert.deepEqual(created.records.slice(1), [{ chunk: "Hi" }, { chunk: " there!\n" }]);
  assert.equal(created.ended(), false);
  subscriber.emit("message", { message: { type: "done" } });
  assert.equal(created.ended(), true);
  assert.deepEqual(created.records.at(-1), { type: "done" });
  created.res.emit("close");
  assert.equal(subscriber.unsubscribe.mock.callCount(), 1);
  assert.equal(subscriber.listenerCount("message"), 0);
  assert.equal(created.body.reply_status, undefined);
  assert.equal(created.body.reply, undefined);
  assert.equal(created.body.role, "user");
  assert.equal(created.body.message, "Hello");
  assert.equal((await request("DELETE", "/chats/chat")).status, 204);
  assert.equal((await post(payload)).status, 404);
  assert.deepEqual(sql.prepare("SELECT role FROM messages").all().map(row => row.role), ["user"]);
});

test("an unfinished reply times out and releases Redis after 60 seconds", async t => {
  const sql = setupDatabase(t);
  sql.exec("INSERT INTO chats(id,user_id) VALUES ('chat','alice')");
  const subscriber = new EventEmitter();
  subscriber.unsubscribe = t.mock.fn(async () => {});
  t.mock.method(redis, "subscribe", () => subscriber);
  t.mock.method(SQSClient.prototype, "send", async () => {});
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending = request("POST", "/messages", { chat_id: "chat", message: "Hello" });
  await new Promise(resolve => setImmediate(resolve));
  subscriber.emit("subscribe", 1);
  const response = await pending;
  t.mock.timers.tick(59999);
  assert.equal(response.ended(), false);
  t.mock.timers.tick(1);
  assert.equal(response.ended(), true);
  assert.deepEqual(response.records.at(-1), { reply_status: "stream_failed" });
  assert.equal(subscriber.unsubscribe.mock.callCount(), 1);
});

test("a synchronous Redis subscription failure preserves the message and skips SQS", async t => {
  const sql = setupDatabase(t);
  sql.exec("INSERT INTO chats(id,user_id) VALUES ('chat','alice')");
  t.mock.method(redis, "subscribe", () => { throw new Error("subscription failed"); });
  const send = t.mock.method(SQSClient.prototype, "send", async () => {});
  const result = await request("POST", "/messages", { chat_id: "chat", message: "Hello" });
  assert.equal(result.status, 201);
  assert.equal(result.body.reply_status, "stream_failed");
  assert.equal(result.body.id, sql.prepare("SELECT id FROM messages").get().id);
  assert.equal(send.mock.callCount(), 0);
});

for (const failure of ["queue_failed", "stream_failed", "timeout"]) {
  test(`saved message survives ${failure} and Redis is released`, async t => {
    const sql = setupDatabase(t);
    sql.exec("INSERT INTO chats(id,user_id) VALUES ('chat','alice')");
    const subscriber = new EventEmitter();
    subscriber.unsubscribe = t.mock.fn(async () => {});
    t.mock.method(redis, "subscribe", () => subscriber);
    const send = t.mock.method(SQSClient.prototype, "send", async () => { throw new Error("queue unavailable"); });
    const logs = captureErrors(t);
    if (failure === "timeout") t.mock.timers.enable({ apis: ["setTimeout"] });
    const pending = request("POST", "/messages", { chat_id: "chat", message: "Hello" });
    await new Promise(resolve => setImmediate(resolve));
    if (failure === "queue_failed") subscriber.emit("subscribe", 1);
    else if (failure === "timeout") t.mock.timers.tick(10000);
    else subscriber.emit("error", new Error("redis unavailable"));
    const result = await pending;
    assert.equal(result.status, 201);
    assert.equal(logs.length, 1);
    assert.equal(logs[0].operation, failure === "queue_failed" ? "SqsSend" : "RedisSubscribe");
    assert.equal(logs[0].status, 201);
    assert.doesNotMatch(JSON.stringify(logs), /Hello|unavailable/);
    assert.equal(result.body.reply_status, failure === "timeout" ? "stream_failed" : failure);
    assert.equal(result.body.id, sql.prepare("SELECT id FROM messages").get().id);
    assert.equal(send.mock.callCount(), failure === "queue_failed" ? 1 : 0);
    assert.equal(subscriber.unsubscribe.mock.callCount(), 1);
  });
}

test("message listings distinguish user and assistant roles", async t => {
  const sql = setupDatabase(t);
  sql.exec(`
    INSERT INTO chats(id,name,user_id) VALUES ('chat','Test','alice');
    INSERT INTO messages(id,message,chat_id) VALUES ('1','Hello','chat');
    INSERT INTO messages(id,message,chat_id,role) VALUES ('2','Hi','chat','assistant');
  `);
  assert.throws(() => sql.exec(
    "INSERT INTO messages(id,message,chat_id,role) VALUES ('3','Bad','chat','other')"
  ), /CHECK constraint failed/);
  const { body } = await request("GET", "/messages?chat_id=chat");
  assert.deepEqual(body.data.map(row => row.role), ["assistant", "user"]);
});

test("chat and message lists return owned rows newest first with stable ties", async t => {
  const sql = setupDatabase(t);
  const addChat = sql.prepare("INSERT INTO chats(id,name,user_id,date_created) VALUES (?, 'chat', 'alice', '2026-01-01 00:00:00')");
  const addMessage = sql.prepare("INSERT INTO messages(id,message,chat_id,date_created) VALUES (?, 'hello', '01', '2026-01-01 00:00:00')");
  for (let i = 1; i <= 63; i++) {
    const id = String(i).padStart(2, "0");
    addChat.run(id);
    addMessage.run(id);
  }
  sql.exec("INSERT INTO messages(id,message,chat_id) VALUES ('other','other','02')");
  // Make the first inserted row newest to distinguish date ordering from ID or rowid ordering.
  sql.exec(`
    UPDATE chats SET date_created = '2026-01-02 00:00:00' WHERE id = '01';
    UPDATE messages SET date_created = '2026-01-02 00:00:00' WHERE id = '01';
  `);
  const expected = ["01", ...Array.from({ length: 62 }, (_, i) => String(63 - i).padStart(2, "0"))];
  for (const path of ["/chats", "/messages?chat_id=01"]) {
    const separator = path.includes("?") ? "&" : "?";
    const ids = [];
    let cursor = null;
    do {
      const { body } = await request("GET", path + (cursor ? separator + "cursor=" + cursor : ""));
      assert.equal(body.data.length, Math.min(path === "/chats" ? 20 : 30, expected.length - ids.length));
      for (const row of body.data) {
        assert.equal("cursor_rowid" in row, false);
        ids.push(row.id);
      }
      cursor = body.next_cursor;
      if (cursor) assert.match(cursor, /^[A-Za-z0-9_-]+$/);
    } while (cursor);
    assert.deepEqual(ids, expected);
    assert.equal((await request("GET", path + separator + "cursor=bad")).status, 400);
    assert.deepEqual((await request("GET", path, undefined, "bob")).body, { data: [], next_cursor: null });
  }
  await request("DELETE", "/chats/01");
  assert.deepEqual((await request("GET", "/messages?chat_id=01")).body, { data: [], next_cursor: null });
});

test("chat routes enforce ownership and soft deletion against the SQLite schema", async t => {
  const sql = setupDatabase(t);
  const created = await request("POST", "/chats", { name: "  Cat's chat  ", user_id: "bob" });
  assert.equal(created.status, 201);
  const chat = created.body;
  assert.equal(chat.name, "Cat's chat");
  assert.equal(chat.user_id, "alice");
  assert.match(chat.id, /^[a-f0-9-]{36}$/);
  const path = "/chats/" + chat.id;
  assert.deepEqual(await request("GET", path), { status: 200, body: chat });
  assert.deepEqual((await request("GET", "/chats")).body, { data: [chat], next_cursor: null });
  assert.deepEqual((await request("GET", "/chats", undefined, "bob")).body, { data: [], next_cursor: null });
  for (const method of ["GET", "DELETE"]) {
    assert.equal((await request(method, path, undefined, "bob")).status, 404);
  }
  sql.prepare("INSERT INTO messages(id, message, chat_id) VALUES ('1','hello',?)").run(chat.id);
  const originalMessages = sql.prepare("SELECT * FROM messages").all();
  assert.equal((await request("DELETE", path)).status, 204);
  assert.deepEqual(sql.prepare("SELECT * FROM messages").all(), originalMessages);
  assert.equal((await request("DELETE", path)).status, 404);
  assert.equal((await request("GET", path)).status, 404);
  assert.deepEqual((await request("GET", "/chats")).body, { data: [], next_cursor: null });
  assert.ok(sql.prepare("SELECT date_deleted FROM chats").get().date_deleted);
  assert.deepEqual(sql.prepare("SELECT * FROM vw_messages").all(), []);
});

test("rename only updates active chats owned by the caller", async t => {
  setupDatabase(t);
  const { body: chat } = await request("POST", "/chats");
  const path = "/chats/" + chat.id;
  for (const name of [null, 123, "  "]) {
    assert.equal((await request("PUT", path, { name })).status, 400);
  }
  assert.equal((await request("PUT", path, { name: "Changed" }, "bob")).status, 404);
  assert.deepEqual((await request("GET", path)).body, chat);
  const renamed = await request("PUT", path, { name: "  Cat's notes  " });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.name, "Cat's notes");
  assert.ok(renamed.body.date_updated);
  assert.deepEqual((await request("GET", path)).body, renamed.body);
  await request("DELETE", path);
  assert.equal((await request("PUT", path, { name: "Changed" })).status, 404);
});

test("creation accepts omitted and null names, rejecting invalid names", async t => {
  setupDatabase(t);
  for (const body of [undefined, {}, { name: null }]) {
    const created = await request("POST", "/chats", body);
    assert.equal(created.status, 201);
    assert.equal(created.body.name, null);
    assert.equal((await request("GET", "/chats/" + created.body.id)).body.name, null);
  }
  for (const name of ["  ", 123]) {
    assert.equal((await request("POST", "/chats", { name })).status, 400);
  }
});

test("D1 failures return 502 without leaking details", async t => {
  const query = t.mock.method(cloudflare.d1.database, "query", async () => {
    throw new Error("private");
  });
  assert.equal((await request("GET", "/chats")).status, 502);
  query.mock.mockImplementation(async () => ({ result: [{ success: false }] }));
  assert.equal((await request("GET", "/chats")).status, 502);
});

for (const [method, path, status] of [
  ["PATCH", "/chats/1", 404],
  ["GET", "/messages", 400],
  ["GET", "/messages/1", 404],
  ["POST", "/messages", 400],
  ["PUT", "/messages/1", 404],
]) {
  test(`${method} ${path} returns ${status}`, async () => {
    assert.equal((await request(method, path)).status, status);
  });
}

test("request IDs correlate safe D1 and unexpected error logs without logging normal responses", async t => {
  const logs = captureErrors(t);
  const ids = [];
  const setHeader = ServerResponse.prototype.setHeader;
  t.mock.method(ServerResponse.prototype, "setHeader", function (name, value) {
    if (name.toLowerCase() === "x-request-id") ids.push(value);
    return setHeader.call(this, name, value);
  });
  setupDatabase(t);
  await request("GET", "/chats");
  await request("GET", "/chats/missing");
  assert.equal(logs.length, 0);
  cloudflare.d1.database.query.mock.mockImplementation(async () => {
    throw Object.assign(new Error("private"), { status: 429, name: "SecretError" });
  });
  await request("GET", "/chats/private-id?token=private");
  const response = await request("GET", "/fault");
  assert.equal(response.status, 500);
  assert.equal(String(response.body), "Internal Server Error");
  assert.equal(new Set(ids).size, 4);
  assert.deepEqual(logs.map(log => log.requestId), ids.slice(2));
  assert.equal(logs[0].route, "/api/v1/chats/:id");
  assert.equal(logs[0].operation, "D1Query");
  assert.equal(logs[0].status, 502);
  assert.equal(logs[0].upstreamStatus, 429);
  assert.equal(logs[1].errorType, "TypeError");
  assert.equal(logs[1].operation, "Express");
  assert.doesNotMatch(JSON.stringify(logs), /private|alice|SecretError/);
});

test("chat cursors survive a deleted boundary and search stays scoped to the owner", async t => {
  const sql = setupDatabase(t);
  const insert = sql.prepare("INSERT INTO chats(id, name, user_id, date_created) VALUES (?, ?, ?, '2026-01-01 00:00:00')");
  for (let i = 10; i <= 31; ++i) insert.run(String(i), "Cats", "alice");
  insert.run("32", "Cats", "bob");
  insert.run("33", "Dogs", "alice");
  const first = (await request("GET", "/chats?q=cAt")).body;
  assert.equal(first.data.length, 20);
  assert.equal(first.data.at(-1).id, "12");
  await request("DELETE", "/chats/12");
  insert.run("34", "Cats", "alice");
  const path = "/chats?q=cAt&cursor=" + first.next_cursor;
  const second = (await request("GET", path)).body;
  assert.deepEqual(second.data.map(row => row.id), ["11", "10"]);
  assert.equal(second.next_cursor, null);
  assert.deepEqual((await request("GET", path, undefined, "bob")).body.data, []);
  assert.equal((await request("GET", "/messages?chat_id=10&cursor=" + first.next_cursor)).status, 400);
});

test("first-page hits skip D1, preserve cursors and respect ownership and deletion", async t => {
  const sql = setupDatabase(t);
  sql.exec("INSERT INTO chats(id,user_id) VALUES ('chat','alice')");
  const insert = sql.prepare("INSERT INTO messages(id,chat_id,message) VALUES (?,'chat','meow')");
  for (let i = 0; i < 31; i++) insert.run(String(i));
  const path = "/messages?chat_id=chat";
  const first = (await request("GET", path)).body;
  const rows = entries.get("messages:v2:alice:chat");
  assert.equal(rows.length, 30);
  assert.equal(rows.at(-1).previous_id, "0");
  assert.equal(cacheRedis.multi.mock.calls.at(-1).result.ttl, 604800);
  assert.equal("cursor_rowid" in first.data[0], false);
  assert.deepEqual((await request("GET", path)).body, first);
  assert.equal(cloudflare.d1.database.query.mock.callCount(), 1);
  assert.equal((await request("GET", path + "&cursor=" + first.next_cursor)).body.data.length, 1);
  assert.equal(cacheRedis.lrange.mock.callCount(), 2);
  assert.equal(cacheRedis.multi.mock.callCount(), 2);
  assert.deepEqual((await request("GET", path, undefined, "bob")).body.data, []);
  await request("DELETE", "/chats/chat");
  assert.deepEqual((await request("GET", path)).body.data, []);
});

test("a full list with no prior row has no cursor, and broken chains fall back to D1", async t => {
  setupDatabase(t);
  const rows = Array.from({ length: 30 }, (_, i) => ({
    id: String(i), previous_id: i === 29 ? null : String(i + 1),
    user_id: "alice", chat_id: "chat", cursor_rowid: String(30 - i),
  }));
  entries.set("messages:v2:alice:chat", rows);
  const first = (await request("GET", "/messages?chat_id=chat")).body;
  assert.equal(first.data.length, 30);
  assert.equal(first.next_cursor, null);
  entries.set("messages:v2:alice:chat", rows.slice(0, 2));
  assert.deepEqual((await request("GET", "/messages?chat_id=chat")).body.data, []);
  entries.set("messages:v2:alice:chat", rows);
  rows[0].previous_id = "missing";
  assert.deepEqual((await request("GET", "/messages?chat_id=chat")).body.data, []);
});

test("first-page reads fall back to D1 when Redis is unavailable", async t => {
  cacheRedis.lrange.mock.mockImplementation(async () => { throw new Error("offline"); });
  const sql = setupDatabase(t);
  sql.exec("INSERT INTO chats(id,user_id) VALUES ('chat','alice')");
  const insert = sql.prepare("INSERT INTO messages(id,chat_id,message) VALUES (?,'chat','meow')");
  const path = "/messages?chat_id=chat";
  insert.run("first");
  assert.equal((await request("GET", path)).body.data[0].id, "first");
  insert.run("second");
  assert.equal((await request("GET", path)).body.data[0].id, "second");
  assert.equal(cloudflare.d1.database.query.mock.callCount(), 2);
  assert.deepEqual((await request("GET", path + "&user_id=alice", undefined, "bob")).body.data, []);
});

test("a canceled fill cannot overwrite a worker update or resurrect a deleted chat", async () => {
  const key = "messages:v2:alice:chat";
  const reader = new MessageCache("alice", "chat");
  const other = new MessageCache("alice", "chat");
  await reader.read();
  await other.read();
  await other.fill([{ id: "competing" }]);
  assert.equal(entries.has(key), false);
  entries.delete("fill:" + key);
  entries.set(key, [{ id: "newer" }]);
  await reader.fill([{ id: "stale" }]);
  assert.deepEqual(entries.get(key), [{ id: "newer" }]);
  const pending = new MessageCache("alice", "chat");
  await pending.read();
  await other.invalidate();
  await pending.fill([{ id: "deleted" }]);
  assert.equal(entries.has(key), false);
});

test("prefetch repairs an incomplete list using one D1 page and survives reservation failure", async t => {
  const sql = setupDatabase(t);
  sql.exec("INSERT INTO chats(id,user_id) VALUES ('chat','alice'); INSERT INTO messages(id,chat_id,message) VALUES ('1','chat','a'),('2','chat','b')");
  const key = "messages:v2:alice:chat";
  const path = "/messages?chat_id=chat";
  entries.set(key, [{ id: "2", previous_id: "1", chat_id: "chat", user_id: "alice", cursor_rowid: "2" }]);
  const first = (await request("GET", path)).body;
  assert.deepEqual(entries.get(key).map(row => row.id), ["2", "1"]);
  assert.deepEqual((await request("GET", path)).body, first);
  assert.equal(cloudflare.d1.database.query.mock.callCount(), 1);
  entries.clear();
  cacheRedis.multi.mock.mockImplementationOnce(() => { throw new Error("offline"); });
  assert.deepEqual((await request("GET", path)).body, first);
});

test("a rejected cache fill still returns the successful D1 page", async t => {
  const sql = setupDatabase(t);
  sql.exec("INSERT INTO chats(id,user_id) VALUES ('chat','alice'); INSERT INTO messages(id,chat_id,message) VALUES ('1','chat','saved')");
  const fill = t.mock.method(MessageCache.prototype, "fill", async () => {
    throw new Error("Redis unavailable");
  });
  const response = await request("GET", "/messages?chat_id=chat");
  assert.equal(fill.mock.callCount(), 1);
  assert.equal(response.status, 200);
  assert.equal(response.body.data[0].message, "saved");
  assert.equal(cloudflare.d1.database.query.mock.callCount(), 1);
});
