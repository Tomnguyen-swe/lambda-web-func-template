import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { configureSecurityHeaders } from '../src/lib/security-headers.ts';
import assert from 'node:assert/strict';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import test from 'node:test';
import express from 'express';

Object.assign(process.env, {
  COGNITO_DOMAIN: 'https://auth.example.com',
  COGNITO_CLIENT_ID: 'client',
  COGNITO_ISSUER: 'https://cognito-idp.us-west-2.amazonaws.com/us-west-2_Example',
  APP_ORIGIN: 'https://example.com',
});
const { auth } = await import('../src/middleware/auth.ts');
const app = express();
configureSecurityHeaders(app);
app.use(auth);

function request(url, cookie) {
  const req = new IncomingMessage(new Socket());
  req.method = 'GET';
  req.url = url;
  if (cookie) req.headers.cookie = cookie;
  const res = new ServerResponse(req);
  return new Promise(resolve => {
    res.end = () => resolve(res);
    app(req, res);
  });
}

const callback = '/api/v1/auth/callback';
test('expired login starts a fresh sign-in only once, even when cookies are blocked', async () => {
  const first = await request(callback + '?state=original&code=expired');
  assert.equal(first.statusCode, 303);
  assert.equal(first.getHeader('location'), '/api/v1/auth/login?retry=1');
  const retry = await request(first.getHeader('location'));
  const url = new URL(retry.getHeader('location'));
  assert.equal(url.origin, 'https://auth.example.com');
  const state = url.searchParams.get('state');
  assert.ok(state && state !== 'original');
  assert.ok(String(retry.getHeader('set-cookie')).startsWith('__Host-login=' + state + '.'));
  assert.ok(url.searchParams.has('code_challenge'));
  const blocked = await request(callback + '?code=new&state=' + state);
  assert.equal(blocked.statusCode, 400);
});

test('provider errors and mismatched callbacks do not restart login or clear a newer attempt', async () => {
  for (const response of [
    await request(callback + '?error=access_denied&state=original'),
    await request(callback + '?state=old&code=expired', '__Host-login=new.verifier.'),
  ]) {
    assert.equal(response.statusCode, 400);
    assert.equal(response.getHeader('set-cookie'), undefined);
    assert.equal(response.getHeader('location'), undefined);
  }
});

test('profile returns the synced Google picture regardless of login method and ignores untrusted URLs', async t => {
  const { CognitoJwtVerifier } = await import('aws-jwt-verify');
  t.mock.method(CognitoJwtVerifier.prototype, 'verify', async () => ({
    iss: process.env.COGNITO_ISSUER, sub: 'linked', exp: Math.floor(Date.now() / 1000) + 600,
  }));
  const photo = 'https://lh3.googleusercontent.com/a/avatar=s96-c';
  let picture = photo;
  t.mock.method(globalThis, 'fetch', async () => Response.json({ sub: 'linked', name: 'Cat', picture }));
  const json = t.mock.method(app.response, 'json');
  for (picture of [photo, undefined, 'not a URL', 'http://lh3.googleusercontent.com/a', 'https://lh3.googleusercontent.com.example.org/a']) {
    const res = await request('/api/v1/auth/me', '__Host-session=test');
    assert.equal(res.statusCode, 200);
    const profile = json.mock.calls.at(-1).arguments[0];
    assert.equal(profile.name, 'Cat');
    assert.equal(profile.picture, picture === photo ? photo : undefined);
  }
});

test('HTTPS redirects and API errors share the browser security policy', async () => {
  const html = readFileSync(new URL('../src/frontend/index.html', import.meta.url), 'utf8');
  const script = html.match(/<script>(.*?)<\/script>/s)[1];
  const hash = createHash('sha256').update(script).digest('base64');
  for (const path of ['/', '/api/v1/chats']) {
    const res = await request(path);
    assert.equal(res.getHeader('x-powered-by'), undefined);
    assert.equal(res.getHeader('strict-transport-security'), 'max-age=31536000');
    const policy = res.getHeader('content-security-policy');
    assert.ok(policy.includes(`script-src 'self' 'sha256-${hash}'`));
    assert.match(policy, /frame-ancestors 'none'/);
    assert.match(policy, /object-src 'none'/);
    assert.ok(policy.includes("form-action 'self' https://auth.example.com"));
    assert.ok(policy.includes("img-src 'self' https://*.googleusercontent.com"));
  }
});
