/**
 * Game knowledge lookup: finds wiki excerpts (imported by scripts/wiki-sync.ts, migration
 * 0003) relevant to a message, so Celestia answers Strinova questions from real data.
 * Ordinary chat does not trigger a lookup, which keeps prompts small.
 */

export interface WikiHit {
	title: string;
	section: string;
	body: string;
	url: string;
}

export interface WikiStore {
	titles(): Promise<string[]>;
	/**
	 * BM25-ranked chunks matching an FTS5 query, optionally only from the given pages.
	 * "Update History" sections are left out unless `withHistory`: they repeat every skill
	 * word and would crowd out the current numbers.
	 */
	search(match: string, titles: readonly string[] | null, limit: number, withHistory?: boolean): Promise<WikiHit[]>;
}

export const MAX_HITS = 4;
const MAX_EXCERPT_CHARS = 1100; // above the chunk size, so excerpts are not cut in practice
const MAX_KNOWLEDGE_CHARS = 5000;
const HISTORY_SECTION = "Update History";

/** Questions about changes over time, where the update history is the answer. */
const CHANGE_WORDS = /\b(patch(es)?|updates?|updated|buff(ed|s)?|nerf(ed|s)?|changes?|changed|rework(ed)?|history|season|recently|new)\b/i;
const MAX_TERMS = 10;

/** Words that point at a game question even without a page name. */
const GAME_WORDS =
	/\b(skills?|abilit(y|ies)|ult(imate)?|passive|tactical|active skill|weapons?|guns?|damage|dmg|cooldowns?|cd|maps?|modes?|season|patch|buff(ed)?|nerf(ed)?|characters?|agents?|strinova|ranked|armor|heal(ing)?|loadout|awakening|demolition|outbreak|escort|team arena|stats?)\b/i;

/** "Celestia" is a page but also the bot's own name, said in almost every message to her. */
const OWN_NAME = "celestia";
const OWN_PAGE = "Celestia";
/** Messages are addressed to her, so "your ult" means Celestia's ult. */
const SECOND_PERSON = /\b(you|your|yours|yourself|u|ur)\b/i;

/**
 * Player shorthand mapped to the wiki's words: FTS5 matches whole (stemmed) words, so "ult"
 * would never find "Ultimate". Skill words also pull in "skill", which favours Skills sections.
 */
const SYNONYMS: Record<string, string[]> = {
	ult: ["ultimate", "skill"],
	ulti: ["ultimate", "skill"],
	ultimate: ["skill"],
	tac: ["tactical", "skill"],
	tactical: ["skill"],
	passive: ["skill"],
	active: ["skill"],
	cd: ["cooldown"],
	dmg: ["damage"],
	hp: ["health"],
	ammo: ["magazine"],
	mag: ["magazine"],
	smg: ["submachine"],
	ar: ["assault", "rifle"],
	sniper: ["sniper", "rifle"],
};

const STOP_WORDS = new Set(
	"the and for are but not you your what whats how does did can with that this have has her his its was were who why when which about from into tell me give know there their they them than then just like does".split(" "),
);

export class D1WikiStore implements WikiStore {
	private readonly db: D1Database;

	constructor(db: D1Database) {
		this.db = db;
	}

	async titles(): Promise<string[]> {
		const { results } = await this.db.prepare("SELECT title FROM wiki_page").all<{ title: string }>();
		return results.map((r) => r.title);
	}

	async search(match: string, titles: readonly string[] | null, limit: number, withHistory = false): Promise<WikiHit[]> {
		const pages = titles?.length ? ` AND title IN (${titles.map(() => "?").join(", ")})` : "";
		const filter = withHistory ? pages : `${pages} AND section != '${HISTORY_SECTION}'`;
		const { results } = await this.db
			.prepare(
				// Title matches weigh most, then section names, then body text.
				`SELECT title, section, body, url FROM wiki_fts WHERE wiki_fts MATCH ?${filter}
				ORDER BY bm25(wiki_fts, 10.0, 4.0, 1.0) LIMIT ?`,
			)
			.bind(match, ...(titles ?? []), limit)
			.all<WikiHit>();
		return results;
	}
}

