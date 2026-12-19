-- Replace only the name column, keeping the parent table and its foreign keys intact.
ALTER TABLE chats ADD COLUMN nullable_name TEXT;
UPDATE chats SET nullable_name = name;
DROP VIEW vw_messages;
DROP VIEW vw_chats;
ALTER TABLE chats DROP COLUMN name;
ALTER TABLE chats RENAME COLUMN nullable_name TO name;

CREATE VIEW IF NOT EXISTS vw_chats AS
SELECT id, name, user_id, date_created, date_updated
FROM chats
WHERE date_deleted IS NULL;

-- Joining the active chats also hides messages from soft-deleted chats.
CREATE VIEW IF NOT EXISTS vw_messages AS
SELECT m.id, m.message, m.role, m.chat_id, c.user_id, m.date_created, m.date_updated
FROM messages AS m
INNER JOIN vw_chats AS c ON c.id = m.chat_id
WHERE m.date_deleted IS NULL;
