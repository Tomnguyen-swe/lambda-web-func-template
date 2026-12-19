export class ChatController {
  constructor(model, view) {
    this.model = model;
    this.view = view;
  }

  start() {
    this.view.bind({
      select: this.select,
      search: this.search,
      submit: text => {
        this.model.send(text);
        this.refresh();
      },
      chooseExample: key => this.view.setPrompt(this.model.examplePrompt(key)),
    });
    this.search();
  }

  refresh() {
    this.view.renderChat(this.model.current);
    this.search();
  }

  // Arrow methods retain the controller when passed to DOM event handlers.
  search = () => {
    const chats = this.model.search(this.view.searchText());
    this.view.renderHistory(chats, this.model.current, this.select, this.remove);
  };

  select = chat => {
    this.model.select(chat);
    this.refresh();
  };

  remove = chat => {
    const wasSelected = chat === this.model.current;
    this.model.remove(chat);
    if (wasSelected) this.refresh();
    else this.search();
  };
}
