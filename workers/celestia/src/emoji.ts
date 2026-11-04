/**
 * Celestia's custom emotes: application emojis uploaded to the CelestiaGooner app (usable
 * by the bot in any server). The model writes them as `:name:`; renderEmojis() turns known
 * names into Discord's `<:name:id>` and drops unknown ones, so a made-up name never shows
 * up as text. History keeps the short `:name:` form.
 */

export interface Emoji {
	id: string;
	animated: boolean;
}

export type EmojiCatalog = ReadonlyMap<string, Emoji>;

export const MAX_EMOJIS_PER_REPLY = 2;
const CACHE_MS = 10 * 60 * 1000;
const SHORTCODE = /:([a-z0-9_]{2,32}):/g;
/** Our own naming scheme: an unknown name with this prefix is a hallucination and is dropped. */
const OWN_PREFIX = "celestia_";

/** Lines for the prompt listing the emotes she may use, or null when there are none. */
export function emojiInstructions(catalog: EmojiCatalog): string | null {
	if (catalog.size === 0) return null;
	const names = [...catalog.keys()].sort().map((name) => `:${name}:`);
	return [
		"Your custom emotes (their names say the expression):",
		names.join(" "),
		"When one fits the mood, add exactly one of them, written exactly as listed (for example :celestia_laugh:),",
		"instead of a [bracket] reaction tag. Do not invent emote names.",
	].join("\n");
}

/** Turns known `:name:` codes into Discord emoji markup; drops unknown own-prefix codes and extras. */
export function renderEmojis(text: string, catalog: EmojiCatalog): string {
	let used = 0;
	const rendered = text.replace(SHORTCODE, (match, name: string) => {
		const emoji = catalog.get(name);
		if (emoji) {
			used += 1;
			if (used > MAX_EMOJIS_PER_REPLY) return "";
			return `<${emoji.animated ? "a" : ""}:${name}:${emoji.id}>`;
		}
		return name.startsWith(OWN_PREFIX) ? "" : match;
	});
	return rendered.replace(/[ \t]{2,}/g, " ").trim();
}

/** Caches the catalog per Worker isolate; a failed lookup means "no emotes", never an error. */
export function cachedCatalog(load: () => Promise<EmojiCatalog>, now: () => number = Date.now) {
	let cached: { at: number; catalog: EmojiCatalog } | null = null;
	return async (): Promise<EmojiCatalog> => {
		if (cached && now() - cached.at < CACHE_MS) return cached.catalog;
		try {
			cached = { at: now(), catalog: await load() };
			return cached.catalog;
		} catch (error) {
			console.error("Loading emojis failed:", (error as Error).message);
			return cached?.catalog ?? new Map();
		}
	};
}
