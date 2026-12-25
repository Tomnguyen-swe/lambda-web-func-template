import test from 'node:test';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import express from 'express';
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import { configureSecurityHeaders } from '../src/lib/security-headers.ts';

const origin = 'https://example.com';
const issuer = 'https://cognito-idp.us-west-2.amazonaws.com/us-west-2_Example';
Object.assign(process.env, {
  APP_ORIGIN: origin, COGNITO_ISSUER: issuer, COGNITO_CLIENT_ID: 'client',
  COGNITO_DOMAIN: 'https://auth.example.com', COGNITO_GOOGLE_ENABLED: 'true',
});
const { auth } = await import('../src/middleware/auth.ts');
const app = express();
configureSecurityHeaders(app);
app.use(auth);
const browser = globalThis.fetch;
const email = 'cat@example.org';
const password = 'SecretExample123!';
const code = '012345';
const chat = crypto.randomUUID();
let server;
test.before(async () => {
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
});
test.after(() => server.close());

function page(path, fields, headers = {}) {
  return browser('http://127.0.0.1:' + server.address().port + path, {
    method: fields ? 'POST' : 'GET',
    body: fields ? new URLSearchParams(fields) : undefined,
    redirect: 'manual', headers: { origin, ...headers },
  });
}

function mockPool(t, respond) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, new URL(issuer).origin + '/');
    const action = options.headers['X-Amz-Target'].split('.')[1];
    const body = JSON.parse(options.body);
    if (action !== 'GetUser') assert.equal(body.ClientId, 'client');
    calls.push([action, body]);
    return respond(action, body);
  });
  return calls;
}

test('signed-out deep links use the custom login and preserve the destination through Google PKCE', async () => {
  const first = await page('/c/' + chat);
  assert.equal(first.headers.get('location'), '/login?chat=' + chat);
  const form = await page(first.headers.get('location'));
  assert.equal(form.headers.get('cache-control'), 'private, no-store');
  assert.equal(form.headers.get('referrer-policy'), 'same-origin');
  const html = await form.text();
  assert.ok(html.includes('action="/login?chat=' + chat + '"'));
  assert.ok(html.includes('provider=Google&amp;chat=' + chat));
  const google = await page('/api/v1/auth/login?provider=Google&chat=' + chat);
  const location = new URL(google.headers.get('location'));
  assert.equal(location.origin, 'https://auth.example.com');
  assert.equal(location.searchParams.get('identity_provider'), 'Google');
  assert.equal(location.searchParams.get('code_challenge_method'), 'S256');
  assert.ok(google.headers.get('set-cookie').includes(chat));
  assert.equal((await page('/')).headers.get('location'), '/login');
  assert.equal((await page('/api/v1/chats')).status, 401);
});

test('sign-up, resend and confirmation use Cognito and never echo credentials', async t => {
  const calls = mockPool(t, () => Response.json({}));
  const signup = await page('/register', { email, password });
  const form = await signup.text();
  assert.ok(form.includes('action="/verify-email"'));
  assert.ok(!form.includes(password));
  await page('/verify-email', { email, action: 'resend' });
  const success = await (await page('/verify-email', { email, code })).text();
  assert.match(success, /Email verified/);
  assert.ok(!success.includes(code));
  assert.deepEqual(calls.map(([name]) => name), ['SignUp', 'ResendConfirmationCode', 'ConfirmSignUp']);
  assert.equal(calls[2][1].ConfirmationCode, code);
});

test('recovery gives unknown accounts the same page and handles expired codes', async t => {
  let error;
  const calls = mockPool(t, () => error ? Response.json({ __type: error }, { status: 400 }) : new Response(''));
  const reset = await (await page('/forgot-password', { email })).text();
  assert.ok(reset.includes('action="/reset-password"'));
  error = 'UserNotFoundException';
  assert.equal(await (await page('/forgot-password', { email })).text(), reset);
  error = 'ExpiredCodeException';
  const expired = await page('/reset-password', { email, code, password });
  assert.equal(expired.status, 400);
  assert.match(await expired.text(), /request a new one/);
  error = undefined;
  await page('/reset-password', { email, action: 'resend' });
  const updated = await (await page('/reset-password', { email, code, password })).text();
  assert.match(updated, /Password updated/);
  assert.ok(!updated.includes(password));
  assert.deepEqual(calls.at(-1), ['ConfirmForgotPassword', { ClientId: 'client', Username: email, ConfirmationCode: code, Password: password }]);
});

test('password login verifies the access token, sets a secure cookie and uses GetUser for the same subject', async t => {
  const calls = mockPool(t, action => Response.json(action === 'GetUser' ? {
    UserAttributes: [{ Name: 'sub', Value: 'cat' }, { Name: 'email', Value: email }],
  } : { AuthenticationResult: { AccessToken: 'verified-token' } }));
  const verify = t.mock.method(CognitoJwtVerifier.prototype, 'verify', async token => {
    assert.equal(token, 'verified-token');
    return { iss: issuer, sub: 'cat', scope: 'aws.cognito.signin.user.admin', exp: Math.floor(Date.now()/1000) + 600 };
  });
  const res = await page('/login?chat=' + chat, { email, password });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/c/' + chat);
  const cookie = res.headers.get('set-cookie');
  assert.match(cookie, /^__Host-session=verified-token;/);
  for (const option of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', 'Expires=']) assert.ok(cookie.includes(option));
  assert.equal(verify.mock.callCount(), 1);
  assert.equal(calls[0][1].AuthFlow, 'USER_PASSWORD_AUTH');
  const profile = await page('/api/v1/auth/me', null, { cookie: cookie.split(';')[0] });
  assert.deepEqual(await profile.json(), { name: 'cat' });
  assert.deepEqual(calls[1], ['GetUser', { AccessToken: 'verified-token' }]);
  const unsafe = await page('/login?chat=https://other.example', { email, password });
  assert.equal(unsafe.headers.get('location'), '/');
});

test('cross-origin posts, invalid inputs and Cognito failures cannot issue sessions', async t => {
  let result = { __type: 'NotAuthorizedException', message: 'sensitive detail' };
  const calls = mockPool(t, () => Response.json(result, { status: result.__type ? 400 : 200 }));
  assert.equal((await page('/login', { email, password }, { origin: 'https://attacker.example' })).status, 403);
  const invalid = await page('/register', { email: '"><script>alert(1)</script>', password });
  assert.doesNotMatch(await invalid.text(), /<script>alert/);
  assert.equal((await page('/register', { email, password: 'short' })).status, 400);
  assert.equal(calls.length, 0);
  const failed = await page('/login', { email, password });
  assert.equal(failed.status, 401);
  assert.equal(failed.headers.get('set-cookie'), null);
  assert.doesNotMatch(await failed.text(), /sensitive detail|SecretExample/);
  result = { __type: 'TooManyRequestsException' };
  assert.equal((await page('/login', { email, password })).status, 429);
  result = { ChallengeName: 'NEW_PASSWORD_REQUIRED' };
  assert.equal((await page('/login', { email, password })).headers.get('location'), '/api/v1/auth/login');
  result = { AuthenticationResult: { AccessToken: 'bad' } };
  const bad = await page('/login', { email, password });
  assert.equal(bad.status, 503);
  assert.equal(bad.headers.get('set-cookie'), null);
});
