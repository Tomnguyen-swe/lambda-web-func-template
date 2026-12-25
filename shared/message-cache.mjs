export const messageLimit = 30;
export const messageKey = (userId, chatId) => `messages:v2:${userId}:${chatId}`;

// Both writers use D1's ordering, including ties within a second.
export const returningMessage = `RETURNING id, message, role, chat_id, date_created, date_updated,
  CAST(rowid AS TEXT) AS cursor_rowid,
  (SELECT prior.id FROM messages prior
   WHERE prior.chat_id = messages.chat_id AND prior.date_deleted IS NULL
     AND (prior.date_created, prior.rowid) < (messages.date_created, messages.rowid)
   ORDER BY prior.date_created DESC, prior.rowid DESC LIMIT 1) AS previous_id`;
