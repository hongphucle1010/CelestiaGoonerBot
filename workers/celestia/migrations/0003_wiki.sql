-- Strinova game knowledge, copied from https://strinova.org/wiki/ (CC BY-SA 4.0) by
-- scripts/wiki-sync.ts. Only pages whose revision changed are re-imported.

CREATE TABLE wiki_page (
	title TEXT PRIMARY KEY,
	revid INTEGER NOT NULL,
	url TEXT NOT NULL,
	synced_at INTEGER NOT NULL   -- ms since epoch
);

-- One row per section (or part of a long section). Full-text searchable with BM25 ranking.
CREATE VIRTUAL TABLE wiki_fts USING fts5(
	title,
	section,
	body,
	url UNINDEXED,
	tokenize = 'porter unicode61 remove_diacritics 2'
);
