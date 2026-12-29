/**
 * Turns a rendered strinova.org wiki page (MediaWiki `action=parse` HTML) into plain-text
 * chunks for full-text search. Pure functions with no imports, so both the Worker tests and
 * the Node sync script (scripts/wiki-sync.ts) can load this file.
 */

export const WIKI_BASE = "https://strinova.org/wiki/";
/** Small enough that a whole chunk fits in the prompt without being cut. */
export const MAX_CHUNK_CHARS = 1000;

/** Sections that are pictures, audio or navigation rather than facts. */
const SKIPPED_SECTIONS = new Set(["gallery", "gallery/skins", "skins", "audio", "references", "navigation", "see also"]);

export interface WikiChunk {
	section: string;
	body: string;
}

/** Subpage folders that hold facts players ask about: gacha banners and seasons. */
const SYNCED_FOLDERS = ["Gacha/", "Seasons/"];

/**
 * Main articles, their damage tables, gacha banners and seasons. Translations
 * ("Celestia/ru"), galleries, audio and stories are left out.
 */
export function shouldSync(title: string): boolean {
	if (!title.includes("/")) return true;
	if (title.endsWith("/damage")) return true;
	return SYNCED_FOLDERS.some((folder) => title.startsWith(folder) && !/\/[a-z]{2}(-[a-z]+)?$/.test(title));
}

export function pageUrl(title: string): string {
	return WIKI_BASE + encodeURIComponent(title.replace(/ /g, "_")).replace(/%2F/g, "/");
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };

function decodeEntities(text: string): string {
	return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
		const lower = code.toLowerCase();
		if (lower.startsWith("#x")) return String.fromCodePoint(parseInt(lower.slice(2), 16));
		if (lower.startsWith("#")) return String.fromCodePoint(parseInt(lower.slice(1), 10));
		return ENTITIES[lower] ?? match;
	});
}

const HEADING = "\u0000H";

