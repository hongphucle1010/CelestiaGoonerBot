/**
 * Recent chat in the channel, so Celestia knows what people were talking about when she is
 * called. Fetched on demand, never stored. Kept small on purpose: every extra character is
 * sent to DeepSeek on each reply (cost), and old or unrelated chat makes answers vaguer.
 * Pure functions: no Discord types, so they are easy to test.
 */

/** How many messages before the caller's are fetched (one Discord API call). */
export const RECENT_LIMIT = 15;
/** Older messages are dropped: they are rarely what the caller is talking about. */
export const RECENT_WINDOW_MS = 20 * 60 * 1000;
/** Total characters across all recent messages; the newest are kept. */
export const RECENT_MAX_CHARS = 2000;
/** One very long message must not crowd out the rest. */
export const RECENT_MAX_MESSAGE_CHARS = 300;

/** A channel message, reduced to what recentChat() needs. */
export interface ChannelMessage {
	id: string;
	authorId: string;
	authorName: string;
	isBot: boolean;
	content: string;
	createdAt: number;
	/** Who it is a Discord reply to, if anyone. */
	replyTo?: { authorId: string; authorName: string };
}

/** What the Worker receives (see parseRecent in workers/celestia/src/relay.ts). */
export interface RecentPayload {
	authorName: string;
	fromCelestia: boolean;
	content: string;
	minutesAgo: number;
	/** Who it replies to, so Celestia sees that it was said to them and not to her. */
	replyToName?: string;
	/** True when it replies to one of Celestia's messages. */
	replyToCelestia?: boolean;
}

function clip(text: string, limit: number): string {
	const chars = Array.from(text);
	return chars.length <= limit ? text : chars.slice(0, limit - 1).join("") + "…";
}

/**
 * Picks the messages worth sending, oldest first: within the time window, with text,
 * not from other bots (Celestia's own messages are kept), and not `excludeIds` (the
 * replied-to message, which is sent separately).
 */
export function recentChat(
	messages: readonly ChannelMessage[],
	options: { botId: string; now: number; excludeIds?: ReadonlySet<string> },
): RecentPayload[] {
	const candidates = messages
		.filter((m) => options.now - m.createdAt <= RECENT_WINDOW_MS)
		.filter((m) => m.content.trim() && !options.excludeIds?.has(m.id))
		.filter((m) => !m.isBot || m.authorId === options.botId)
		.sort((a, b) => b.createdAt - a.createdAt) // newest first, to keep the newest within the budget
		.slice(0, RECENT_LIMIT);

	const picked: RecentPayload[] = [];
	let total = 0;
	for (const m of candidates) {
		const content = clip(m.content.trim(), RECENT_MAX_MESSAGE_CHARS);
		total += Array.from(content).length;
		if (total > RECENT_MAX_CHARS) break;
		picked.push({
			authorName: m.authorName,
			fromCelestia: m.authorId === options.botId,
			content,
			minutesAgo: Math.max(0, Math.floor((options.now - m.createdAt) / 60_000)),
			...(m.replyTo
				? m.replyTo.authorId === options.botId
					? { replyToCelestia: true }
					: { replyToName: clip(m.replyTo.authorName, 100) }
				: {}),
		});
	}
	return picked.reverse();
}
