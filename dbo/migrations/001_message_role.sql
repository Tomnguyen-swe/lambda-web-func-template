-- Existing databases only. Older messages are assumed to be user-authored.
ALTER TABLE messages ADD COLUMN role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'assistant'));

DROP VIEW IF EXISTS vw_messages;
CREATE VIEW IF NOT EXISTS vw_messages AS
SELECT m.id, m.message, m.role, m.chat_id, c.user_id, m.date_created, m.date_updated
FROM messages AS m
INNER JOIN vw_chats AS c ON c.id = m.chat_id
WHERE m.date_deleted IS NULL;
