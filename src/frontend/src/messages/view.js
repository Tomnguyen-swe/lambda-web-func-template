import { attempt } from '../lib/https.js';

const get = id => document.getElementById(id);

export class MessageView {
  #prompt = get('prompt');
  #thread = get('thread');

  bind({ submit, chooseExample }) {
    this.#prompt.oninput = () => this.resize();
    this.#prompt.onkeydown = event => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        get('composer').requestSubmit();
      }
    };
    for (const button of document.querySelectorAll('[data-example]')) {
      button.onclick = () => {
        chooseExample(button.dataset.example);
      };
    }
    get('composer').onsubmit = event => {
      event.preventDefault();
      if (this.#prompt.value.trim()) submit(this.#prompt.value);
    };
  }

  setPrompt(text) {
    this.#prompt.value = text;
    this.resize();
    this.#prompt.focus();
  }

  setBusy(busy) {
    this.#prompt.readOnly = busy;
    get('suggestions').inert = busy;
    get('composer').setAttribute('aria-busy', String(busy));
    this.resize();
  }

  error(text) {
    get('request-error').textContent = text;
  }

  showTitle(chat) {
    get('title').textContent = chat?.name ?? 'New chat';
  }

  renderMessage({ role, message: text }) {
    const article = document.createElement('article');
    article.className = role;
    article.setAttribute('aria-label', role === 'user' ? 'You' : 'CatGPT');
    const message = document.createElement('p');
    message.textContent = text;
    if (role === 'assistant') {
      article.innerHTML = '<img src="/tabby.svg" width="28" alt="">';
      const copy = document.createElement('button');
      copy.setAttribute('aria-label', 'Copy reply');
      const icon = '<svg aria-hidden="true"><use href="#copy"/></svg>';
      copy.innerHTML = icon;
      copy.onclick = async () => {
        const [, error] = await attempt(() => navigator.clipboard.writeText(message.textContent));
        copy.textContent = error ? 'Select the text to copy it' : 'Copied';
        setTimeout(() => { copy.innerHTML = icon; }, 1800);
      };
      article.append(message, copy);
    } else {
      article.append(message);
    }
    this.#thread.append(article);
    return message;
  }

  updateReply(reply, element) {
    if (!element) element = this.renderMessage(reply);
    else element.textContent = reply.message;
    this.#thread.scrollTop = this.#thread.scrollHeight;
    return element;
  }

  resize() {
    this.#prompt.style.height = 'auto';
    this.#prompt.style.height = this.#prompt.scrollHeight + 'px';
    get('send').disabled = this.#prompt.readOnly || !this.#prompt.value.trim();
  }

  renderThread(chat, messages) {
    document.body.classList.toggle('active', messages.length > 0);
    this.showTitle(chat);
    this.#thread.replaceChildren();
    messages.forEach(message => this.renderMessage(message));
    this.#prompt.value = '';
    this.resize();
    this.#thread.scrollTop = this.#thread.scrollHeight;
    this.#prompt.focus();
  }
}
