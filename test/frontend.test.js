import { createChatPrefetcher } from '../src/frontend/src/chats/prefetch.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { https, attempt, HttpError } from '../src/frontend/src/lib/https.js';
import { AccountModel } from '../src/frontend/src/account/model.js';
import { AccountController } from '../src/frontend/src/account/controller.js';
import { MessageView } from '../src/frontend/src/messages/view.js';
import { MessageModel } from '../src/frontend/src/messages/model.js';
import { MessageController } from '../src/frontend/src/messages/controller.js';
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

function page(data, next_cursor = null) {
  return Response.json({ data, next_cursor });
}

function createView() {
  return {
    query: '',
    bindChatEvents(events) { this.events = events; },
    bindMessageEvents(events) { this.events = events; },
    getSearchText() { return this.query; },
    renderPrompt(text) { this.prompt = text; },
    renderChats(chats, selected, select, remove, rename) {
      Object.assign(this, { chats, selected, select, remove, rename });
    },
    renderChatTitle(chat) { this.title = chat?.name; },
    renderError(text) { this.failure = text; },
    resetSidebar() { this.query = ''; },
    renderMessages(chat, messages) { this.chat = chat; this.messages = messages; },
    bindThemeToggle() { this.themeBound = true; },
    renderProfile(name) { this.name = name; },
  };
}

test('account controller loads the profile', async t => {
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ name: 'Viet' }));
  const view = createView();
  await new AccountController(new AccountModel(), view).initializeAccount();
  assert.equal(request.mock.calls[0].arguments[0], '/api/v1/auth/me');
  assert.equal(view.name, 'Viet');
});

async function setup(t, respond) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const method = init.method ?? 'GET';
    const body = init.body && JSON.parse(init.body);
    calls.push([method, url, body]);
    if (method === 'GET' && url === '/api/v1/chats') return page([]);
    return respond(method, url, body);
  });
  const sidebar = createView();
  const thread = createView();
  const chats = new ChatController(new ChatModel(), sidebar);
  const model = new MessageModel();
  const messages = new MessageController(model, thread);
  const run = action => action();
  const routes = [];
  await chats.initializeChats({
    navigate: chat => routes.push(chat?.id ?? null),
    run,
    onRename: chat => thread.renderChatTitle(chat),
    onSelect: chat => messages.openMessages(chat),
    threads: model,
  });
  messages.initializeMessages({ run, getOrCreateChat: title => chats.getOrCreateChat(title) });
  return { sidebar, thread, messages, calls, routes, chats };
}

test('the composer rejects oversized drafts before creating a chat and accepts 5,000 code points', async t => {
  const { thread, calls } = await setup(t, (_, url, body) => Response.json({ id: '1', ...body }));
  const text = '🐈'.repeat(5000);
  await thread.events.submit(text + 'x');
  assert.match(thread.failure, /5,000/);
  assert.equal(calls.length, 1);
  await thread.events.submit(text);
  assert.equal(calls.at(-1)[1], '/api/v1/messages');
  assert.equal(calls.at(-1)[2].message, text);
});

test('first send creates a named chat, then uses its ID and retains the message UUID', async t => {
  const ids = [crypto.randomUUID(), crypto.randomUUID()];
  const chatId = crypto.randomUUID();
  const { sidebar, thread, messages, calls, routes } = await setup(t, (_, url, body) =>
    url === '/api/v1/chats' ? Response.json({ id: chatId, ...body }) :
      Response.json({ id: ids.shift(), role: 'user', ...body }));
  await sidebar.events.select(null);
  assert.equal(calls.length, 1);
  const [first, second] = ids;
  const text = 'A long message '.repeat(10).trim();
  await thread.events.submit(text);
  assert.equal(messages.messageId, first);
  assert.equal(routes.at(-1), chatId);
  await thread.events.submit('Follow-up');
  assert.equal(messages.messageId, second);
  assert.deepEqual(calls.slice(1), [
    ['POST', '/api/v1/chats', { name: text }],
    ['POST', '/api/v1/messages', { chat_id: chatId, message: text }],
    ['POST', '/api/v1/messages', { chat_id: chatId, message: 'Follow-up' }],
  ]);
  assert.deepEqual(thread.messages.map(row => row.message), [text, 'Follow-up']);
  assert.equal(sidebar.chats.length, 1);
});

