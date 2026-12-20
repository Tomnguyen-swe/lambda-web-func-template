import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { legal } from '../src/middleware/legal.ts';

test('policy documents and logo are public while chat routes require login', async t => {
  const app = express();
  app.use(legal);
  app.use((_req, res) => res.sendStatus(401));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const get = path => fetch('http://127.0.0.1:' + server.address().port + path);
  for (const path of ['/privacy', '/terms']) {
    const response = await get(path);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /href="\/privacy"/);
    assert.match(html, /href="\/terms"/);
    assert.ok(html.includes('mailto:keith.chen.dev@gmail.com'));
    if (path === '/privacy') assert.match(html, /remain stored indefinitely/);
  }
  assert.equal((await get('/tabby.svg')).status, 200);
  for (const path of ['/', '/index.html', '/api/v1/chats', '/privacy/private']) {
    assert.equal((await get(path)).status, 401);
  }
});
