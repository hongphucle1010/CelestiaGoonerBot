/** Discord's limit for one message from a bot. */
export const MAX_LENGTH = 2000;
/** A long answer is posted as at most this many messages (about 8,000 characters). */
export const MAX_PARTS = 4;

function truncate(chars: string[], limit: number): string {
	return chars.length <= limit ? chars.join("") : chars.slice(0, limit - 1).join("") + "…";
}

/**
 * Splits text into Discord-sized messages, preferring to break at a line, then at a space.
 * Counts code points, as Discord does. Past `maxParts` the last part is cut with "…".
 * Same rules as splitMessage() in workers/celestia/src/discord.ts.
 */
export function splitMessage(text: string, limit = MAX_LENGTH, maxParts = MAX_PARTS): string[] {
	const parts: string[] = [];
	let rest = Array.from(text.trim());
	while (rest.length > limit && parts.length < maxParts - 1) {
		const window = rest.slice(0, limit);
		const newline = window.lastIndexOf("\n");
		const space = window.lastIndexOf(" ");
		// Break at a line or a space in the second half of the window; otherwise cut hard.
		const cut = newline >= limit / 2 ? newline : space >= limit / 2 ? space : limit;
		parts.push(rest.slice(0, cut).join("").trimEnd());
		rest = rest.slice(cut);
		while (rest.length && /\s/.test(rest[0])) rest = rest.slice(1);
	}
	if (rest.length) parts.push(truncate(rest, limit));
	return parts;
}
