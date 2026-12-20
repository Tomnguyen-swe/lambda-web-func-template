import { https } from '../lib/https.js';

const url = '/api/v1/chats';
const path = chat => url + '/' + encodeURIComponent(chat.id);
const createOptions = name => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ name }),
});

export class ChatModel {
  #chats = [];
  current = null;

  async load() {
    const [rows, error] = await https(url);
    if (!error) this.#chats = rows;
    return error;
  }

  find(id) {
    return this.#chats.find(chat => chat.id === id);
  }

  search(query, matches) {
    const term = query.trim().toLowerCase();
    return this.#chats.filter(chat => !term ||
      (chat.name ?? 'New chat').toLowerCase().includes(term) || matches(chat, term));
  }

  async activate(name) {
    if (this.current) return [this.current, null];
    const [chat, error] = await https(url, createOptions(name));
    if (!error) {
      this.#chats.unshift(chat);
      this.current = chat;
    }
    return [chat, error];
  }

  async refresh(chat) {
    const [row, error] = await https(path(chat));
    if (!error) Object.assign(chat, row);
    return error;
  }

  async remove(chat) {
    const [, error] = await https(path(chat), { method: 'DELETE' }, () => null);
    if (!error) this.#chats = this.#chats.filter(item => item !== chat);
    return error;
  }
}
