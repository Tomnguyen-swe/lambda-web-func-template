import { ChatModel } from "./src/chats/model.js";
import { ChatView } from "./src/chats/view.js";
import { ChatController } from "./src/chats/controller.js";
import { MessageModel } from "./src/messages/model.js";
import { MessageView } from "./src/messages/view.js";
import { MessageController } from "./src/messages/controller.js";
import { AccountModel } from "./src/account/model.js";
import { AccountView } from "./src/account/view.js";
import { AccountController } from "./src/account/controller.js";

const chats = new ChatController(new ChatModel(), new ChatView());
const threads = new MessageModel();
const threadView = new MessageView();
const messages = new MessageController(threads, threadView);

// Keep selection stable while a send or sidebar action is in flight.
let pending = false;
let restorePending = false;

function chatId() {
  return location.pathname.split('/')[2] || null;
}

function navigate(chat, replace = false) {
  const path = chat ? '/c/' + chat.id : '/';
  if (restorePending || location.pathname === path) return;
  if (replace) history.replaceState(null, '', path);
  else history.pushState(null, '', path);
}

function restoreLocation() {
  if (pending) {
    restorePending = true;
    return;
  }
  run(() => chats.restoreChat(chatId()));
}

window.addEventListener('popstate', restoreLocation);

async function run(action) {
  if (pending) return;
  pending = true;
  document.getElementById('request-error').textContent = '';
  threadView.renderBusyState(true);
  try {
    await action();
  } finally {
    pending = false;
    threadView.renderBusyState(false);
    if (restorePending) {
      restorePending = false;
      restoreLocation();
    }
  }
}

chats.initializeChats({
  initialId: chatId(),
  navigate,
  run,
  onRename: chat => threadView.renderChatTitle(chat),
  onSelect: (chat) => messages.openMessages(chat),
  threads,
});

messages.initializeMessages({ run, getOrCreateChat: (title) => chats.getOrCreateChat(title) });

new AccountController(new AccountModel(), new AccountView()).initializeAccount();
