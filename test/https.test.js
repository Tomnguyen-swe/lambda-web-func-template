import assert from "node:assert/strict";
import test from "node:test";
import { attempt, https, HttpError } from "../src/lib/https.ts";

test("attempt preserves values and normalizes errors", async () => {
  assert.deepEqual(await attempt(async () => false), [false, null]);
  const error = new Error("failed");
  assert.deepEqual(await attempt(() => { throw error; }), [null, error]);
  const [value, failure] = await attempt(() => Promise.reject(null));
  assert.equal(value, null);
  assert.ok(failure instanceof Error);
});

test("https forwards fetch options and returns parsed JSON", async t => {
  const request = t.mock.method(globalThis, "fetch", async () => Response.json({ ok: true }));
  const init = { method: "POST", body: "data" };
  assert.deepEqual(await https("https://example.test", init), [{ ok: true }, null]);
  assert.deepEqual(request.mock.calls[0].arguments, ["https://example.test", init]);
});

test("HTTP failure preserves status without decoding the body", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response("private", { status: 403 }));
  const [data, error] = await https("https://example.test");
  assert.equal(data, null);
  assert.ok(error instanceof HttpError);
  assert.equal(error.status, 403);
});

test("network and decode failures return errors", async t => {
  const failure = new TypeError("offline");
  t.mock.method(globalThis, "fetch", async () => { throw failure; });
  assert.deepEqual(await https("https://example.test"), [null, failure]);
  t.mock.restoreAll();
  const [data, error] = await https("data:text/plain,hello");
  assert.equal(data, null);
  assert.ok(error instanceof SyntaxError);
  assert.deepEqual(await https("data:text/plain,hello", {}, r => r.text()), ["hello", null]);
});
