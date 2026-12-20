import { https } from '../lib/https.js';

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
  #threads = new WeakMap();

  getCachedMessages(chat) {
    return this.#threads.get(chat) ?? [];
  }

  matchesMessage(chat, term) {
    return this.getCachedMessages(chat).some(row => row.message.toLowerCase().includes(term));
  }

  getExamplePrompt(key) {
    return examples[key];
  }

  async getMessages(chat) {
    const [rows, error] = await https('/api/v1/messages?chat_id=' + encodeURIComponent(chat.id));
    if (!error) this.#threads.set(chat, rows.reverse());
    return error;
  }

  stopReplyStream() {
    this.stream?.abort();
    this.stream = null;
  }

  async createMessage(chat, message) {
    this.stopReplyStream();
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
    this.#threads.set(chat, messages);
    return [row, null, replies && this.streamReplies(replies, messages, stream)];
  }

  async *streamReplies(replies, messages, stream) {
    const reply = { role: 'assistant', message: '' };
    try {
      for await (const record of replies) {
        if (stream.signal.aborted || record.type === 'done') return;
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
