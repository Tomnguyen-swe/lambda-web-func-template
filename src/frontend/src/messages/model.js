import { getPage } from '../lib/pagination.js';
import { https } from '../lib/https.js';

const cacheLifetime = 5 * 60_000;
const maxCachedChats = 20;

const examples = {
  write: 'Write a haiku about a cat working from home.',
  ideas: 'Suggest five names for a mischievous orange kitten.',
  code: 'Show me how to draw a cat in JavaScript.',
};

async function* records(response) {
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) yield JSON.parse(line);
    }
    if (buffer) yield JSON.parse(buffer);
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export class MessageModel {
  #threads = new Map();
  #pending = new Map();
  #activeId;

  #cache(id, messages, fresh, cursor = null) {
    this.#threads.delete(id);
    const entry = { messages, cursor, expires: fresh ? Date.now() + cacheLifetime : 0 };
    this.#threads.set(id, entry);
    if (this.#threads.size > maxCachedChats) {
      for (const key of this.#threads.keys()) {
        if (key !== this.#activeId) {
          this.#threads.delete(key);
          break;
        }
      }
    }
    return entry;
  }

  hasPendingMessages(chat) {
    return this.#pending.has(chat.id);
  }

  hasFreshMessages(chat) {
    return this.#threads.get(chat.id)?.expires > Date.now();
  }

  forgetMessages(chat) {
    this.#threads.delete(chat.id);
    this.#pending.get(chat.id)?.controller.abort();
    this.#pending.delete(chat.id);
  }

  stopPrefetch() {
    for (const [id, request] of this.#pending) {
      if (request.background) {
        this.#pending.delete(id);
        request.controller.abort();
      }
    }
  }

  getCachedMessages(chat) {
    return this.#threads.get(chat?.id)?.messages ?? [];
  }

  matchesMessage(chat, term) {
    return this.getCachedMessages(chat).some(row => row.message.toLowerCase().includes(term));
  }

  getExamplePrompt(key) {
    return examples[key];
  }

  async getMessages(chat, background = false) {
    const id = chat.id;
    if (this.hasFreshMessages(chat)) return null;
    const pending = this.#pending.get(id);
    if (pending) {
      // A click takes ownership of a prefetch, even if the page is then hidden.
      if (!background) pending.background = false;
      return pending.promise;
    }

    const controller = new AbortController();
    const request = { controller, background };
    const url = '/api/v1/messages?chat_id=' + encodeURIComponent(id);
    request.promise = getPage(url, null, controller.signal).then(([page, error]) => {
      if (this.#pending.get(id) !== request) return error ?? new Error('Cancelled');
      this.#pending.delete(id);
      if (error) return error;
      this.#cache(id, page.data.reverse(), true, page.next_cursor);
      return null;
    });
    this.#pending.set(id, request);
    return request.promise;
  }

  hasOlderMessages(chat) {
    return Boolean(this.#threads.get(chat?.id)?.cursor);
  }

  async getOlderMessages(chat) {
    const entry = this.#threads.get(chat.id);
    if (!entry?.cursor || entry.loading || this.#activeId !== chat.id) return [];
    entry.loading = true;
    const [page, error] = await getPage('/api/v1/messages?chat_id=' + encodeURIComponent(chat.id), entry.cursor);
    entry.loading = false;
    if (this.#threads.get(chat.id) !== entry || this.#activeId !== chat.id) return [];
    if (error) return [null, error];
    const older = page.data.reverse();
    entry.messages.unshift(...older);
    entry.cursor = page.next_cursor;
    return [older, null];
  }

  selectChat(chat) {
    this.stopReplyStream();
    this.#activeId = chat?.id;
    const entry = this.#threads.get(this.#activeId);
    if (entry) {
      this.#threads.delete(chat.id);
      this.#threads.set(chat.id, entry);
    }
  }

  stopReplyStream() {
    this.stream?.abort();
    this.stream = null;
  }

  async createMessage(chat, message) {
    this.selectChat(chat);
    const stream = new AbortController();
    this.stream = stream;
    let replies;
    const [row, error] = await https('/api/v1/messages', {
      method: 'POST',
      signal: stream.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chat.id, message }),
    }, async response => {
      if (!response.headers.get('content-type')?.includes('application/x-ndjson')) return response.json();
      replies = records(response);
      const first = await replies.next();
      if (first.done) throw new Error('Missing saved message');
      return first.value;
    });
    if (error) return [null, error];
    const messages = this.getCachedMessages(chat);
    messages.push(row);
    // Partial replies must be fetched again if the stream is interrupted.
    const entry = this.#threads.get(chat.id) ?? this.#cache(chat.id, messages, false);
    entry.expires = 0;
    return [row, null, replies && this.streamReplies(replies, entry, stream)];
  }

  async *streamReplies(replies, entry, stream) {
    const { messages } = entry;
    const reply = { role: 'assistant', message: '' };
    try {
      for await (const record of replies) {
        if (stream.signal.aborted) return;
        if (record.type === 'done') {
          entry.expires = Date.now() + cacheLifetime;
          return;
        }
        if (record.reply_status || typeof record.chunk !== 'string') throw new Error('Stream failed');
        if (!record.chunk) continue;
        if (!reply.message) messages.push(reply);
        reply.message += record.chunk;
        yield reply;
      }
      if (!stream.signal.aborted) throw new Error('Reply ended before completion');
    } catch (error) {
      if (!stream.signal.aborted) throw error;
    } finally {
      if (this.stream === stream) this.stream = null;
    }
  }
}
