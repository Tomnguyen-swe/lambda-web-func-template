export class ChatController {
  constructor(model, view) {
    this.model = model;
    this.view = view;
  }

  async initializeChats({ onSelect, onRename, threads, run, navigate, initialId }) {
    this.navigate = navigate;
    this.onRename = onRename;
    this.onSelect = onSelect;
    this.threads = threads;
    this.run = run;
    this.view.bindChatEvents({
      select: this.selectChat,
      search: this.renderChats,
      prefetch: this.prefetchChat,
      stopPrefetch: () => this.threads.stopPrefetch(),
    });
    await run(async () => {
      const error = await this.model.getChats();
      this.renderChats();
      if (error) return this.view.renderError('Could not load chats. Reload to retry.');
      if (initialId) await this.restoreChat(initialId);
    });
  }

  prefetchChat = id => {
    const chat = this.model.findCachedChat(id);
    if (!chat || chat === this.model.current || this.threads.hasFreshMessages(chat)) return false;
    return this.threads.getMessages(chat, true);
  };

  renderChats = () => {
    const chats = this.model.filterChats(this.view.getSearchText(),
      (chat, term) => this.threads.matchesMessage(chat, term));
    this.view.renderChats(chats, this.model.current, this.selectChat, this.deleteChat, this.renameChat);
  };

  async getOrCreateChat(name) {
    const [chat, error] = await this.model.getOrCreateChat(name);
    if (error) {
      this.view.renderError('Could not create the chat. Try sending again.');
      return null;
    }
    this.view.resetSidebar();
    this.renderChats();
    this.navigate(chat);
    return chat;
  }

  async restoreChat(id) {
    const chat = id ? this.model.findCachedChat(id) : null;
    if (id && !chat) {
      await this.openChat(null, true);
      this.view.renderError('Chat unavailable.');
      return;
    }
    await this.openChat(chat, true);
  }

  async openChat(chat, replace = false) {
    const needsChat = chat && !this.threads.hasFreshMessages(chat) && !this.threads.hasPendingMessages(chat);
    if ((needsChat && await this.model.getChat(chat)) || await this.onSelect(chat)) {
      this.navigate(this.model.current, true);
      return this.view.renderError('Could not open this chat.');
    }
    this.model.current = chat;
    this.navigate(chat, replace);
    this.view.resetSidebar();
    this.renderChats();
  }

  selectChat = chat => this.run(() => this.openChat(chat));

  renameChat = (chat, name) => this.run(async () => {
    if (await this.model.renameChat(chat, name)) return this.view.renderError('Could not rename this chat.');
    if (chat === this.model.current) this.onRename(chat);
    this.renderChats();
  });

  deleteChat = chat => this.run(async () => {
    if (await this.model.deleteChat(chat)) return this.view.renderError('Could not delete this chat.');
    this.threads.forgetMessages(chat);
    if (chat === this.model.current) await this.openChat(null, true);
    else this.renderChats();
  });
}
