const examples = {
  write: ['Write a haiku about a cat working from home.',
    'Four paws on the keys\nI send a very long G\nThen I take a nap.'],
  ideas: ['Suggest five names for a mischievous orange kitten.',
    'Marmalade — sweet, sticky, and somehow on every surface.\n\nCrouton — small, crunchy, and in your salad.\n\nSherbet — for a kitten with a soft side.\n\nPaprika — a little spicy.\n\nDennis — because the neighbors will hear you shouting it.'],
  code: ['Show me how to draw a cat in JavaScript.',
    'Here’s a tiny terminal cat. Paste this into your JavaScript console.\n\nconsole.log(String.raw` /\\_/\\\n( o.o )\n > ^ <`);\n\nString.raw keeps the backslashes in the ears.'],
};

export class ChatModel {
  #chats = [];
  #current = null;

  get current() {
    return this.#current;
  }

  select(chat) {
    this.#current = chat;
  }

  examplePrompt(key) {
    return examples[key][0];
  }

  search(query) {
    const term = query.trim().toLowerCase();
    return this.#chats.filter(chat => chat.messages.some(message =>
      message.text.toLowerCase().includes(term)));
  }

  remove(chat) {
    const index = this.#chats.indexOf(chat);
    if (index !== -1) this.#chats.splice(index, 1);
    if (this.#current === chat) this.#current = null;
  }

  send(input) {
    const text = input.trim();
    if (!text) return;
    const chat = this.#current ?? { title: text.replace(/\s+/g, ' ').slice(0, 64), messages: [] };
    if (this.#current) this.remove(this.#current);
    this.#chats.unshift(chat);
    const example = Object.values(examples).find(([question]) => question === text);
    const reply = example?.[1] ?? 'This demo can only answer the three starter prompts. Start a new chat and choose an example to try one.';
    chat.messages.push({ role: 'user', text }, { role: 'assistant', text: reply });
    this.#current = chat;
  }
}
