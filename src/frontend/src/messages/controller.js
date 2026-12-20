export class MessageController {
  messageId = null;

  constructor(model, view) {
    this.model = model;
    this.view = view;
  }

  initializeMessages({ getOrCreateChat, run }) {
    this.view.bindMessageEvents({
      chooseExample: key => this.view.renderPrompt(this.model.getExamplePrompt(key)),
      submit: input => run(async () => {
        const text = input.trim();
        if (!text) return;
        const chat = await getOrCreateChat(text);
        if (!chat) return;
        this.view.renderChatTitle(chat);
        const [message, error, replies] = await this.model.createMessage(chat, text);
        if (error) return this.view.renderError('Could not save your message. Try sending again.');
        this.messageId = message.id;
        this.view.renderMessages(chat, this.model.getCachedMessages(chat));
        if (replies) void this.renderReplies(replies);
        if (message.reply_status === 'stream_failed') this.view.renderError('Message saved. Could not connect to the reply stream.');
        if (message.reply_status === 'queue_failed') {
          this.view.renderError('Message saved. Could not confirm delivery to the AI.');
        }
      }),
    });
  }

  async renderReplies(replies) {
    const stream = this.view.renderReplyStream();
    try {
      for await (const reply of replies) {
        stream.update(reply.message);
      }
    } catch {
      this.view.renderError('The reply stream was interrupted.');
    } finally {
      stream.finish();
    }
  }

  async openMessages(chat) {
    const error = chat && await this.model.getMessages(chat);
    if (error) return error;
    this.model.stopReplyStream();
    this.messageId = null;
    this.view.renderMessages(chat, this.model.getCachedMessages(chat));
    return null;
  }
}
