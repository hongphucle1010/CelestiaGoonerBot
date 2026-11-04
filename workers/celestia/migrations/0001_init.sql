-- Conversation history: the last few turns per (server, user), so Celestia remembers context.
CREATE TABLE history (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	scope_id TEXT NOT NULL,      -- guild id, or 'dm'
	user_id TEXT NOT NULL,
	role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
	content TEXT NOT NULL,
	created_at INTEGER NOT NULL  -- ms since epoch
);
CREATE INDEX history_by_caller ON history (scope_id, user_id, id);
CREATE INDEX history_by_age ON history (created_at);

-- DeepSeek calls per UTC day, for the daily cost cap.
CREATE TABLE ai_usage (
	day TEXT PRIMARY KEY,        -- YYYY-MM-DD (UTC)
	calls INTEGER NOT NULL
);