test('failed sends preserve the draft and reuse the saved chat on retry', async t => {
  let fail = true;
  const { sidebar, thread, messages, calls, routes } = await setup(t, (_, url, body) => {
    if (url === '/api/v1/chats') return Response.json({ id: 'chat', ...body });
    return fail ? new Response(null, { status: 502 }) : Response.json({ id: 'saved', ...body });
  });
  thread.events.chooseExample('write');
  await thread.events.submit(thread.prompt);
  assert.ok(thread.failure);
  assert.equal(thread.messages, undefined);
  assert.equal(messages.messageId, null);
  fail = false;
  await thread.events.submit(thread.prompt);
  assert.equal(messages.messageId, 'saved');
  assert.equal(calls.filter(([m, u]) => m === 'POST' && u === '/api/v1/chats').length, 1);
  assert.equal(sidebar.selected.id, 'chat');
});

test('chat creation failure stops before posting a message', async t => {
  const { sidebar, thread, calls } = await setup(t, () => new Response(null, { status: 502 }));
  await thread.events.submit('hello');
  assert.ok(sidebar.failure);
  assert.equal(calls.length, 2);
  assert.equal(sidebar.selected, null);
});

test('saved chats load their history, support search and delete', async t => {
  const { sidebar, thread, calls } = await setup(t, (method, url, body) => {
    if (method === 'DELETE') return new Response(null, { status: 204 });
    if (url.includes('messages?')) return page([
      { role: 'assistant', message: 'Four paws' }, { role: 'user', message: 'Hello' },
    ]);
    return Response.json({ id: 'chat', name: 'Hello', ...body });
  });
  await thread.events.submit('Hello');
  const first = sidebar.selected;
  await sidebar.events.select(null);
  await sidebar.select(first);
  assert.deepEqual(thread.messages.map(m => m.message), ['Hello', 'Four paws']);
  sidebar.query = 'PAWS';
  sidebar.events.search();
  assert.deepEqual(sidebar.chats, [first]);
  await sidebar.remove(first);
  assert.equal(thread.chat, null);
  assert.deepEqual(sidebar.chats, []);
  assert.deepEqual(calls.slice(-3), [
    ['GET', '/api/v1/chats/chat', undefined],
    ['GET', '/api/v1/messages?chat_id=chat', undefined],
    ['DELETE', '/api/v1/chats/chat', undefined],
  ]);
});

test('profile failures leave the default name and theme toggle usable', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 502 }));
  const view = createView();
  await new AccountController(new AccountModel(), view).initializeAccount();
  assert.equal(view.name, undefined);
  assert.equal(view.themeBound, true);
});

test('history navigation restores saved conversations and clears unavailable ones', async t => {
  const { sidebar, thread, chats, routes } = await setup(t, (_, url, body) => {
    if (url.includes('messages?')) return page([{ role: 'user', message: 'saved' }]);
    return Response.json({ ...body, id: 'saved-chat', name: 'saved' });
  });
  await thread.events.submit('saved');
  await chats.restoreChat(null);
  assert.equal(thread.chat, null);
  await chats.restoreChat('saved-chat');
  assert.equal(sidebar.selected.id, 'saved-chat');
  assert.equal(thread.messages[0].message, 'saved');
  await chats.restoreChat('missing');
  assert.equal(routes.at(-1), null);
  assert.equal(sidebar.selected, null);
  assert.ok(sidebar.failure);
});

