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

/** Main articles plus their damage tables; translations, galleries, audio and stories are left out. */
export function shouldSync(title: string): boolean {
	return !title.includes("/") || title.endsWith("/damage");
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

/** The whole pipeline: rendered page HTML to searchable chunks. */
export function pageChunks(html: string, max = MAX_CHUNK_CHARS): WikiChunk[] {
	return splitSections(htmlToText(html)).flatMap(({ section, text }) =>
		chunkText(text, max).map((body) => ({ section, body })),
	);
}
