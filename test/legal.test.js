import { configureSecurityHeaders } from '../src/lib/security-headers.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { legal } from '../src/middleware/legal.ts';

test('policy documents and app icons are public while chat routes require login', async t => {
  process.env.APP_ORIGIN = 'http://localhost:3000';
  const app = express();
  configureSecurityHeaders(app);
  app.use(legal);
  app.use(express.static('src/public', { index: false }));
  app.use((_req, res) => res.sendStatus(401));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const get = async path => {
    const response = await fetch('http://127.0.0.1:' + server.address().port + path);
    assert.equal(response.headers.has('x-powered-by'), false);
    assert.equal(response.headers.has('strict-transport-security'), false);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('x-frame-options'), 'DENY');
    assert.equal(response.headers.get('referrer-policy'), 'same-origin');
    assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin');
    assert.equal(response.headers.get('permissions-policy'), 'camera=(), microphone=(), geolocation=()');
    return response;
  };
  for (const path of ['/privacy', '/terms']) {
    const response = await get(path);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /href="\/privacy"/);
    assert.match(html, /href="\/terms"/);
    assert.ok(html.includes('mailto:keith.chen.dev@gmail.com'));
    if (path === '/privacy') assert.match(html, /remain stored indefinitely/);
  }
  for (const path of ['/tabby.svg', '/site.webmanifest', '/icon-180.png', '/icon-192.png', '/icon-512.png']) {
    assert.equal((await get(path)).status, 200, path);
  }
  for (const path of ['/', '/index.html', '/app.js', '/app.css', '/avatar.svg', '/api/v1/chats', '/privacy/private']) {
    assert.equal((await get(path)).status, 401);
  }
});
