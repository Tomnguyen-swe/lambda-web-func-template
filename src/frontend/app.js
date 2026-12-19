import { ChatModel } from './src/chats/model.js';
import { ChatView } from './src/chats/view.js';
import { ChatController } from './src/chats/controller.js';
import { AccountModel } from './src/account/model.js';
import { AccountView } from './src/account/view.js';
import { AccountController } from './src/account/controller.js';

new ChatController(new ChatModel(), new ChatView()).start();
new AccountController(new AccountModel(), new AccountView()).start();
