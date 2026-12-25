import { configureSecurityHeaders } from '../src/lib/security-headers.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { publicAssets } from '../src/middleware/public-assets.ts';
import { sendError } from '../src/lib/request-log.ts';
import { legal } from '../src/middleware/legal.ts';

test('policy documents and app icons are public while chat routes require login', async t => {
  process.env.APP_ORIGIN = 'http://localhost:3000';
  const app = express();
  configureSecurityHeaders(app);
  app.use(legal);
  app.use('/public', publicAssets);
  app.use((_req, res) => res.sendStatus(401));
  app.use((error, _req, res, _next) => sendError(res, error));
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
  for (const path of ['/public/tabby.svg', '/public/site.webmanifest', '/public/icon-180.png', '/public/icon-192.png', '/public/icon-512.png']) {
    const response = await get(path);
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.get('cache-control'), path === '/public/site.webmanifest'
      ? 'public, max-age=86400, s-maxage=86400'
      : 'public, max-age=604800, s-maxage=2592000');
    assert.equal(response.headers.has('set-cookie'), false);
  }
  for (const path of ['/public/', '/public/index.html', '/public/missing.png']) {
    assert.equal((await get(path)).status, 404);
  }
  const manifest = await (await get('/public/site.webmanifest')).json();
  for (const icon of manifest.icons) {
    assert.ok(icon.src.startsWith('/public/'));
    assert.equal((await get(icon.src)).status, 200);
  }
  for (const path of ['/', '/index.html', '/app.js', '/app.css', '/avatar.svg', '/api/v1/chats', '/privacy/private']) {
    const response = await get(path);
    assert.equal(response.status, 401);
    assert.doesNotMatch(response.headers.get('cache-control') ?? '', /public|s-maxage/);
  }
});
