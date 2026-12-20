import { https } from '../lib/https.js';

export class AccountModel {
  getProfile() {
    return https('/api/v1/auth/me');
  }
}