test('renders fragmented reply chunks before the POST ends and stops on navigation', async t => {
  let writer;
  const body = new ReadableStream({ start(controller) { writer = controller; } });
  const { thread, messages, sidebar } = await setup(t, (_, url) =>
    url === '/api/v1/chats' ? Response.json({ id: 'chat' }) :
      new Response(body, { headers: { 'Content-Type': 'application/x-ndjson' } }));
  const updates = [];
  thread.renderReplyStream = () => ({ update: text => updates.push(text), finish() {} });
  const encode = text => new TextEncoder().encode(text);
  writer.enqueue(encode('{"id":"saved","message":"Hi","role":"user"}\n{"chu'));
  await thread.events.submit('Hi');
  assert.equal(messages.messageId, 'saved');
  const signal = messages.model.stream.signal;
  writer.enqueue(encode('nk":"Hi"}\n{"chunk":" there"}\n'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(updates, ['Hi', 'Hi there']);
  assert.equal(thread.messages.length, 2);
  assert.equal(signal.aborted, false);
  await sidebar.events.select(null);
  assert.equal(signal.aborted, true);
  writer.close();
});

test('done ends a reply without displaying the completion event', async t => {
  const { thread, messages } = await setup(t, (_, url) =>
    url === '/api/v1/chats' ? Response.json({ id: 'chat' }) :
      new Response('{"id":"saved","message":"Hi","role":"user"}\n{"chunk":"Meow"}\n{"type":"done"}\n',
        { headers: { 'Content-Type': 'application/x-ndjson' } }));
  let finished = false;
  thread.renderReplyStream = () => ({ update() {}, finish() { finished = true; } });
  await thread.events.submit('Hi');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(thread.failure, undefined);
  assert.equal(finished, true);
  assert.equal(messages.model.stream, null);
  assert.deepEqual(thread.messages.map(row => row.message), ['Hi', 'Meow']);
});

test('live reply paints before done, preserves scroll position and finishes in one message', t => {
  const thread = { scrollTop: 0, clientHeight: 200, scrollHeight: 800 };
  const article = {
    isConnected: true,
    setAttribute(name, value) { this[name] = value; },
    removeAttribute(name) { delete this[name]; },
  };
  const output = { data: '', appendData(text) { this.data += text; } };
  let frame;
  const globals = {
    document: { getElementById: () => thread, createTextNode: () => output },
    requestAnimationFrame(callback) { frame = callback; return 1; },
    matchMedia: () => ({ matches: false }),
  };
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    });
    globalThis[key] = value;
  }
  const view = new MessageView();
  const render = t.mock.method(view, 'renderMessage', () => ({
    parentElement: article, append(node) { assert.equal(node, output); },
  }));
  const stream = view.renderReplyStream();
  const first = 'Meooooow, meow!';
  stream.update(first);
  const now = performance.now();
  frame(now + 32);
  assert.ok(output.data.length > 0 && output.data.length < first.length);
  assert.ok(first.startsWith(output.data));
  assert.equal(article['aria-busy'], 'true');
  thread.scrollTop = 100;
  const complete = first + '\n\n• Meow 🐈';
  stream.update(complete);
  stream.finish();
  frame(now + 500);
  assert.equal(output.data, complete);
  assert.equal(thread.scrollTop, 100);
  assert.equal(render.mock.callCount(), 1);
  assert.equal(article['aria-busy'], undefined);
});

test('meow translations preserve lists, punctuation and paragraph breaks', async () => {
  const { translateMeows } = await import('../src/frontend/src/lib/translate.js');
  assert.equal(translateMeows('Meow'), 'Hey!');
  const text = 'Meow meooooow...\n\n1. Meow?\n2. Meoow meow!\n• Meow.';
  const result = translateMeows(text);
  assert.match(result, /^.+\.\.\.\n\n1\. .+\?\n2\. .+!\n• .+\.$/);
  assert.doesNotMatch(result, /meo+w/i);
  assert.equal(translateMeows(text), result);
});

test('translation toggles only the selected reply and leaves chat history intact', t => {
  const element = () => ({
    children: [], setAttribute() {}, scrollIntoView() {},
    append(...nodes) { this.children.push(...nodes); },
  });
  const thread = element();
  const previous = globalThis.document;
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  globalThis.document = { getElementById: () => thread, createElement: element };
  const view = new MessageView();
  const reply = { role: 'assistant', message: 'Meow' };
  view.renderMessage({ role: 'user', message: 'Hi' });
  const first = view.renderMessage(reply);
  const second = view.renderMessage(reply);
  assert.equal(thread.children[0].children.length, 1);
  const translate = thread.children[1].children[1].children[1];
  translate.onclick();
  assert.equal(first.textContent, 'Hey!');
  assert.equal(translate.textContent, 'Show original');
  assert.equal(second.textContent, 'Meow');
  assert.equal(reply.message, 'Meow');
  translate.onclick();
  assert.equal(first.textContent, 'Meow');
  assert.equal(translate.textContent, 'Translate');
});

test('translations stay within four characters of each generated sentence length', async () => {
  const { translateMeows } = await import('../src/frontend/src/lib/translate.js');
  for (const end of ['', '.', '?', '!', '...']) {
    for (let words = 1; words <= (end ? 10 : 1); words++) {
      for (let vowels = 1; vowels <= 30; vowels++) {
        const text = Array(words).fill('me' + 'o'.repeat(vowels) + 'w').join(' ') + end;
        const translated = translateMeows(text);
        assert.ok(Math.abs(translated.length - text.length) <= 4, translated);
        assert.ok(translated.endsWith(end));
      }
    }
  }
});

