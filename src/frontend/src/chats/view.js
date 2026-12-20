const get = id => document.getElementById(id);

export class ChatView {
  #mobile = matchMedia('(max-width:760px)');

  getOpenPopover() {
    return get('sidebar').querySelector(':popover-open');
  }

  renderSidebar(open, animate = true) {
    if (!open) this.getOpenPopover()?.hidePopover();
    document.body.classList.toggle('animate-sidebar', animate);
    document.body.classList.toggle('closed', !open);
    get('sidebar').inert = !open;
    get('shade').inert = !open;
    document.querySelector('main').inert = this.#mobile.matches && open;
  }

  bindChatEvents({ select, search }) {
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
