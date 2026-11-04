-- Lore: what Celestia knows about people and the server, written by members with /lore.
-- Replaces the static CELESTIA_SERVER_CONTEXT secret over time.

-- One note per member per server. Members write their own, and Manage Server can write anyone's.
CREATE TABLE lore_member (
	guild_id TEXT NOT NULL,
	user_id TEXT NOT NULL,
	display_name TEXT NOT NULL,  -- name at the time of writing, used when the person is not online
	note TEXT NOT NULL,
	updated_by TEXT NOT NULL,
	updated_at INTEGER NOT NULL, -- ms since epoch
	PRIMARY KEY (guild_id, user_id)
);

-- Server-wide facts (inside jokes, events), written by Manage Server.
CREATE TABLE lore_server (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	guild_id TEXT NOT NULL,
	note TEXT NOT NULL,
	created_by TEXT NOT NULL,
	created_at INTEGER NOT NULL
);
CREATE INDEX lore_server_by_guild ON lore_server (guild_id, id);