test('repeated meows get distinct readings within a reply and stay stable on replay', async () => {
  const { translateMeows } = await import('../src/frontend/src/lib/translate.js');
  const list = Array(6).fill('Meow?').join('\n');
  const result = translateMeows(list);
  assert.equal(new Set(result.split('\n')).size, 6);
  assert.equal(translateMeows(list), result);
});

test('mixed meow lengths produce varied readings without losing the length bound', async () => {
  const { translateMeows } = await import('../src/frontend/src/lib/translate.js');
  const results = new Set();
  for (let i = 1; i <= 30; i++) {
    const sentence = 'Me' + 'o'.repeat(i) + 'w me' + 'o'.repeat(31 - i) + 'w!';
    const result = translateMeows(sentence);
    assert.ok(Math.abs(result.length - sentence.length) <= 4);
    assert.ok(result.endsWith('!'));
    results.add(result);
  }
  assert.ok(results.size >= 15);
});

function mockBrowser(t) {
  globalThis.window = new EventTarget();
  globalThis.document = new EventTarget();
  t.after(() => {
    delete globalThis.window;
    delete globalThis.document;
  });
}

test('idle prefetch runs without hover, skips the active chat and limits work to three histories', async t => {
  mockBrowser(t);
  const callbacks = new Set();
  window.requestIdleCallback = callback => { callbacks.add(callback); return callback; };
  window.cancelIdleCallback = callback => callbacks.delete(callback);
  function idle() {
    const [callback] = callbacks;
    callbacks.delete(callback);
    return callback();
  }
  const calls = [];
  const first = Promise.withResolvers();
  const { setChats } = createChatPrefetcher(id => {
    calls.push(id);
    return id === 'first' ? first.promise : Promise.resolve();
  }, () => {});
  setChats(['active', 'first', 'second', 'third', 'fourth'].map(id => ({ id })), { id: 'active' });
  assert.deepEqual(calls, []);
  const waiting = idle();
  assert.deepEqual(calls, ['first']);
  assert.equal(callbacks.size, 0);
  first.resolve();
  await waiting;
  await idle();
  await idle();
  assert.deepEqual(calls, ['first', 'second', 'third']);
  assert.equal(callbacks.size, 0);
});

