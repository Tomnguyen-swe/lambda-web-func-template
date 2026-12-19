const get = id => document.getElementById(id);
const prompt = get('prompt');
const thread = get('thread');
const mobile = matchMedia('(max-width:760px)');
const chats = [];
let current = null;

const examples = {
  write: ['Write a haiku about a cat working from home.',
    'Four paws on the keys\nI send a very long G\nThen I take a nap.'],
  ideas: ['Suggest five names for a mischievous orange kitten.',
    'Marmalade — sweet, sticky, and somehow on every surface.\n\nCrouton — small, crunchy, and in your salad.\n\nSherbet — for a kitten with a soft side.\n\nPaprika — a little spicy.\n\nDennis — because the neighbors will hear you shouting it.'],
  code: ['Show me how to draw a cat in JavaScript.',
    'Here’s a tiny terminal cat. Paste this into your JavaScript console.\n\nconsole.log(String.raw` /\\_/\\\n( o.o )\n > ^ <`);\n\nString.raw keeps the backslashes in the ears.'],
};

function sidebar(open, animate = true) {
  if (!open && get('account').matches(':popover-open')) get('account').hidePopover();
  document.body.classList.toggle('animate-sidebar', animate);
  document.body.classList.toggle('closed', !open);
  get('sidebar').inert = !open;
  get('shade').inert = !open;
  document.querySelector('main').inert = mobile.matches && open;
}
sidebar(!mobile.matches, false);
mobile.onchange = () => sidebar(!mobile.matches, false);
get('expand').onclick = () => { sidebar(true); get('search').focus({ preventScroll: true }); };
get('collapse').onclick = get('shade').onclick = () => sidebar(false);
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && mobile.matches && !get('account').matches(':popover-open')) sidebar(false);
});
get('theme').onclick = () => {
  const dark = document.documentElement.classList.toggle('dark');
  get('theme').textContent = dark ? 'Light mode' : 'Dark mode';
  get('account').hidePopover();
};

function historyList() {
  const query = get('search').value.trim().toLowerCase();
  const list = get('history');
  list.replaceChildren();
  for (const chat of chats) {
    if (!chat.messages.some(message => message.text.toLowerCase().includes(query))) continue;
    const item = document.createElement('div');
    item.className = 'item';
    const link = document.createElement('button');
    link.textContent = link.title = chat.title;
    link.setAttribute('aria-current', String(current === chat));
    link.onclick = () => openChat(chat);
    const remove = document.createElement('button');
    remove.className = 'remove';
    remove.textContent = '×';
    remove.setAttribute('aria-label', 'Delete ' + chat.title);
    remove.onclick = () => {
      if (!confirm('Delete this chat?')) return;
      chats.splice(chats.indexOf(chat), 1);
      if (chat === current) openChat(null);
      else historyList();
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

function renderMessage({ role, text }) {
  const article = document.createElement('article');
  article.className = role;
  article.setAttribute('aria-label', role === 'user' ? 'You' : 'CatGPT demo');
  const message = document.createElement('p');
  message.textContent = text;
  if (role === 'assistant') {
    article.innerHTML = '<img src="/tabby.svg" width="28" alt="">';
    const copy = document.createElement('button');
    copy.setAttribute('aria-label', 'Copy reply');
    const icon = '<svg aria-hidden="true"><use href="#copy"/></svg>';
    copy.innerHTML = icon;
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(text);
        copy.textContent = 'Copied';
      } catch {
        copy.textContent = 'Select the text to copy it';
      }
      setTimeout(() => { copy.innerHTML = icon; }, 1800);
    };
    article.append(message, copy);
  } else {
    article.append(message);
  }
  thread.append(article);
}

function resize() {
  prompt.style.height = 'auto';
  prompt.style.height = prompt.scrollHeight + 'px';
  get('send').disabled = !prompt.value.trim();
}

function openChat(chat) {
  current = chat;
  if (!open && get('account').matches(':popover-open')) get('account').hidePopover();
  document.body.classList.toggle('active', Boolean(chat));
  get('title').textContent = chat?.title ?? 'New chat';
  thread.replaceChildren();
  chat?.messages.forEach(renderMessage);
  get('search').value = prompt.value = '';
  if (mobile.matches) sidebar(false);
  historyList();
  resize();
  thread.scrollTop = thread.scrollHeight;
  prompt.focus();
}

get('new').onclick = get('compose').onclick = () => openChat(null);
get('search').oninput = historyList;
prompt.oninput = resize;
prompt.onkeydown = event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    get('composer').requestSubmit();
  }
};
for (const button of document.querySelectorAll('[data-example]')) {
  button.onclick = () => {
    prompt.value = examples[button.dataset.example][0];
    resize();
    prompt.focus();
  };
}

get('composer').onsubmit = event => {
  event.preventDefault();
  const text = prompt.value.trim();
  if (!text) return;
  const chat = current ?? { title: text.replace(/\s+/g, ' ').slice(0, 64), messages: [] };
  if (current) chats.splice(chats.indexOf(current), 1);
  chats.unshift(chat);
  const example = Object.values(examples).find(([question]) => question === text);
  const reply = example?.[1] ?? 'This demo can only answer the three starter prompts. Start a new chat and choose an example to try one.';
  chat.messages.push({ role: 'user', text }, { role: 'assistant', text: reply });
  openChat(chat);
};

historyList();

async function loadDisplayName() {
  try {
    const response = await fetch('/api/v1/auth/me');
    if (!response.ok) return;
    const { name } = await response.json();
    get('display-name').textContent = name;
    get('avatar').setAttribute('aria-label', 'Account menu for ' + name);
  } catch {
    // Keep the profile menu usable if Cognito is unavailable.
  }
}
loadDisplayName();
