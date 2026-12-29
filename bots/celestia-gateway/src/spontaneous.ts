/**
 * Celestia joins the chat on her own, cheaply. Every rule here is free (plain code on
 * messages the Gateway receives anyway); only a "look" costs a DeepSeek call, and the
 * Worker then writes a short message or answers PASS. Emoji reactions never call the AI.
 * Numbers were tuned on 2,000 real messages from the server's general channel
 * (about 330 a day, 14 people): with these settings she speaks about 1-5 times a day.
 * Pure: no Discord types, so it is easy to test.
 */

export interface SpontaneousSettings {
	/** Channels where she may chime in or react; empty turns everything here off. */
	channels: ReadonlySet<string>;
	/** Chance of a look at each message once the chat is lively and she may speak. */
	chance: number;
	/** Lively: at least this many messages from at least `minAuthors` people within `windowMs`. */
	minMessages: number;
	minAuthors: number;
	windowMs: number;
	/** Quiet time after she spoke in a channel (on her own or when called). */
	cooldownMs: number;
	/** Gap between two looks in a channel, so a PASS is not followed by another look at once. */
	lookGapMs: number;
	/** Daily safety caps (UTC day); the Worker enforces its own as well. */
	maxLooksPerDay: number;
	maxRepliesPerDay: number;
	/** Emoji reactions: chance on a matching message, gap per channel, daily cap. */
	reactChance: number;
	reactGapMs: number;
	maxReactionsPerDay: number;
	/** How long "Celestia, quiet" keeps her from chiming in and reacting in that channel. */
	pauseMs: number;
}

const MINUTE = 60_000;

export const DEFAULT_SETTINGS: Omit<SpontaneousSettings, "channels"> = {
	chance: 0.1,
	minMessages: 6,
	minAuthors: 2,
	windowMs: 10 * MINUTE,
	cooldownMs: 45 * MINUTE,
	lookGapMs: 5 * MINUTE,
	maxLooksPerDay: 15,
	maxRepliesPerDay: 6,
	// Reactions are cheap and quiet (no message, no AI), so they can be frequent.
	reactChance: 0.25,
	reactGapMs: 3 * MINUTE,
	maxReactionsPerDay: 60,
	pauseMs: 3 * 60 * MINUTE,
};

/**
 * Whole words in any language, case-insensitive. JavaScript's \\b only knows ASCII letters,
 * so "đói" or "buồn" would never match with it: these boundaries use Unicode letters.
 */