test('WebView fallback waits for quiet after touch and pauses when hidden', async t => {
  mockBrowser(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = [];
  const { setChats } = createChatPrefetcher(id => {
    calls.push(id);
    return Promise.resolve();
  }, () => calls.push('stop'));
  setChats([{ id: 'a' }, { id: 'b' }]);
  t.mock.timers.tick(499);
  document.dispatchEvent(new Event('touchmove'));
  t.mock.timers.tick(499);
  assert.deepEqual(calls, []);
  t.mock.timers.tick(1);
  await Promise.resolve();
  assert.deepEqual(calls, ['a']);
  document.hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  setChats([{ id: 'new' }]);
  t.mock.timers.tick(1000);
  assert.deepEqual(calls, ['a', 'stop']);
  document.hidden = false;
  document.dispatchEvent(new Event('visibilitychange'));
  t.mock.timers.tick(500);
  await Promise.resolve();
  assert.deepEqual(calls, ['a', 'stop', 'new']);
});

test('opening a prefetched chat shares the request and deletion clears the cached messages', async t => {
  const deferred = Promise.withResolvers();
  const { thread, sidebar, calls, messages } = await setup(t, (method, url) => {
    if (method === 'DELETE') return new Response(null, { status: 204 });
    if (url.endsWith('/chats')) return Response.json({ id: 'chat' });
    if (method === 'POST') return Response.json({ message: 'Hi' });
    return deferred.promise;
  });
  await thread.events.submit('Hi');
  const chat = sidebar.selected;
  assert.equal(sidebar.events.prefetch(chat.id), false);
  await sidebar.events.select(null);
  assert.ok(sidebar.events.prefetch(chat.id));
  const open = sidebar.select(chat);
  sidebar.events.stopPrefetch();
  deferred.resolve(page([{ message: 'Meow' }, { message: 'Hi' }]));
  await open;
  assert.deepEqual(thread.messages.map(row => row.message), ['Hi', 'Meow']);
  await sidebar.select(null);
  await sidebar.select(chat);
  assert.equal(calls.filter(([method]) => method === 'GET').length, 2);
  assert.equal(messages.model.getCachedMessages({ id: 'chat' }).length, 2);
  await sidebar.remove(chat);
  assert.deepEqual(messages.model.getCachedMessages(chat), []);
});

test('cancelled and deleted prefetches cannot restore stale messages', async t => {
  const model = new MessageModel();
  const chat = { id: 'chat' };
  const delayed = Promise.withResolvers();
  const fetch = t.mock.method(globalThis, 'fetch', () => delayed.promise);
  const first = model.getMessages(chat, true);
  model.stopPrefetch();
  assert.ok(fetch.mock.calls[0].arguments[1].signal.aborted);
  const second = model.getMessages(chat, true);
  model.forgetMessages(chat);
  delayed.resolve(page([{ message: 'stale' }]));
  await Promise.all([first, second]);
  assert.deepEqual(model.getCachedMessages(chat), []);
});

test('the cache expires after five minutes and evicts old histories except the active chat', async t => {
  const model = new MessageModel();
  const chat = { id: 'active' };
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const fetch = t.mock.method(globalThis, 'fetch', async () => page([]));
  await model.getMessages(chat);
  model.selectChat(chat);
  for (let i = 0; i < 20; i++) await model.getMessages({ id: String(i) }, true);
  assert.equal(model.hasFreshMessages({ id: '0' }), false);
  assert.equal(model.hasFreshMessages(chat), true);
  await model.getMessages({ ...chat });
  assert.equal(fetch.mock.callCount(), 21);
  now += 299_999;
  await model.getMessages(chat);
  assert.equal(fetch.mock.callCount(), 21);
  now += 1;
  await model.getMessages(chat);
  assert.equal(fetch.mock.callCount(), 22);
});

test('scroll arrow appears above the latest messages and returns to the bottom', t => {
  let scroll;
  const thread = {
    scrollHeight: 900, clientHeight: 300, scrollTop: 600,
    addEventListener(name, listener) { if (name === 'scroll') scroll = listener; },
  };
  const arrow = { hidden: true };
  const nodes = { thread, 'scroll-latest': arrow };
  globalThis.document = { getElementById: id => nodes[id] ?? {}, querySelectorAll: () => [] };
  globalThis.ResizeObserver = class { observe() {} };
  t.after(() => {
    delete globalThis.document;
    delete globalThis.ResizeObserver;
  });
  new MessageView().bindMessageEvents({});
  thread.scrollTop = 200;
  scroll();
  assert.equal(arrow.hidden, false);
  thread.scrollHeight += 100;
  arrow.onclick();
  assert.equal(thread.scrollTop, thread.scrollHeight);
  assert.equal(arrow.hidden, true);
  thread.scrollTop = 660;
  scroll();
  assert.equal(arrow.hidden, true);
});

test('a deliberate hover prioritizes an older chat without dropping the recent three', async t => {
  mockBrowser(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = [];
  const { setChats, hover, cancelHover } = createChatPrefetcher(id => {
    calls.push(id);
    return Promise.resolve();
  }, () => {});
  setChats(['a', 'b', 'c', 'd', 'e'].map(id => ({ id })));
  hover('e');
  t.mock.timers.tick(149);
  cancelHover();
  hover('d');
  t.mock.timers.tick(150);
  for (let i = 0; i < 5; i++) {
    t.mock.timers.tick(500);
    await Promise.resolve();
  }
  assert.deepEqual(calls, ['d', 'a', 'b', 'c']);
});

test('account photo loads from the profile and falls back when missing or broken', async t => {
  const { AccountView } = await import('../src/frontend/src/account/view.js');
  const image = {};
  const avatar = { setAttribute() {}, querySelector: () => image };
  globalThis.document = { getElementById: id => id === 'avatar' ? avatar : {} };
  t.after(() => delete globalThis.document);
  const picture = 'https://lh3.googleusercontent.com/a/avatar';
  t.mock.method(globalThis, 'fetch', async () => Response.json({ name: 'Cat', picture }));
  const view = new AccountView();
  t.mock.method(view, 'bindThemeToggle', () => {});
  await new AccountController(new AccountModel(), view).initializeAccount();
  assert.equal(image.src, picture);
  image.onerror();
  assert.equal(image.src, '/avatar.svg');
  assert.equal(image.onerror, null);
  view.renderProfile('Cat', picture);
  view.renderProfile('Cat');
  assert.equal(image.src, '/avatar.svg');
});

test('delete dialog only deletes the confirmed chat and resets on Escape', async t => {
  const { ChatView } = await import('../src/frontend/src/chats/view.js');
  mockBrowser(t);
  globalThis.matchMedia = () => ({ matches: false });
  t.after(() => delete globalThis.matchMedia);
  const dialog = { showModal: t.mock.fn() };
  const title = {};
  document.getElementById = id => id === 'delete-chat' ? dialog : title;
  const view = new ChatView();
  const remove = t.mock.fn();
  const chat = { id: 'first', name: '<My chat>' };
  view.renderDeleteDialog(chat, remove);
  assert.equal(title.textContent, chat.name);
  assert.equal(dialog.showModal.mock.callCount(), 1);
  dialog.returnValue = 'cancel';
  dialog.onclose();
  assert.equal(remove.mock.callCount(), 0);
  view.renderDeleteDialog(chat, remove);
  dialog.returnValue = 'delete';
  dialog.onclose();
  assert.deepEqual(remove.mock.calls[0].arguments, [chat]);
  view.renderDeleteDialog({ id: 'second', name: null }, remove);
  assert.equal(title.textContent, 'New chat');
  dialog.onclose();
  assert.equal(remove.mock.callCount(), 1);
});

test('mobile sidebar opens without focusing search and accepts horizontal swipes only', async t => {
  const { ChatView } = await import('../src/frontend/src/chats/view.js');
  mockBrowser(t);
  const mobile = { matches: true };
  globalThis.matchMedia = () => mobile;
  t.after(() => delete globalThis.matchMedia);
  const elements = new Map();
  document.getElementById = id => {
    if (!elements.has(id)) elements.set(id, { querySelector: () => null, setAttribute() {} });
    return elements.get(id);
  };
  const get = document.getElementById;
  document.querySelector = () => get('main');
  document.closest = () => null;
  const classes = new Set();
  document.body = { classList: {
    toggle: (key, on) => on ? classes.add(key) : classes.delete(key),
    contains: key => classes.has(key),
  } };
  const focus = get('search').focus = t.mock.fn();
  new ChatView().bindChatEvents({});
  function swipe(dx, dy = 0) {
    const start = { clientX: 120, clientY: 100 };
    const end = { clientX: 120 + dx, clientY: 100 + dy };
    document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [start] }));
    document.dispatchEvent(Object.assign(new Event('touchend'), { changedTouches: [end] }));
  }
  get('expand').onclick();
  assert.equal(get('sidebar').inert, false);
  swipe(-90);
  assert.equal(get('sidebar').inert, true);
  swipe(15);
  swipe(70, 100);
  assert.equal(get('sidebar').inert, true);
  swipe(90, 5);
  assert.equal(get('sidebar').inert, false);
  assert.equal(focus.mock.callCount(), 0);
  mobile.matches = false;
  mobile.onchange();
  swipe(-90);
  assert.equal(classes.has('closed'), false);
  get('open-search').onclick();
  assert.equal(focus.mock.callCount(), 1);
});

