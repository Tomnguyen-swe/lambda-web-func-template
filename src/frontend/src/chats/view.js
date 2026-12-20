const get = id => document.getElementById(id);

export class ChatView {
  #stopPrefetch;
  #mobile = matchMedia('(max-width:760px)');

  getOpenPopover() {
    return get('sidebar').querySelector(':popover-open');
  }

  renderSidebar(open, animate = true) {
    if (!open) {
      this.#stopPrefetch?.();
      this.getOpenPopover()?.hidePopover();
    }
    document.body.classList.toggle('animate-sidebar', animate);
    document.body.classList.toggle('closed', !open);
    get('sidebar').inert = !open;
    get('shade').inert = !open;
    document.querySelector('main').inert = this.#mobile.matches && open;
  }

  bindChatEvents({ select, search, canPrefetch, prefetch, stopPrefetch }) {
    const sidebar = get('sidebar');
    const list = get('history');
    const attempted = new Set();
    let timer;
    this.#stopPrefetch = () => {
      clearInterval(timer);
      timer = undefined;
      attempted.clear();
      stopPrefetch();
    };
    sidebar.onpointerleave = this.#stopPrefetch;
    window.addEventListener('blur', this.#stopPrefetch);
    sidebar.onpointerenter = event => {
      if (event.pointerType !== 'mouse' || timer !== undefined) return;
      timer = setInterval(() => {
        if (!canPrefetch()) return;
        const hovered = list.querySelector('.item:hover');
        const bounds = list.getBoundingClientRect();
        const tryChat = item => {
          const id = item.dataset.chatId;
          if (!id || attempted.has(id)) return false;
          attempted.add(id);
          return prefetch(id);
        };
        if (hovered && tryChat(hovered)) return;
        for (const item of list.children) {
          const rect = item.getBoundingClientRect();
          if (rect.top >= bounds.bottom) break;
          if (rect.bottom > bounds.top && tryChat(item)) break;
        }
      }, 300);
    };

    this.renderSidebar(!this.#mobile.matches, false);
    this.#mobile.onchange = () => this.renderSidebar(!this.#mobile.matches, false);
    get('expand').onclick = () => { this.renderSidebar(true); get('search').focus({ preventScroll: true }); };
    get('collapse').onclick = get('shade').onclick = () => this.renderSidebar(false);
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && this.#mobile.matches && !this.getOpenPopover()) this.renderSidebar(false);
    });

    get('new').onclick = get('compose').onclick = () => select(null);
    get('search').oninput = search;
  }

  resetSidebar() {
    this.getOpenPopover()?.hidePopover();
    get('search').value = '';
    if (this.#mobile.matches) this.renderSidebar(false);
  }

  getSearchText() {
    return get('search').value.trim();
  }

  renderError(text) {
    get('request-error').textContent = text;
  }

  renderChats(chats, current, select, deleteChat) {
    const query = this.getSearchText();
    const list = get('history');
    list.replaceChildren();
    for (const chat of chats) {
      const item = document.createElement('div');
      item.className = 'item';
      item.dataset.chatId = chat.id;
      const link = document.createElement('button');
      link.textContent = link.title = chat.name ?? 'New chat';
      link.setAttribute('aria-current', String(current === chat));
      link.onclick = () => select(chat);
      const remove = document.createElement('button');
      remove.className = 'remove';
      remove.textContent = '×';
      remove.setAttribute('aria-label', 'Delete ' + link.title);
      remove.onclick = () => {
        if (!confirm('Delete this chat?')) return;
        deleteChat(chat);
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
}