function words(alternatives: string): RegExp {
	return new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternatives})(?![\\p{L}\\p{N}])`, "iu");
}

/** Topics that make a look twice as likely: questions, arguments, the game. */
const TOPIC_WORDS = words(
	"who'?s right|nah|worse|better|wrong|vs|đúng|sai|hơn|strinova|ranked|rank|ult|skill|aim|clutch|ace|carry|feed|nerf|buff|patch|gacha|banner|pull|map",
);

function isTopic(text: string): boolean {
	return text.includes("?") || TOPIC_WORDS.test(text);
}

/** Free reactions: the first rule that matches picks her emoji (application emoji names). */
export const REACTIONS: readonly { symbols?: RegExp; words: RegExp; emoji: string }[] = [
	{ symbols: /😂|🤣|💀|=\)\)/u, words: words("lmf?ao|lol+|ha(?:ha)+|he(?:he)+|kk+|xd"), emoji: "celestia_laugh" },
	{ symbols: /😭|😢|:\(/u, words: words("huhu|sad|buồn|cry|crying"), emoji: "celestia_cry" },
	{ words: words("gg|won|clutch|ace|let'?s go+|lfg|pog\\w*|thắng"), emoji: "celestia_hype" },
	{ symbols: /<3|❤/u, words: words("love|thanks?|ty|cảm ơn|cam on"), emoji: "celestia_heart" },
	{ words: words("hungry|food|eat|eating|đói|ăn gì|yum\\w*"), emoji: "celestia_yum" },
	{ words: words("sleep|sleepy|sleeping|gn|good ?night|đi ngủ|buồn ngủ"), emoji: "celestia_exhausted" },
];

export function reactionFor(text: string): string | null {
	return REACTIONS.find((r) => r.symbols?.test(text) || r.words.test(text))?.emoji ?? null;
}

/** "Celestia, quiet", "@Celestia shut up", "Celestia chan~ im lặng"… pause her in the channel. */
export function isPauseRequest(text: string, botId: string): boolean {
	return new RegExp(
		`^(?:<@!?${botId}>|celestia(?:\\s+chan~*)?)[\\s,.!~]*(?:pls\\s+|please\\s+)?(?:be\\s+)?(?:quiet|shush|hush|shut\\s+up|stop\\s+talking|im\\s+lặng|im\\s+đi|câm)\\b`,
		"i",
	).test(text.trim());
}

export interface Decision {
	/** Ask the Worker whether she has something to say (one DeepSeek call). */
	look: boolean;
	/** Application emoji name to react with, free. */
	reaction: string | null;
}

const NOTHING: Decision = { look: false, reaction: null };

interface ChannelState {
	recent: { at: number; author: string }[];
	lastSpoke: number;
	lastLook: number;
	lastReaction: number;
	pausedUntil: number;
}

export class Spontaneity {
	private readonly settings: SpontaneousSettings;
	private readonly now: () => number;
	private readonly random: () => number;
	private readonly channels = new Map<string, ChannelState>();
	private day = "";
	private looks = 0;
	private replies = 0;
	private reactions = 0;

	// Plain fields, not constructor parameter properties: Node's type stripping rejects those.
	constructor(settings: SpontaneousSettings, now: () => number = Date.now, random: () => number = Math.random) {
		this.settings = settings;
		this.now = now;
		this.random = random;
	}

	get enabled(): boolean {
		return this.settings.channels.size > 0;
	}

	/**
	 * Called for every human message in an allowed channel. `addressed` messages (she was
	 * called) only count towards "lively": the normal reply handles them. A Discord reply to
	 * someone other than Celestia (`repliedToOther`) is said to that person: she may react,
	 * but never looks, or she would answer it as if it were meant for her.
	 */
	observe(channelId: string, authorId: string, text: string, addressed: boolean, repliedToOther = false): Decision {
		if (!this.settings.channels.has(channelId)) return NOTHING;
		const now = this.now();
		this.rollDay(now);
		const state = this.state(channelId);
		state.recent.push({ at: now, author: authorId });
		state.recent = state.recent.filter((m) => now - m.at <= this.settings.windowMs);
		if (addressed || now < state.pausedUntil) return NOTHING;

		const s = this.settings;
		const emoji = reactionFor(text);
		const reaction =
			emoji &&
			now - state.lastReaction >= s.reactGapMs &&
			this.reactions < s.maxReactionsPerDay &&
			this.random() < s.reactChance
				? emoji
				: null;
		if (reaction) {
			state.lastReaction = now;
			this.reactions++;
		}

		const lively =
			state.recent.length >= s.minMessages && new Set(state.recent.map((m) => m.author)).size >= s.minAuthors;
		const mayLook =
			!repliedToOther &&
			lively &&
			now - state.lastSpoke >= s.cooldownMs &&
			now - state.lastLook >= s.lookGapMs &&
			this.looks < s.maxLooksPerDay &&
			this.replies < s.maxRepliesPerDay;
		const chance = Math.min(1, isTopic(text) ? s.chance * 2 : s.chance);
		const look = mayLook && this.random() < chance;
		if (look) {
			state.lastLook = now;
			this.looks++;
		}
		return { look, reaction };
	}

	/** She posted in the channel: when called (`spontaneous` false) or on her own. */
	spoke(channelId: string, spontaneous: boolean): void {
		this.rollDay(this.now());
		this.state(channelId).lastSpoke = this.now();
		if (spontaneous) this.replies++;
	}

	pause(channelId: string): void {
		this.state(channelId).pausedUntil = this.now() + this.settings.pauseMs;
	}

	isAllowed(channelId: string): boolean {
		return this.settings.channels.has(channelId);
	}

	private state(channelId: string): ChannelState {
		let state = this.channels.get(channelId);
		if (!state) {
			state = { recent: [], lastSpoke: -Infinity, lastLook: -Infinity, lastReaction: -Infinity, pausedUntil: 0 };
			this.channels.set(channelId, state);
		}
		return state;
	}

	private rollDay(now: number): void {
		const day = new Date(now).toISOString().slice(0, 10);
		if (day !== this.day) {
			this.day = day;
			this.looks = 0;
			this.replies = 0;
			this.reactions = 0;
		}
	}
}

/** A number from 0 to 1, or the fallback when it is missing or out of range. */
function fraction(value: string | undefined, fallback: number): number {
	const n = Number(value);
	return value?.trim() && Number.isFinite(n) && n >= 0 && n <= 1 ? n : fallback;
}

/** SPONTANEOUS_CHANNELS (comma-separated channel IDs), SPONTANEOUS_CHANCE and SPONTANEOUS_REACT_CHANCE. */
export function loadSpontaneousSettings(env: Record<string, string | undefined>): SpontaneousSettings {
	const channels = new Set(
		(env.SPONTANEOUS_CHANNELS ?? "")
			.split(",")
			.map((id) => id.trim())
			.filter((id) => /^\d{17,20}$/.test(id)),
	);
	return {
		...DEFAULT_SETTINGS,
		channels,
		chance: fraction(env.SPONTANEOUS_CHANCE, DEFAULT_SETTINGS.chance),
		reactChance: fraction(env.SPONTANEOUS_REACT_CHANCE, DEFAULT_SETTINGS.reactChance),
	};
}