test('renaming updates the active title and search without reloading messages', async t => {
  const { chats, thread, sidebar, calls } = await setup(t, (method, url, body) =>
    body.name === 'Rejected' ? new Response(null, { status: 502 }) : Response.json({ id: 'chat', ...body }));
  const chat = await chats.getOrCreateChat('Hello');
  const before = calls.length;
  await sidebar.rename(chat, 'Cat notes');
  assert.deepEqual(calls.slice(before), [['PUT', '/api/v1/chats/chat', { name: 'Cat notes' }]]);
  assert.equal(thread.title, 'Cat notes');
  sidebar.query = 'notes';
  sidebar.events.search();
  assert.deepEqual(sidebar.chats, [chat]);
  await sidebar.rename(chat, 'Rejected');
  assert.ok(sidebar.failure);
  assert.equal(chat.name, 'Cat notes');
  assert.equal(thread.title, 'Cat notes');
});

test('chat titles stop at a word boundary without adding dots', async () => {
  const { chatTitle } = await import('../src/frontend/src/chats/title.js');
  assert.equal(chatTitle(null), 'New chat');
  assert.equal(chatTitle({ name: 'Short' }), 'Short');
  assert.equal(chatTitle({ name: 'Tell me about orange cats' }), 'Tell me about orange');
  assert.equal(chatTitle({ name: 'Tell me about oranges today' }), 'Tell me about');
  assert.equal(chatTitle({ name: 'Supercalifragilisticexpialidocious today' }), 'Supercalifragilisticexpialidocious');
  assert.equal(chatTitle({ name: '1234567890123456789🐈‍⬛more' }), '1234567890123456789🐈‍⬛');
});