function escapeRegExp(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Page titles named in the message (whole words, case-insensitive), longest first, at most 3. */
export function mentionedTitles(message: string, titles: readonly string[]): string[] {
	const found = titles.filter(
		(title) => title.length >= 3 && !title.includes("/") && new RegExp(`(^|\\W)${escapeRegExp(title)}($|\\W)`, "i").test(message),
	);
	return found.sort((a, b) => b.length - a.length).slice(0, 3);
}

/** An FTS5 query: the message's meaningful words, each quoted (so no FTS syntax gets through), ORed. */
export function ftsQuery(message: string): string | null {
	const raw = message.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [];
	const words = [
		...new Set(raw.flatMap((w) => [...(w.length >= 3 || SYNONYMS[w] ? [w] : []), ...(SYNONYMS[w] ?? [])])),
	]
		.filter((w) => !STOP_WORDS.has(w))
		.slice(0, MAX_TERMS);
	return words.length ? words.map((w) => `"${w}"`).join(" OR ") : null;
}

/** Whether to look anything up, and in which pages. `always` is for /wiki. */
export function planLookup(
	message: string,
	titles: readonly string[],
	always = false,
): { pages: string[] } | null {
	const named = mentionedTitles(message, titles);
	const gameWords = GAME_WORDS.test(message);
	const aboutHerself = gameWords && SECOND_PERSON.test(message) && titles.includes(OWN_PAGE) && !named.includes(OWN_PAGE);
	const pages = always || gameWords ? (aboutHerself ? [OWN_PAGE, ...named] : named) : named.filter((t) => t.toLowerCase() !== OWN_NAME);
	if (!always && !gameWords && pages.length === 0) return null;
	// Damage tables live on "<Character>/damage" pages.
	const withDamage = /\b(damage|dmg)\b/i.test(message)
		? pages.flatMap((t) => (titles.includes(`${t}/damage`) ? [t, `${t}/damage`] : [t]))
		: pages;
	return { pages: withDamage };
}

/** Named pages grouped by subject: "Lawine" and "Lawine/damage" belong together. */
export function pageGroups(pages: readonly string[]): string[][] {
	const groups = new Map<string, string[]>();
	for (const page of pages) {
		const subject = page.replace(/\/damage$/, "");
		groups.set(subject, [...(groups.get(subject) ?? []), page]);
	}
	return [...groups.values()];
}

/**
 * Best excerpts: from the named pages first, topped up from the whole wiki. When several
 * subjects are named ("Lawine vs Bai Mo"), each gets its share of the hits, so one page
 * cannot take them all and leave the comparison one-sided.
 */
export async function findExcerpts(store: WikiStore, message: string, plan: { pages: string[] }): Promise<WikiHit[]> {
	const match = ftsQuery(message);
	if (!match) return [];
	const withHistory = CHANGE_WORDS.test(message);
	const groups = pageGroups(plan.pages);
	const share = Math.max(1, Math.floor(MAX_HITS / Math.max(1, groups.length)));
	const perGroup = await Promise.all(groups.map((pages) => store.search(match, pages, share, withHistory)));
	const hits = perGroup.flat().slice(0, MAX_HITS);
	if (hits.length < MAX_HITS) {
		const more = await store.search(match, null, MAX_HITS, withHistory);
		for (const hit of more) {
			if (hits.length >= MAX_HITS) break;
			if (!hits.some((h) => h.title === hit.title && h.body === hit.body)) hits.push(hit);
		}
	}
	return hits;
}

/** The system message carrying the excerpts, or null when there are none. */
export function knowledgeContext(hits: readonly WikiHit[]): string | null {
	if (hits.length === 0) return null;
	const header = [
		"Strinova wiki excerpts (from strinova.org, CC BY-SA 4.0) for this message.",
		"Use them for facts about the game (characters, skills, weapons, maps, modes, numbers).",
		"If the answer is not in them, say you are not sure instead of guessing. Stay in character.",
	].join(" ");
	const parts = hits.map((h) => {
		const body = h.body.length > MAX_EXCERPT_CHARS ? `${h.body.slice(0, MAX_EXCERPT_CHARS - 1)}…` : h.body;
		return `[${h.title} — ${h.section}]\n${body}`;
	});
	const text = [header, ...parts].join("\n\n");
	return text.length <= MAX_KNOWLEDGE_CHARS ? text : `${text.slice(0, MAX_KNOWLEDGE_CHARS - 1)}…`;
}

/** Distinct source pages, for a "Source:" line under /wiki answers. */
export function sources(hits: readonly WikiHit[], max = 2): { title: string; url: string }[] {
	const seen = new Map<string, string>();
	for (const hit of hits) if (!seen.has(hit.title) && seen.size < max) seen.set(hit.title, hit.url);
	return [...seen].map(([title, url]) => ({ title, url }));
}
