-- Strinova player cards for /player: what each member says about their own account (IGN,
-- rank, SP, mains). Self-reported, one per member per server; nothing is read from the game.

CREATE TABLE player_profile (
	guild_id TEXT NOT NULL,
	user_id TEXT NOT NULL,
	display_name TEXT NOT NULL,  -- Discord name when last updated, for the leaderboard
	ign TEXT NOT NULL,
	uid TEXT,                    -- in-game UID, as typed
	rank TEXT,                   -- one of RANKS in src/player.ts, e.g. "Quark II"
	sp INTEGER,                  -- Strinovium Points within the rank
	mains TEXT,                  -- up to 3 character names, comma-separated
	art TEXT,                    -- character whose picture the card shows; null = first main
	region TEXT,
	note TEXT,
	updated_at INTEGER NOT NULL, -- ms since epoch
	PRIMARY KEY (guild_id, user_id)
);
