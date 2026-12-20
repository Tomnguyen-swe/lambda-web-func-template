export class MessageController {
  messageId = null;

  constructor(model, view) {
    this.model = model;
    this.view = view;
  }

  start({ activateChat, run }) {
    this.view.bind({
      chooseExample: key => this.view.setPrompt(this.model.examplePrompt(key)),
      submit: input => run(async () => {
        const text = input.trim();
        if (!text) return;
        const chat = await activateChat(text);
        if (!chat) return;
        this.view.showTitle(chat);
        const [message, error, replies] = await this.model.send(chat, text);
        if (error) return this.view.error('Could not save your message. Try sending again.');
        this.messageId = message.id;
        this.view.renderThread(chat, this.model.list(chat));
        if (replies) void this.displayReplies(replies);
        if (message.reply_status === 'stream_failed') this.view.error('Message saved. Could not connect to the reply stream.');
        if (message.reply_status === 'queue_failed') {
          this.view.error('Message saved. Could not confirm delivery to the AI.');
        }
      }),
    });
  }

  async displayReplies(replies) {
    const stream = this.view.beginReply();
    try {
      for await (const reply of replies) {
        stream.update(reply.message);
      }
    } catch {
      this.view.error('The reply stream was interrupted.');
    } finally {
      stream.finish();
    }
  }

  async open(chat) {
    const error = chat && await this.model.load(chat);
    if (error) return error;
    this.model.stop();
    this.messageId = null;
    this.view.renderThread(chat, this.model.list(chat));
    return null;
  }
}
