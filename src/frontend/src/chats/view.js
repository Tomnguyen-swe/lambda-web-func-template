import { pageButton } from '../lib/pagination.js';
import { chatTitle } from './title.js';
import { createChatPrefetcher } from './prefetch.js';

const get = id => document.getElementById(id);

const chatDialogOpen = () => get('delete-chat').open || get('rename-chat').open;

export class ChatView {
  #prefetcher;
  #more;
  #searchTimer;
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

  #bindSidebarSwipes() {
    let start;
    document.addEventListener('touchstart', event => {
      start = null;
      if (!this.#mobile.matches || event.touches.length !== 1 || chatDialogOpen() ||
          event.target.closest('input, textarea, [contenteditable], [popover]')) return;
      start = event.touches[0];
    }, { passive: true });

    document.addEventListener('touchcancel', () => { start = null; });
    document.addEventListener('touchend', event => {
      const origin = start;
      start = null;
      if (!origin || !this.#mobile.matches || chatDialogOpen()) return;
      const end = event.changedTouches[0];
      const dx = end.clientX - origin.clientX;
      const dy = end.clientY - origin.clientY;
      // Leave short gestures and vertical scrolling alone.
      if (Math.abs(dx) < 60 || Math.abs(dx) < 2 * Math.abs(dy)) return;
      const open = dx > 0;
      if (open === document.body.classList.contains('closed')) this.renderSidebar(open);
    }, { passive: true });
  }

  bindChatEvents({ select, search, prefetch, stopPrefetch }) {
    this.#prefetcher = createChatPrefetcher(prefetch, stopPrefetch);
    this.renderSidebar(!this.#mobile.matches, false);
    this.#mobile.onchange = () => this.renderSidebar(!this.#mobile.matches, false);
    this.#bindSidebarSwipes();
    get('history').onscroll = () => get('chat-actions').hidePopover();
    get('expand').onclick = get('open-search').onclick = () => {
      this.renderSidebar(true);
      if (!this.#mobile.matches) get('search').focus({ preventScroll: true });
    };
    get('collapse').onclick = () => this.renderSidebar(document.body.classList.contains('closed'));
    get('shade').onclick = () => this.renderSidebar(false);
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && this.#mobile.matches && !chatDialogOpen() && !this.getOpenPopover()) this.renderSidebar(false);
    });

    get('new').onclick = get('compose').onclick = () => select(null);
    get('search').oninput = () => {
      clearTimeout(this.#searchTimer);
      get('history').scrollTop = 0;
      this.#searchTimer = setTimeout(search, 200);
    };
  }

  resetSidebar() {
    this.getOpenPopover()?.hidePopover();
    clearTimeout(this.#searchTimer);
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

  renderRenameDialog(chat, renameChat) {
    const dialog = get('rename-chat');
    const input = get('rename-name');
    input.value = chat.name ?? '';
    dialog.returnValue = 'cancel';
    get('rename-cancel').onclick = () => dialog.close('cancel');
    dialog.onclose = () => {
      const name = input.value.trim();
      if (dialog.returnValue === 'save' && name && name !== chat.name) renameChat(chat, name);
    };
    dialog.showModal();
    input.select();
  }

  renderChats(chats, current, select, deleteChat, renameChat, loadMore) {
    const menu = get('chat-actions');
    menu.hidePopover();
    this.#prefetcher.setChats(chats, current);
    const query = this.getSearchText();
    const list = get('history');
    const scrollTop = list.scrollTop;
    this.#more?.disconnect();
    list.replaceChildren();
    for (const chat of chats) {
      const item = document.createElement('div');
      item.className = 'item';
      const link = document.createElement('button');
      link.title = chat.name ?? 'New chat';
      link.textContent = chatTitle(chat);
      link.setAttribute('aria-current', String(current === chat));
      link.onclick = () => select(chat);
      link.onpointerenter = event => {
        if (event.pointerType === 'mouse' && chat !== current) this.#prefetcher.hover(chat.id);
      };
      link.onpointerleave = () => this.#prefetcher.cancelHover();
      const more = document.createElement('button');
      more.className = 'chat-options';
      more.textContent = '•••';
      more.setAttribute('aria-label', 'More options for ' + link.title);
      more.popoverTargetElement = menu;
      more.onclick = () => {
        const rect = more.getBoundingClientRect();
        menu.style.left = Math.max(8, rect.right - 156) + 'px';
        const above = rect.bottom + 112 > window.innerHeight;
        menu.style.top = above ? 'auto' : rect.bottom + 'px';
        menu.style.bottom = above ? window.innerHeight - rect.top + 'px' : 'auto';
        get('rename-action').onclick = () => {
          menu.hidePopover();
          this.renderRenameDialog(chat, renameChat);
        };
        get('delete-action').onclick = () => {
          menu.hidePopover();
          this.renderDeleteDialog(chat, deleteChat);
        };
      };
      item.append(link, more);
      list.append(item);
    }
    if (loadMore) {
      this.#more = pageButton(list, 'Load older chats', loadMore);
      list.append(this.#more.button);
    }
    list.scrollTop = scrollTop;
    if (!list.childElementCount) {
      const empty = document.createElement('p');
      empty.textContent = query ? 'No chats found' : 'Your chats will appear here.';
      list.append(empty);
    }
  }
}
