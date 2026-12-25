import { pageButton } from '../lib/pagination.js';
import { chatTitle } from '../chats/title.js';
import { translateMeows } from '../lib/translate.js';
import { attempt } from '../lib/https.js';

const get = id => document.getElementById(id);
const nearBottom = thread => thread.scrollHeight - thread.scrollTop - thread.clientHeight < 48;

export class MessageView {
  #more;
  #prompt = get('prompt');
  #thread = get('thread');

  bindMessageEvents({ submit, chooseExample }) {
    // Only a user gesture should dismiss the keyboard, never a streamed reply.
    let start;
    this.#thread.addEventListener('touchstart', event => {
      start = event.touches.length === 1 && document.activeElement === this.#prompt &&
        matchMedia('(max-width:760px)').matches ? event.touches[0] : null;
    }, { passive: true });
    this.#thread.addEventListener('touchmove', event => {
      if (!start || event.touches.length !== 1) return;
      const touch = event.touches[0];
      const dy = start.clientY - touch.clientY;
      const dx = Math.abs(touch.clientX - start.clientX);
      if (Math.max(dx, Math.abs(dy)) < 8) return;
      start = null;
      if (dy > dx) this.#prompt.blur();
    }, { passive: true });

    const latest = get('scroll-latest');
    const updateArrow = () => { latest.hidden = nearBottom(this.#thread); };
    this.#thread.addEventListener('scroll', updateArrow, { passive: true });
    new ResizeObserver(updateArrow).observe(this.#thread);
    latest.onclick = () => {
      this.#thread.scrollTop = this.#thread.scrollHeight;
      updateArrow();
    };
    this.#prompt.oninput = () => this.#renderSendButton();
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

  renderPrompt(text) {
    this.#prompt.value = text;
    this.#renderSendButton();
    this.#prompt.focus();
  }

  renderBusyState(busy) {
    this.#prompt.readOnly = busy;
    get('suggestions').inert = busy;
    get('composer').setAttribute('aria-busy', String(busy));
    this.#renderSendButton();
  }

  renderError(text) {
    get('request-error').textContent = text;
  }

  renderChatTitle(chat) {
    get('title').textContent = chatTitle(chat);
  }

  renderMessage({ role, message: text }, target = this.#thread) {
    const article = document.createElement('article');
    article.className = role;
    article.setAttribute('aria-label', role === 'user' ? 'You' : 'CatGPT');
    const message = document.createElement('p');
    message.textContent = text;
    if (role === 'assistant') {
      article.innerHTML = '<img src="/public/tabby.svg" width="28" alt="">';
      const copy = document.createElement('button');
      copy.setAttribute('aria-label', 'Copy reply');
      const icon = '<svg aria-hidden="true"><use href="#copy"/></svg>';
      copy.innerHTML = icon;
      copy.onclick = async () => {
        const [, error] = await attempt(() => navigator.clipboard.writeText(message.textContent));
        copy.textContent = error ? 'Select the text to copy it' : 'Copied';
        setTimeout(() => { copy.innerHTML = icon; }, 1800);
      };
      const actions = document.createElement('div');
      actions.className = 'reply-actions';
      const translate = document.createElement('button');
      translate.type = 'button';
      translate.textContent = 'Translate';
      translate.title = 'A playful translation from cat to English';
      let original;
      translate.onclick = () => {
        if (original === undefined) {
          original = message.textContent;
          message.textContent = translateMeows(original);
          translate.textContent = 'Show original';
        } else {
          message.textContent = original;
          original = undefined;
          translate.textContent = 'Translate';
        }
        translate.scrollIntoView({ block: 'nearest' });
      };
      actions.append(copy, translate);
      article.append(message, actions);
    } else {
      article.append(message);
    }
    target.append(article);
    return message;
  }

  renderReplyStream() {
    const thread = this.#thread;
    const element = this.renderMessage({ role: 'assistant', message: '' });
    const article = element.parentElement;
    const output = document.createTextNode('');
    element.append(output);
    article.setAttribute('aria-busy', 'true');
    thread.scrollTop = thread.scrollHeight;
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    let text = '';
    let shown = 0;
    let frame = null;
    let last = performance.now();
    let finished = false;

    // Smooth out bursts while keeping the visible text close to the network stream.
    function paint(now) {
      frame = null;
      if (!article.isConnected) return;
      const follow = nearBottom(thread);
      const remaining = text.length - shown;
      const elapsed = Math.max(0, now - last);
      const rate = Math.max(0.065, remaining / 100);
      const count = reducedMotion.matches ? remaining : Math.floor(elapsed * rate);
      if (count > 0) {
        const start = shown;
        shown = Math.min(text.length, shown + count);
        // Avoid splitting a Unicode surrogate pair between frames.
        if (shown < text.length && /[\uDC00-\uDFFF]/.test(text[shown])) shown++;
        output.appendData(text.slice(start, shown));
        last = now;
      }
      if (shown < text.length) frame = requestAnimationFrame(paint);
      else if (finished) {
        if (text) article.removeAttribute('aria-busy');
        else article.remove();
      }
      if (follow) thread.scrollTop = thread.scrollHeight;
    }

    return {
      update(value) {
        text = value;
        if (frame === null) {
          last = performance.now();
          frame = requestAnimationFrame(paint);
        }
      },
      finish() {
        finished = true;
        if (frame === null) paint(performance.now());
      },
    };
  }

  #renderSendButton() {
    get('send').disabled = this.#prompt.readOnly || !this.#prompt.value.trim();
  }

  #renderOlderButton(loadOlder) {
    this.#more?.disconnect();
    this.#more?.button.remove();
    this.#more = loadOlder && pageButton(this.#thread, 'Load older messages', loadOlder);
    if (this.#more) this.#thread.prepend(this.#more.button);
  }

  prependMessages(messages, loadOlder) {
    const anchor = this.#thread.querySelector('article');
    const top = anchor.getBoundingClientRect().top;
    const fragment = document.createDocumentFragment();
    messages.forEach(message => this.renderMessage(message, fragment));
    this.#thread.prepend(fragment);
    this.#renderOlderButton(loadOlder);
    this.#thread.scrollTop += anchor.getBoundingClientRect().top - top;
  }

  renderMessages(chat, messages, loadOlder) {
    get('scroll-latest').hidden = true;
    document.body.classList.toggle('active', messages.length > 0);
    this.renderChatTitle(chat);
    this.#thread.replaceChildren();
    messages.forEach(message => this.renderMessage(message));
    this.#renderOlderButton(loadOlder);
    this.#prompt.value = '';
    this.#renderSendButton();
    this.#thread.scrollTop = this.#thread.scrollHeight;
    this.#prompt.focus();
  }
}