test('only a mobile scroll toward newer messages dismisses the composer keyboard', t => {
  mockBrowser(t);
  const thread = new EventTarget();
  const prompt = { blur: t.mock.fn() };
  const mobile = { matches: true };
  document.activeElement = prompt;
  document.getElementById = id => ({ thread, prompt })[id] ?? {};
  document.querySelectorAll = () => [];
  globalThis.matchMedia = () => mobile;
  globalThis.ResizeObserver = class { observe() {} };
  t.after(() => {
    delete globalThis.matchMedia;
    delete globalThis.ResizeObserver;
  });
  new MessageView().bindMessageEvents({});
  function swipe(x, y) {
    for (const [event, clientX, clientY] of [['touchstart', 100, 100], ['touchmove', x, y]]) {
      thread.dispatchEvent(Object.assign(new Event(event), { touches: [{ clientX, clientY }] }));
    }
  }
  thread.dispatchEvent(new Event('scroll'));
  swipe(100, 140);
  swipe(180, 90);
  swipe(100, 98);
  mobile.matches = false;
  swipe(100, 60);
  assert.equal(prompt.blur.mock.callCount(), 0);
  mobile.matches = true;
  swipe(100, 60);
  assert.equal(prompt.blur.mock.callCount(), 1);
});

test('chat search and deep links work beyond page one without consuming the sidebar cursor', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(url);
    if (url === '/api/v1/chats') return page([{ id: 'a', name: 'First' }], 'older');
    if (url === '/api/v1/chats/b') return Response.json({ id: 'b', name: 'Second' });
    if (url === '/api/v1/chats?q=Third') return page([{ id: 'c', name: 'Third' }]);
    if (url === '/api/v1/chats?cursor=older') return page([{ id: 'b' }, { id: 'c' }]);
    throw new Error(url);
  });
  const view = createView();
  const model = new ChatModel();
  const controller = new ChatController(model, view);
  await controller.initializeChats({
    initialId: 'b', run: fn => fn(), navigate() {}, onSelect() {}, threads: new MessageModel(),
  });
  assert.equal(view.selected.id, 'b');
  view.query = 'Third';
  await view.events.search();
  assert.deepEqual(view.chats.map(chat => chat.id), ['c']);
  view.query = '';
  await view.events.search();
  await controller.loadMore();
  assert.deepEqual(view.chats.map(chat => chat.id), ['a', 'b', 'c']);
  assert.equal(view.chats[1], view.selected);
  assert.equal(model.hasMore, false);
  assert.equal(calls.length, 4);
});

test('older message pages prepend in chronological order and ignore stale requests', async t => {
  const late = Promise.withResolvers();
  const chat = { id: 'chat' };
  const model = new MessageModel();
  const fetch = t.mock.method(globalThis, 'fetch', async url => {
    if (url.endsWith('cursor=first')) return page([{ id: 2 }, { id: 1 }], 'second');
    if (url.endsWith('cursor=second')) return late.promise;
    return page([{ id: 4 }, { id: 3 }], 'first');
  });
  await model.getMessages(chat, true);
  model.selectChat(chat);
  const [older] = await model.getOlderMessages(chat);
  assert.deepEqual(older.map(row => row.id), [1, 2]);
  assert.deepEqual(model.getCachedMessages(chat).map(row => row.id), [1, 2, 3, 4]);
  const pending = model.getOlderMessages(chat);
  await model.getOlderMessages(chat);
  assert.equal(fetch.mock.callCount(), 3);
  model.selectChat(null);
  late.resolve(page([{ id: 0 }]));
  assert.deepEqual(await pending, []);
  assert.equal(model.getCachedMessages(chat).length, 4);
  assert.equal(model.hasOlderMessages(chat), true);
});
