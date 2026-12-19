import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import express from "express";

Object.assign(process.env, {
  CLOUDFLARE_API_TOKEN: "test",
  CLOUDFLARE_ID: "account",
  CLOUDFLARE_D1_DB_ID: "database",
});
const { cloudflare } = await import("../src/lib/cloudflare.ts");
const { chats } = await import("../src/middleware/chats.ts");

const { messages } = await import("../src/middleware/messages.ts");

const app = express();
app.use((req, res, next) => {
  res.locals.userId = req.testUser;
  next();
});
app.use("/api/v1/chats", chats);
app.use("/api/v1/messages", messages);
app.use((_req, res) => res.sendStatus(404));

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
  const data = await new Promise(resolve => {
    res.end = resolve;
    app(req, res);
  });
  return {
    ...(res.hasHeader("X-Next-Cursor") && { cursor: res.getHeader("X-Next-Cursor") }),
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

test("message creation ignores spoofed roles and only writes to owned active chats", async t => {
  const sql = setupDatabase(t);
  sql.exec("INSERT INTO chats(id,name,user_id) VALUES ('chat','Test','alice')");
  const payload = { chat_id: "chat", message: "Hello", role: "assistant", user_id: "alice" };
  const post = (body, user) => request("POST", "/messages", body, user);
  assert.equal((await post(payload, "bob")).status, 404);
  assert.equal((await post({ ...payload, chat_id: "missing" })).status, 404);
  assert.equal((await post({ ...payload, message: "  " })).status, 400);
  const created = await post(payload);
  assert.equal(created.status, 201);
  assert.equal(created.body.role, "user");
  assert.equal(created.body.message, "Hello");
  assert.equal((await request("DELETE", "/chats/chat")).status, 204);
  assert.equal((await post(payload)).status, 404);
  assert.deepEqual(sql.prepare("SELECT role FROM messages").all().map(row => row.role), ["user"]);
});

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
  assert.deepEqual(body.map(row => row.role), ["assistant", "user"]);
});

test("chat and message pages use stable cursors and enforce ownership", async t => {
  const sql = setupDatabase(t);
  const addChat = sql.prepare("INSERT INTO chats(id,name,user_id,date_created) VALUES (?, 'chat', 'alice', '2026-01-01 00:00:00')");
  const addMessage = sql.prepare("INSERT INTO messages(id,message,chat_id,date_created) VALUES (?, 'hello', '01', '2026-01-01 00:00:00')");
  for (let i = 1; i <= 27; i++) {
    const id = String(i).padStart(2, "0");
    addChat.run(id);
    addMessage.run(id);
  }
  sql.exec("INSERT INTO messages(id,message,chat_id) VALUES ('other','other','02')");
  for (const path of ["/chats?", "/messages?chat_id=01&"]) {
    const first = await request("GET", path);
    assert.equal(first.body.length, 25);
    assert.equal(first.body[0].id, "27");
    assert.ok(first.cursor);
    const next = path + "cursor=" + first.cursor;
    const last = await request("GET", next);
    assert.deepEqual(last.body.map(row => row.id), ["02", "01"]);
    assert.equal(last.cursor, undefined);
    assert.deepEqual((await request("GET", next, undefined, "bob")).body, []);
    assert.equal((await request("GET", path + "limit=3")).body.length, 3);
    for (const invalid of ["limit=0", "limit=101", "limit=1.5", "cursor=bad"]) {
      assert.equal((await request("GET", path + invalid)).status, 400);
    }
  }
  await request("DELETE", "/chats/01");
  assert.deepEqual((await request("GET", "/messages?chat_id=01")).body, []);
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
  assert.deepEqual((await request("GET", "/chats")).body, [chat]);
  assert.deepEqual((await request("GET", "/chats", undefined, "bob")).body, []);
  for (const method of ["GET", "DELETE"]) {
    assert.equal((await request(method, path, undefined, "bob")).status, 404);
  }
  sql.prepare("INSERT INTO messages(id, message, chat_id) VALUES ('1','hello',?)").run(chat.id);
  assert.equal((await request("DELETE", path)).status, 204);
  assert.equal((await request("DELETE", path)).status, 404);
  assert.equal((await request("GET", path)).status, 404);
  assert.deepEqual((await request("GET", "/chats")).body, []);
  assert.ok(sql.prepare("SELECT date_deleted FROM chats").get().date_deleted);
  assert.deepEqual(sql.prepare("SELECT * FROM vw_messages").all(), []);
});

test("PUT renames only active chats owned by the caller", async t => {
  setupDatabase(t);
  const { body: chat } = await request("POST", "/chats");
  const path = "/chats/" + chat.id;
  const payload = { name: "  Cat's notes  ", user_id: "bob" };
  for (const name of [undefined, 123, "  "]) {
    assert.equal((await request("PUT", path, { name })).status, 400);
  }
  assert.equal((await request("PUT", "/chats/missing", payload)).status, 404);
  assert.equal((await request("PUT", path, payload, "bob")).status, 404);
  const renamed = await request("PUT", path, payload);
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.name, "Cat's notes");
  assert.equal(renamed.body.user_id, "alice");
  assert.ok(renamed.body.date_updated);
  assert.deepEqual((await request("GET", path)).body, renamed.body);
  assert.equal((await request("PUT", path, { name: null })).body.name, null);
  await request("DELETE", path);
  assert.equal((await request("PUT", path, payload)).status, 404);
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
  ["GET", "/messages/1", 501],
  ["POST", "/messages", 400],
  ["PUT", "/messages/1", 501],
]) {
  test(`${method} ${path} returns ${status}`, async () => {
    assert.equal((await request(method, path)).status, status);
  });
}