const TAB_BUTTONS = /<div class="tab-button-container[^"]*" data-group="([^"]+)"[^>]*>((?:\s*<div class="tab-button[^"]*"[^>]*>[^<]*<\/div>)*)\s*<\/div>/gi;
const TAB_OPENINGS = /<div class="tab-panel-container[^"]*" data-group="([^"]+)"[^>]*>|<div class="tab-panel(?:"| [^"]*")[^>]*>/gi;

/**
 * Tabbed content (e.g. a skill's Demolition / Outbreak / Other details) keeps its labels:
 * each panel gets "Label:" from its group's buttons, in order. Groups can nest, so open
 * groups are kept on a stack and an exhausted group falls back to the one around it.
 */
function labelTabs(html: string): string {
	const labels = new Map<string, string[]>();
	const withoutButtons = html.replace(TAB_BUTTONS, (_m, group: string, buttons: string) => {
		labels.set(group, [...buttons.matchAll(/>([^<]*)<\/div>/g)].map((b) => b[1].trim()));
		return "";
	});
	const stack: string[][] = [];
	return withoutButtons.replace(TAB_OPENINGS, (match, group: string | undefined) => {
		if (group !== undefined) {
			stack.push([...(labels.get(group) ?? [])]);
			return match;
		}
		while (stack.length && stack[stack.length - 1].length === 0) stack.pop();
		const label = stack.length ? stack[stack.length - 1].shift() : undefined;
		return label ? `${match}\n${label}:\n` : match;
	});
}

const NAVBOX_OPENING = /<div\b[^>]*\bclass="(?:[^"]* )?navbox(?: [^"]*)?"[^>]*>/gi;

/**
 * Drops navigation boxes (the list of every character at the bottom of each page): they
 * name all characters, so they matched every comparison question and crowded out the
 * real facts. They nest divs, so each is cut at its balanced closing tag.
 */
export function removeNavboxes(html: string): string {
	let out = "";
	let from = 0;
	for (const match of html.matchAll(NAVBOX_OPENING)) {
		if (match.index < from) continue; // inside a navbox already removed
		out += html.slice(from, match.index);
		const tags = /<div\b[^>]*>|<\/div>/gi;
		tags.lastIndex = match.index + match[0].length;
		let depth = 1;
		let tag: RegExpExecArray | null;
		while (depth > 0 && (tag = tags.exec(html))) depth += tag[0].startsWith("</") ? -1 : 1;
		from = depth === 0 ? tags.lastIndex : html.length;
	}
	return out + html.slice(from);
}

/** Plain text with heading markers (`\0H2 Title`, `\0H3 Title`) on their own lines. */
export function htmlToText(html: string): string {
	let text = labelTabs(removeNavboxes(html.replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, "")))
		.replace(/<sup[^>]*class="[^"]*reference[^"]*"[^>]*>[\s\S]*?<\/sup>/gi, "")
		.replace(/<span[^>]*class="[^"]*mw-editsection[^"]*"[^>]*>[\s\S]*?<\/span>/gi, "")
		.replace(/<ul[^>]*class="[^"]*gallery[^"]*"[^>]*>[\s\S]*?<\/ul>/gi, "")
		.replace(/<img\b[^>]*>/gi, "")
		.replace(/<h([23])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, level: string, inner: string) => {
			const title = inner.replace(/<[^>]+>/g, "").trim();
			return `\n${HEADING}${level} ${title}\n`;
		})
		.replace(/<\/(td|th)>/gi, " | ")
		.replace(/<li\b[^>]*>/gi, "\n- ")
		.replace(/<br\s*\/?>/gi, "\n")
		.replace(/<\/(p|div|tr|ul|ol|table|dd|dt|h[1-6])>/gi, "\n")
		.replace(/<[^>]+>/g, "");
	text = decodeEntities(text);
	return text
		.split("\n")
		.map((line) => line.replace(/[ \t ]+/g, " ").replace(/(\s*\|\s*)+$/, "").replace(/^\s*\|\s*/, "").trim())
		.filter((line, i, lines) => line !== "" && !(line === "-" ) && !(i > 0 && line === lines[i - 1] && line.length < 40))
		.join("\n");
}

/** Splits text into sections at level-2 headings; level-3 headings stay inside as "### …". */
export function splitSections(text: string): { section: string; text: string }[] {
	const sections: { section: string; lines: string[] }[] = [{ section: "Overview", lines: [] }];
	for (const line of text.split("\n")) {
		if (line.startsWith(`${HEADING}2 `)) sections.push({ section: line.slice(4).trim(), lines: [] });
		else if (line.startsWith(`${HEADING}3 `)) sections[sections.length - 1].lines.push(`### ${line.slice(4).trim()}`);
		else sections[sections.length - 1].lines.push(line);
	}
	return sections
		.filter((s) => !SKIPPED_SECTIONS.has(s.section.toLowerCase()))
		.map((s) => ({ section: s.section, text: s.lines.join("\n").trim() }))
		// Leftovers such as a lone "↑ [1]" reference marker carry no words.
		.filter((s) => /\p{L}{3}/u.test(s.text.replace(/^### .*$/gm, "")));
}

/** Packs whole lines into chunks of at most `max` characters; overlong lines are cut. */
export function chunkText(text: string, max = MAX_CHUNK_CHARS): string[] {
	const chunks: string[] = [];
	let current = "";
	for (const line of text.split("\n")) {
		for (let piece = line; piece.length > 0; piece = piece.slice(max)) {
			const part = piece.slice(0, max);
			if (current && current.length + 1 + part.length > max) {
				chunks.push(current);
				current = "";
			}
			current = current ? `${current}\n${part}` : part;
		}
	}
	if (current) chunks.push(current);
	return chunks;
}

/** A character's profile card for /card, read from the infobox, skill boxes and weapon box. */
export interface CharacterCard {
	name: string;
	/** In-game title, e.g. "The Enforcer". */
	epithet?: string;
	role?: string;
	faction?: string;
	birthday?: string;
	description?: string;
	quote?: string;
	/** The infobox header colour, as "#rrggbb". */
	color?: string;
	portrait?: string;
	weapon?: { name: string; kind?: string; description?: string; image?: string };
	skills: { kind: string; name: string; type?: string; description: string }[];
}

const MAX_SKILL_CHARS = 500;

/** The index just past the `</div>` that closes the div opened at `start`, or the end. */
function divEnd(html: string, start: number): number {
	const tags = /<div\b[^>]*>|<\/div>/gi;
	tags.lastIndex = html.indexOf(">", start) + 1;
	let depth = 1;
	let tag: RegExpExecArray | null;
	while (depth > 0 && (tag = tags.exec(html))) depth += tag[0].startsWith("</") ? -1 : 1;
	return depth === 0 ? tags.lastIndex : html.length;
}

/** Every div with the given class, outer HTML included. */
function divsWithClass(html: string, className: string): string[] {
	const opening = new RegExp(`<div\\b[^>]*\\bclass="(?:[^"]* )?${className}(?: [^"]*)?"[^>]*>`, "gi");
	return [...html.matchAll(opening)].map((m) => html.slice(m.index, divEnd(html, m.index)));
}

function plain(html: string): string {
	const text = html
		.replace(/<(style|sup|small)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
		// A missing image shows its alt text ("Logo of …") instead: drop it.
		.replace(/<span\b[^>]*\bmw-broken-media\b[^>]*>[^<]*<\/span>/gi, "")
		.replace(/<br\s*\/?>/gi, ", ")
		.replace(/<\/(p|div|li)>/gi, "\n")
		.replace(/<[^>]+>/g, "");
	return decodeEntities(text)
		.split("\n")
		.map((line) => line.replace(/[ \t ]+/g, " ").trim())
		.filter(Boolean)
		.join("\n");
}

function imageUrl(html: string): string | undefined {
	const img = /<img\b[^>]*>/i.exec(html)?.[0];
	if (!img) return undefined;
	const retina = /\bsrcset="[^"]*?(\S+) 2x/i.exec(img)?.[1];
	const src = retina ?? /\bsrc="([^"]+)"/i.exec(img)?.[1];
	if (!src) return undefined;
	const url = decodeEntities(src);
	return url.startsWith("//") ? `https:${url}` : url;
}

function cut(text: string, max: number): string {
	return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/** The card for a character page, or null for any page without a character infobox. */
export function characterCard(html: string): CharacterCard | null {
	const infobox = /<table\b[^>]*class="[^"]*\bcharacter-infobox\b[^"]*"[^>]*>([\s\S]*?)<\/table>/i.exec(html)?.[1];
	if (!infobox) return null;
	const header = /<th\b([^>]*)>([\s\S]*?)<\/th>/i.exec(infobox);
	const fields = new Map<string, string>();
	for (const row of infobox.matchAll(/<tr>\s*<td>([^<]+)<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<\/tr>/gi)) {
		const value = plain(row[2]).replace(/\n/g, " ");
		if (value) fields.set(row[1].trim().toLowerCase(), value);
	}
	const name = fields.get("nameen") ?? (header ? plain(header[2]) : "");
	if (!name) return null;

	const skills = divsWithClass(html, "skill-box").flatMap((box) => {
		const heading = /<div class="skill-header">([\s\S]*?)<\/div>/i.exec(box);
		if (!heading) return [];
		const [kind, ...rest] = plain(heading[1]).split(": ");
		// The first tab is the plain description; the others hold per-mode numbers and videos.
		const panelStart = box.search(/<div class="tab-panel"/i);
		const body = panelStart >= 0 ? box.slice(panelStart, divEnd(box, panelStart)) : (divsWithClass(box, "skill-body")[0] ?? "");
		const lines = plain(body).split("\n");
		const type = lines.find((l) => l.startsWith("Type:"))?.slice(5).trim();
		const described = lines.filter((l) => !l.startsWith("Type:")).join(" ").replace(/^Description:\s*/, "");
		return [
			{
				kind: kind.replace(/\s*Skill$/i, "").trim(),
				name: rest.join(": ").trim() || kind.trim(),
				...(type ? { type } : {}),
				description: cut(described, MAX_SKILL_CHARS),
			},
		];
	});

	// Song pages reuse the character infobox; only pages with skills are characters.
	if (skills.length === 0) return null;

	const weaponBox = divsWithClass(html, "primary-weapon-container")[0];
	let weapon: CharacterCard["weapon"];
	if (weaponBox) {
		const title = plain(divsWithClass(weaponBox, "weapon-title")[0] ?? "");
		const [, weaponName, kind] = /^(.*?)\s*(?:\(([^)]+)\))?$/.exec(title) ?? [];
		const text = plain(divsWithClass(weaponBox, "weapon-text")[0] ?? "").replace(/\n/g, " ");
		const image = imageUrl(divsWithClass(weaponBox, "weapon-image")[0] ?? "");
		if (weaponName) {
			weapon = { name: weaponName, ...(kind ? { kind } : {}), ...(text ? { description: text } : {}), ...(image ? { image } : {}) };
		}
	}

	const color = /background-color:\s*(#[0-9a-f]{6}|#[0-9a-f]{3})\b/i.exec(header?.[1] ?? "")?.[1];
	const optional = {
		epithet: fields.get("title"),
		role: fields.get("role"),
		faction: fields.get("faction"),
		birthday: fields.get("birthday"),
		description: fields.get("description"),
		quote: fields.get("quote"),
		color,
		portrait: imageUrl(infobox),
		weapon,
	};
	return {
		name,
		...Object.fromEntries(Object.entries(optional).filter(([, v]) => v !== undefined)),
		skills,
	};
}

/** The whole pipeline: rendered page HTML to searchable chunks. */
export function pageChunks(html: string, max = MAX_CHUNK_CHARS): WikiChunk[] {
	return splitSections(htmlToText(html)).flatMap(({ section, text }) =>
		chunkText(text, max).map((body) => ({ section, body })),
	);
}
