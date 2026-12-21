import { getPage } from '../lib/pagination.js';
import { https } from '../lib/https.js';

const url = '/api/v1/chats';
const path = chat => url + '/' + encodeURIComponent(chat.id);
const nameOptions = (method, name) => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ name }),
});

export class ChatModel {
  #chats = [];
  current = null;

  #cursor;
  #search;
  #loading = false;

  get hasOlderChats() {
    return Boolean(this.#cursor);
  }

  get hasMore() {
    return Boolean(this.#search ? this.#search.cursor : this.#cursor);
  }

  async getChats() {
    if (this.#loading || this.#cursor === null) return;
    this.#loading = true;
    const [page, error] = await getPage(url, this.#cursor);
    this.#loading = false;
    if (error) return error;
    const known = new Set(this.#chats.map(chat => chat.id));
    for (const row of page.data) {
      if (!known.has(row.id)) this.#chats.push(row.id === this.current?.id ? this.current : row);
    }
    this.#cursor = page.next_cursor;
  }

  resetSearch() {
    this.#search?.controller.abort();
    this.#search = null;
  }

  async searchChats(term) {
    this.resetSearch();
    if (!term || !this.#cursor) return;
    this.#search = { term, rows: [], controller: new AbortController() };
    return this.getMoreChats();
  }

  async getMoreChats() {
    const search = this.#search;
    if (!search) return this.getChats();
    if (search.loading || search.cursor === null) return;
    search.loading = true;
    const [page, error] = await getPage(url + '?q=' + encodeURIComponent(search.term),
      search.cursor, search.controller.signal);
    if (search !== this.#search) return;
    search.loading = false;
    if (error) return error;
    search.rows.push(...page.data);
    search.cursor = page.next_cursor;
  }

  findCachedChat(id) {
    return this.#chats.find(chat => chat.id === id) ??
      (this.current?.id === id ? this.current : this.#search?.rows.find(chat => chat.id === id));
  }

  filterChats(query, matches) {
    const term = query.trim().toLowerCase();
    const chats = new Map(this.#chats.map(chat => [chat.id, chat]));
    if (this.current) chats.set(this.current.id, this.current);
    if (term && this.#search?.term === query.trim()) {
      for (const chat of this.#search.rows) {
        if (!chats.has(chat.id)) chats.set(chat.id, chat);
      }
    }
    return [...chats.values()].filter(chat => !term ||
      (chat.name ?? 'New chat').toLowerCase().includes(term) || matches(chat, term));
  }

  async getOrCreateChat(name) {
    if (this.current) return [this.current, null];
    const [chat, error] = await https(url, nameOptions('POST', name));
    if (!error) {
      this.#chats.unshift(chat);
      this.current = chat;
    }
    return [chat, error];
  }

  async getChat(chat) {
    const [row, error] = await https(path(chat));
    if (!error) Object.assign(chat, row);
    return error;
  }

  async renameChat(chat, name) {
    const [row, error] = await https(path(chat), nameOptions('PUT', name));
    if (!error) Object.assign(chat, row);
    return error;
  }

  async deleteChat(chat) {
    const [, error] = await https(path(chat), { method: 'DELETE' }, () => null);
    if (!error) {
      this.#chats = this.#chats.filter(item => item.id !== chat.id);
      if (this.#search) this.#search.rows = this.#search.rows.filter(item => item.id !== chat.id);
    }
    return error;
  }
}
