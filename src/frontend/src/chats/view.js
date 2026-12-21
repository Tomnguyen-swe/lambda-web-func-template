import { createChatPrefetcher } from './prefetch.js';

const get = id => document.getElementById(id);

export class ChatView {
  #prefetcher;
  #mobile = matchMedia('(max-width:760px)');

  getOpenPopover() {
    return get('sidebar').querySelector(':popover-open');
  }

  renderSidebar(open, animate = true) {
    if (!open) this.getOpenPopover()?.hidePopover();
    document.body.classList.toggle('animate-sidebar', animate);
    document.body.classList.toggle('closed', !open);
    const toggle = get('collapse');
    toggle.title = open ? 'Collapse sidebar' : 'Expand sidebar';
    toggle.setAttribute('aria-label', toggle.title);
    toggle.setAttribute('aria-expanded', String(open));
    get('sidebar').inert = this.#mobile.matches && !open;
    get('shade').inert = !open;
    document.querySelector('main').inert = this.#mobile.matches && open;
  }

  bindChatEvents({ select, search, prefetch, stopPrefetch }) {
    this.#prefetcher = createChatPrefetcher(prefetch, stopPrefetch);
    this.renderSidebar(!this.#mobile.matches, false);
    this.#mobile.onchange = () => this.renderSidebar(!this.#mobile.matches, false);
    get('expand').onclick = get('open-search').onclick = () => { this.renderSidebar(true); get('search').focus({ preventScroll: true }); };
    get('collapse').onclick = () => this.renderSidebar(document.body.classList.contains('closed'));
    get('shade').onclick = () => this.renderSidebar(false);
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && this.#mobile.matches && !get('delete-chat').open && !this.getOpenPopover()) this.renderSidebar(false);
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

  renderDeleteDialog(chat, deleteChat) {
    const dialog = get('delete-chat');
    get('delete-name').textContent = chat.name || 'New chat';
    // Escape leaves the previous return value intact.
    dialog.returnValue = 'cancel';
    dialog.onclose = () => {
      if (dialog.returnValue === 'delete') deleteChat(chat);
    };
    dialog.showModal();
  }

  renderChats(chats, current, select, deleteChat) {
    this.#prefetcher.setChats(chats, current);
    const query = this.getSearchText();
    const list = get('history');
    list.replaceChildren();
    for (const chat of chats) {
      const item = document.createElement('div');
      item.className = 'item';
      const link = document.createElement('button');
      link.textContent = link.title = chat.name ?? 'New chat';
      link.setAttribute('aria-current', String(current === chat));
      link.onclick = () => select(chat);
      link.onpointerenter = event => {
        if (event.pointerType === 'mouse' && chat !== current) this.#prefetcher.hover(chat.id);
      };
      link.onpointerleave = () => this.#prefetcher.cancelHover();
      const remove = document.createElement('button');
      remove.className = 'remove';
      remove.textContent = '×';
      remove.setAttribute('aria-label', 'Delete ' + link.title);
      remove.setAttribute('aria-haspopup', 'dialog');
      remove.onclick = () => this.renderDeleteDialog(chat, deleteChat);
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
