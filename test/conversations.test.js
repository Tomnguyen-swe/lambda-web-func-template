import assert from "node:assert/strict";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import test from "node:test";
import express from "express";
import { chats } from "../src/middleware/chats.ts";
import { messages } from "../src/middleware/messages.ts";

const app = express();
app.use("/api/v1/chats", chats);
app.use("/api/v1/messages", messages);
app.use((_req, res) => res.sendStatus(404));

for (const [method, path, status] of [
  ["GET", "/chats", 501],
  ["GET", "/chats/1", 501],
  ["POST", "/chats", 501],
  ["PUT", "/chats/1", 404],
  ["GET", "/messages", 501],
  ["GET", "/messages/1", 501],
  ["POST", "/messages", 501],
  ["PUT", "/messages/1", 501],
]) {
  test(`${method} ${path} returns ${status}`, async () => {
    const req = new IncomingMessage(new Socket());
    req.method = method;
    req.url = "/api/v1" + path;
    const res = new ServerResponse(req);
    await new Promise(resolve => {
      res.end = resolve;
      app(req, res);
      req.push(null);
    });
    assert.equal(res.statusCode, status);
  });
}
