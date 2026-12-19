import assert from 'node:assert/strict';
import test from 'node:test';
import { https, attempt, HttpError } from '../src/frontend/src/lib/https.js';
import { AccountModel } from '../src/frontend/src/account/model.js';
import { AccountController } from '../src/frontend/src/account/controller.js';
import { ChatModel } from '../src/frontend/src/chats/model.js';
import { ChatController } from '../src/frontend/src/chats/controller.js';

test('frontend tuples handle HTTP, JSON, network and synchronous failures', async t => {
  const offline = new Error('offline');
  t.mock.method(globalThis, 'fetch', async url => {
    if (url === '/offline') throw offline;
    if (url === '/invalid') return new Response('invalid');
    return new Response('unauthorized', { status: 401 });
  });
  const [data, error] = await https('/private');
  assert.equal(data, null);
  assert.ok(error instanceof HttpError);
  assert.equal(error.status, 401);
  assert.ok((await https('/invalid'))[1] instanceof SyntaxError);
  assert.deepEqual(await https('/offline'), [null, offline]);
  assert.deepEqual(await attempt(() => { throw offline; }), [null, offline]);
});

function createView() {
  return {
    query: '',
    bind(events) { this.events = events; },
    searchText() { return this.query; },
    setPrompt(text) { this.prompt = text; },
    renderHistory(chats, selected, select, remove) {
      Object.assign(this, { chats, selected, select, remove });
    },
    renderChat(chat) { this.chat = chat; this.query = ''; },
    bindThemeToggle() { this.themeBound = true; },
    showProfile(name) { this.name = name; },
  };
}

test('account controller loads the profile', async t => {
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ name: 'Viet' }));
  const view = createView();
  await new AccountController(new AccountModel(), view).start();
  assert.equal(request.mock.calls[0].arguments[0], '/api/v1/auth/me');
  assert.equal(view.name, 'Viet');
});

test('chat controller coordinates chat history, search and deletion', () => {
  const view = createView();
  new ChatController(new ChatModel(), view).start();
  view.events.chooseExample('write');
  view.events.submit(view.prompt);
  const first = view.chat;
  assert.match(first.messages[1].text, /Four paws/);
  view.events.select(null);
  view.events.submit('Second');
  const second = view.chat;
  assert.deepEqual(view.chats, [second, first]);
  view.query = 'PAWS';
  view.events.search();
  assert.deepEqual(view.chats, [first]);
  view.select(first);
  view.events.submit('Follow-up');
  assert.equal(first.messages.length, 4);
  assert.deepEqual(view.chats, [first, second]);
  view.remove(second);
  assert.equal(view.selected, first);
  view.remove(first);
  assert.equal(view.chat, null);
  assert.deepEqual(view.chats, []);
});

test('profile failures leave the default name and composer usable', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 502 }));
  const view = createView();
  await new AccountController(new AccountModel(), view).start();
  assert.equal(view.name, undefined);
  assert.equal(view.themeBound, true);
  new ChatController(new ChatModel(), view).start();
  view.events.submit('hello');
  assert.equal(view.chat.title, 'hello');
});
