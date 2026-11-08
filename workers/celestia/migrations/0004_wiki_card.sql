-- Character profile cards for /card, extracted from each character page's infobox, skill
-- boxes and weapon box by scripts/wiki-sync.ts (strinova.org wiki, CC BY-SA 4.0).

CREATE TABLE wiki_card (
	title TEXT PRIMARY KEY,      -- the wiki page title, same as wiki_page.title
	card TEXT NOT NULL           -- JSON: CharacterCard from src/wikiText.ts
);
