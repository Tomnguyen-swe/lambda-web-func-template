import { https } from '../lib/https.js';

export class AccountModel {
  loadProfile() {
    return https('/api/v1/auth/me');
  }
}
