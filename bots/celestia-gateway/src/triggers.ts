/**
 * How people call Celestia in ordinary messages, ported from CelestiaGoonerBot:
 * - "Celestia chan~ <text>" (one message), or "Celestia chan~" then the next message
 *   within a minute (she answers "haiii" first);
 * - "@CelestiaGooner <text>", optionally "@CelestiaGooner, Celestia <text>";
 * - near-miss names ("Celesia chan~") still work, and she calls out the typo.
 * Pure functions: no Discord types, so they are easy to test.
 */

const SUMMON_NAME = "celestia";
const PENDING_TIMEOUT_MS = 60_000;

export interface Invocation {
	/** What to send to Celestia; null when she was only summoned. */
	content: string | null;
	/** The misspelt name used, if any. */
	typoedName: string | null;
}

/** Why she answers, for the logs: a mention, "Celestia chan~", a reply to her, or the message after a bare summon. */
export type Via = "mention" | "summon" | "reply-to-bot" | "follow-up";

export type Action =
	| { kind: "ask"; content: string; typoedName: string | null; via: Via }
	| { kind: "greet"; typoedName: string | null }
	| { kind: "none" };

function levenshtein(a: string, b: string): number {
	let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		const current = [i];
		for (let j = 1; j <= b.length; j++) {
			current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
		}
		previous = current;
	}
	return previous[b.length];
}

function isRecognizedName(name: string): boolean {
	const lower = name.toLowerCase();
	return lower === SUMMON_NAME || (lower.startsWith("cel") && levenshtein(lower, SUMMON_NAME) <= 2);
}

function typoOf(name: string): string | null {
	return name.toLowerCase() === SUMMON_NAME ? null : name;
}

/** "Celestia chan~[,] [text]". Keeps the text's original case (the old bot lowercased it). */
export function parseSummon(text: string): Invocation | null {
	const match = /^([a-z]+)\s+chan~*(?:\s*,?\s*([\s\S]*))?$/i.exec(text.trim());
	if (!match || !isRecognizedName(match[1])) return null;
	const content = match[2]?.trim() ?? "";
	return { content: content || null, typoedName: typoOf(match[1]) };
}

/** "<@botId>[,] text", where text may itself start with "Celestia" or a summon. */
export function parseMention(text: string, botId: string): Invocation | null {
	const match = new RegExp(`^<@!?${botId}>\\s*,?\\s*([\\s\\S]*)$`).exec(text.trim());
	if (!match) return null;
	const rest = match[1].trim();
	if (!rest) return { content: null, typoedName: null };

	const summon = parseSummon(rest);
	if (summon) return summon;

	const named = /^([a-z]+)\s*,?\s+([\s\S]+)$/i.exec(rest);
	if (named && isRecognizedName(named[1])) return { content: named[2].trim(), typoedName: typoOf(named[1]) };

	return { content: rest, typoedName: null };
}

export function typoWarning(typoedName: string | null): string | null {
	return typoedName ? `dumbass, it's Celestia, not ${typoedName}.` : null;
}

/** Remembers who said "Celestia chan~" and is owed an answer to their next message. */
export class PendingSummons {
	private readonly until = new Map<string, number>();
	private readonly now: () => number;
	private readonly timeoutMs: number;

	// Plain fields, not constructor parameter properties: Node's type stripping rejects those.
	constructor(now: () => number = Date.now, timeoutMs = PENDING_TIMEOUT_MS) {
		this.now = now;
		this.timeoutMs = timeoutMs;
	}

	arm(key: string): void {
		this.until.set(key, this.now() + this.timeoutMs);
	}

	/** True (and forgets the key) if `key` summoned Celestia within the timeout. */
	consume(key: string): boolean {
		const expiry = this.until.get(key);
		this.until.delete(key);
		return expiry !== undefined && expiry > this.now();
	}

	prune(): void {
		const now = this.now();
		for (const [key, expiry] of this.until) if (expiry <= now) this.until.delete(key);
	}

	get size(): number {
		return this.until.size;
	}
}

function mentionPattern(botId: string): RegExp {
	return new RegExp(`<@!?${botId}>`, "g");
}

/** True when the bot is mentioned anywhere in the text, not only at the start. */
export function mentionsBot(text: string, botId: string): boolean {
	return mentionPattern(botId).test(text);
}

/** Replaces the bot's mentions with her name, so "what do you think <@bot>?" still reads well. */
export function withoutMentions(text: string, botId: string): string {
	return text.replace(mentionPattern(botId), "Celestia").replace(/[ \t]{2,}/g, " ").trim();
}

/**
 * Decides what to do with a message. `pendingKey` identifies the author in this channel;
 * `repliedToBot` is true when the message is a Discord reply to one of Celestia's messages,
 * `repliedToOther` when it is a reply to someone else: that is said to them, so it does not
 * count as the follow-up to a bare summon (the summon stays armed for the next message).
 * Order: mention or summon at the start (as the old bot), then a mention anywhere or a
 * reply to Celestia, then the follow-up to a bare summon.
 */
export function decide(
	text: string,
	botId: string,
	pending: PendingSummons,
	pendingKey: string,
	repliedToBot = false,
	repliedToOther = false,
): Action {
	const mention = parseMention(text, botId);
	const invocation = mention ?? parseSummon(text);
	if (invocation?.content) {
		pending.consume(pendingKey);
		return { kind: "ask", content: invocation.content, typoedName: invocation.typoedName, via: mention ? "mention" : "summon" };
	}
	if (invocation) {
		pending.arm(pendingKey);
		return { kind: "greet", typoedName: invocation.typoedName };
	}

	const mentioned = mentionsBot(text, botId);
	if (mentioned || repliedToBot) {
		const content = withoutMentions(text, botId);
		pending.consume(pendingKey);
		if (content && content !== "Celestia") {
			return { kind: "ask", content, typoedName: null, via: mentioned ? "mention" : "reply-to-bot" };
		}
		if (mentioned) {
			pending.arm(pendingKey);
			return { kind: "greet", typoedName: null };
		}
		return { kind: "none" }; // a reply with no text (e.g. only an image)
	}
	if (text.trim() && !repliedToOther && pending.consume(pendingKey)) {
		return { kind: "ask", content: text.trim(), typoedName: null, via: "follow-up" };
	}
	return { kind: "none" };
}
