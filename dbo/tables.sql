-- SQLite / Cloudflare D1. Supply UUIDs as text and use the Cognito sub for user_id.
-- Store UTC timestamps as YYYY-MM-DD HH:MM:SS, matching CURRENT_TIMESTAMP.
CREATE TABLE IF NOT EXISTS chats (
    id TEXT NOT NULL PRIMARY KEY,
    name TEXT DEFAULT NULL,
    user_id TEXT NOT NULL,
    date_created DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    date_updated DATETIME,
    date_deleted DATETIME
);

CREATE TABLE IF NOT EXISTS messages (
    id TEXT NOT NULL PRIMARY KEY,
    message TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'assistant')),
    chat_id TEXT NOT NULL REFERENCES chats(id),
    date_created DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    date_updated DATETIME,
    date_deleted DATETIME
);

CREATE INDEX IF NOT EXISTS chats_user_created ON chats (user_id, date_created);
CREATE INDEX IF NOT EXISTS messages_chat_created ON messages (chat_id, date_created);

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
