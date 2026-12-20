export class ChatController {
  constructor(model, view) {
    this.model = model;
    this.view = view;
  }

  async start({ onSelect, matches, run, navigate, initialId }) {
    this.navigate = navigate;
    this.onSelect = onSelect;
    this.matches = matches;
    this.run = run;
    this.view.bind({ select: this.select, search: this.search });
    await run(async () => {
      const error = await this.model.load();
      this.search();
      if (error) return this.view.error('Could not load chats. Reload to retry.');
      if (initialId) await this.restore(initialId);
    });
  }

  search = () => {
    const chats = this.model.search(this.view.searchText(), this.matches);
    this.view.renderHistory(chats, this.model.current, this.select, this.remove);
  };

  async activate(name) {
    const [chat, error] = await this.model.activate(name);
    if (error) {
      this.view.error('Could not create the chat. Try sending again.');
      return null;
    }
    this.view.resetSidebar();
    this.search();
    this.navigate(chat);
    return chat;
  }

  async restore(id) {
    const chat = id ? this.model.find(id) : null;
    if (id && !chat) {
      await this.open(null, true);
      this.view.error('Chat unavailable.');
      return;
    }
    await this.open(chat, true);
  }

  async open(chat, replace = false) {
    if ((chat && await this.model.refresh(chat)) || await this.onSelect(chat)) {
      this.navigate(this.model.current, true);
      return this.view.error('Could not open this chat.');
    }
    this.model.current = chat;
    this.navigate(chat, replace);
    this.view.resetSidebar();
    this.search();
  }

  select = chat => this.run(() => this.open(chat));

  remove = chat => this.run(async () => {
    if (await this.model.remove(chat)) return this.view.error('Could not delete this chat.');
    if (chat === this.model.current) await this.open(null, true);
    else this.search();
  });
}
