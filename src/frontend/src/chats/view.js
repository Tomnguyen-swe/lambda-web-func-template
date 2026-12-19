import { attempt } from '../lib/https.js';

const get = id => document.getElementById(id);

export class ChatView {
  #prompt = get('prompt');
  #thread = get('thread');
  #mobile = matchMedia('(max-width:760px)');

  openPopover() {
    return get('sidebar').querySelector(':popover-open');
  }

  sidebar(open, animate = true) {
    if (!open) this.openPopover()?.hidePopover();
    document.body.classList.toggle('animate-sidebar', animate);
    document.body.classList.toggle('closed', !open);
    get('sidebar').inert = !open;
    get('shade').inert = !open;
    document.querySelector('main').inert = this.#mobile.matches && open;
  }

  bind({ select, search, submit, chooseExample }) {
    this.sidebar(!this.#mobile.matches, false);
    this.#mobile.onchange = () => this.sidebar(!this.#mobile.matches, false);
    get('expand').onclick = () => { this.sidebar(true); get('search').focus({ preventScroll: true }); };
    get('collapse').onclick = get('shade').onclick = () => this.sidebar(false);
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && this.#mobile.matches && !this.openPopover()) this.sidebar(false);
    });

    get('new').onclick = get('compose').onclick = () => select(null);
    get('search').oninput = search;
    this.#prompt.oninput = () => this.resize();
    this.#prompt.onkeydown = event => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        get('composer').requestSubmit();
      }
    };
    for (const button of document.querySelectorAll('[data-example]')) {
      button.onclick = () => {
        chooseExample(button.dataset.example);
      };
    }
    get('composer').onsubmit = event => {
      event.preventDefault();
      if (this.#prompt.value.trim()) submit(this.#prompt.value);
    };
  }

  setPrompt(text) {
    this.#prompt.value = text;
    this.resize();
    this.#prompt.focus();
  }

  searchText() {
    return get('search').value.trim();
  }

  renderHistory(chats, current, select, removeChat) {
    const query = this.searchText();
    const list = get('history');
    list.replaceChildren();
    for (const chat of chats) {
      const item = document.createElement('div');
      item.className = 'item';
      const link = document.createElement('button');
      link.textContent = link.title = chat.title;
      link.setAttribute('aria-current', String(current === chat));
      link.onclick = () => select(chat);
      const remove = document.createElement('button');
      remove.className = 'remove';
      remove.textContent = '×';
      remove.setAttribute('aria-label', 'Delete ' + chat.title);
      remove.onclick = () => {
        if (!confirm('Delete this chat?')) return;
        removeChat(chat);
      };
      item.append(link, remove);
      list.append(item);
    }
    if (!list.childElementCount) {
      const empty = document.createElement('p');
      empty.textContent = query ? 'No chats found' : 'Your chats will appear here.';
      list.append(empty);
    }
  }

  renderMessage({ role, text }) {
    const article = document.createElement('article');
    article.className = role;
    article.setAttribute('aria-label', role === 'user' ? 'You' : 'CatGPT demo');
    const message = document.createElement('p');
    message.textContent = text;
    if (role === 'assistant') {
      article.innerHTML = '<img src="/tabby.svg" width="28" alt="">';
      const copy = document.createElement('button');
      copy.setAttribute('aria-label', 'Copy reply');
      const icon = '<svg aria-hidden="true"><use href="#copy"/></svg>';
      copy.innerHTML = icon;
      copy.onclick = async () => {
        const [, error] = await attempt(() => navigator.clipboard.writeText(text));
        copy.textContent = error ? 'Select the text to copy it' : 'Copied';
        setTimeout(() => { copy.innerHTML = icon; }, 1800);
      };
      article.append(message, copy);
    } else {
      article.append(message);
    }
    this.#thread.append(article);
  }

  resize() {
    this.#prompt.style.height = 'auto';
    this.#prompt.style.height = this.#prompt.scrollHeight + 'px';
    get('send').disabled = !this.#prompt.value.trim();
  }

  renderChat(chat) {
    this.openPopover()?.hidePopover();
    document.body.classList.toggle('active', Boolean(chat));
    get('title').textContent = chat?.title ?? 'New chat';
    this.#thread.replaceChildren();
    chat?.messages.forEach(message => this.renderMessage(message));
    get('search').value = this.#prompt.value = '';
    if (this.#mobile.matches) this.sidebar(false);
    this.resize();
    this.#thread.scrollTop = this.#thread.scrollHeight;
    this.#prompt.focus();
  }
}
