import { MAX_PROMPT_LENGTH } from "./commands";
import { MAX_ONLINE, type OnlineMember, type Person } from "./context";
import { describeWhere, type RecentMessage, type ReplyMode, type ReplyTarget } from "./deepseek";
import { MAX_PEOPLE } from "./lore";
import type { CelestiaEnv } from "./env";
import { chimeIn, converse, translateMessage, type Deps } from "./interactions";
import { inlineTranslateText, isTranslateRequest, MAX_TRANSLATE_CHARS } from "./translate";

/**
 * POST /relay: used by the Gateway process (bots/celestia-gateway), which reads ordinary
 * messages ("Celestia chan~ …", @mentions) and asks this Worker for the reply. The Worker
 * keeps the DeepSeek key, the history and the daily cap; the process only relays.
 * Authorised by a shared bearer token (RELAY_TOKEN); fails closed when it is not set.
 */

const SNOWFLAKE = /^\d{17,20}$/;
export const BEARER = "Bearer ";
const MAX_NAME_LENGTH = 100;
/** The replied-to message, whole: Discord allows up to 4000 characters with Nitro. */
const MAX_CONTEXT_LENGTH = 4000;
const encoder = new TextEncoder();

interface RelayRequest {
	guildId?: string | null;
	guildName?: string;
	userId: string;
	userName: string;
	message: string;
	mode?: ReplyMode;
	/** The message the caller replied to, if any (context for the model). */
	replyTo?: ReplyTarget;
	/** Recent chat in the channel, oldest first (context only). */
	recent?: RecentMessage[];
	/** People involved (caller, mentioned, replied-to) with roles and presence. */
	people?: Person[];
	/** Members online right now. */
	online?: OnlineMember[];
}

const RELATIONS = new Set<Person["relation"]>(["caller", "mentioned", "replied-to"]);
const STATUSES = new Set(["online", "idle", "dnd"]);

function shortString(value: unknown, limit: number): string | undefined {
	return typeof value === "string" && value.trim() ? Array.from(value.trim()).slice(0, limit).join("") : undefined;
}

/** Lenient: malformed entries are dropped rather than failing the reply. */
function parsePeople(value: unknown): Person[] | undefined {
	if (!Array.isArray(value)) return undefined;
	const people: Person[] = [];
	for (const item of value.slice(0, MAX_PEOPLE)) {
		if (typeof item !== "object" || item === null) continue;
		const v = item as Record<string, unknown>;
		const name = shortString(v.name, MAX_NAME_LENGTH);
		if (typeof v.id !== "string" || !SNOWFLAKE.test(v.id) || !name || !RELATIONS.has(v.relation as Person["relation"])) continue;
		const roles = Array.isArray(v.roles)
			? v.roles.map((r) => shortString(r, 40)).filter((r): r is string => Boolean(r)).slice(0, 5)
			: undefined;
		people.push({
			id: v.id,
			name,
			relation: v.relation as Person["relation"],
			roles,
			status: STATUSES.has(v.status as string) ? (v.status as string) : undefined,
			activity: shortString(v.activity, 60),
		});
	}
	return people;
}

/** Same limits as the Gateway (bots/celestia-gateway/src/recent.ts), enforced again here. */
const MAX_RECENT = 15;
const MAX_RECENT_MESSAGE_CHARS = 300;
const MAX_RECENT_CHARS = 2000;

/** Lenient like parsePeople; keeps the newest messages within the character budget. */
function parseRecent(value: unknown): RecentMessage[] | undefined {
	if (!Array.isArray(value)) return undefined;
	const recent: RecentMessage[] = [];
	let total = 0;
	for (const item of value.slice(-MAX_RECENT).reverse()) {
		if (typeof item !== "object" || item === null) continue;
		const v = item as Record<string, unknown>;
		const authorName = shortString(v.authorName, MAX_NAME_LENGTH);
		const content = shortString(v.content, MAX_RECENT_MESSAGE_CHARS);
		const minutesAgo = v.minutesAgo;
		if (!authorName || !content || typeof v.fromCelestia !== "boolean") continue;
		if (typeof minutesAgo !== "number" || !Number.isInteger(minutesAgo) || minutesAgo < 0 || minutesAgo > 60) continue;
		total += Array.from(content).length;
		if (total > MAX_RECENT_CHARS) break;
		// Optional (older Gateways do not send them): who the message replies to.
		const replyToName = shortString(v.replyToName, MAX_NAME_LENGTH);
		const replyToCelestia = v.replyToCelestia === true;
		recent.push({
			authorName,
			fromCelestia: v.fromCelestia,
			content,
			minutesAgo,
			...(replyToName ? { replyToName } : {}),
			...(replyToCelestia ? { replyToCelestia } : {}),
		});
	}
	return recent.reverse();
}

function parseOnline(value: unknown): OnlineMember[] | undefined {
	if (!Array.isArray(value)) return undefined;
	const online: OnlineMember[] = [];
	for (const item of value.slice(0, MAX_ONLINE)) {
		if (typeof item !== "object" || item === null) continue;
		const v = item as Record<string, unknown>;
		const name = shortString(v.name, 40);
		if (!name || !STATUSES.has(v.status as string)) continue;
		online.push({ name, status: v.status as OnlineMember["status"], activity: shortString(v.activity, 40) });
	}
	return online;
}

/** Either Celestia's reply, or an in-character text to post instead (limit reached, lag). */
type RelayResponse = { reply: string } | { error: "unavailable"; text: string };

export function json(body: unknown, status = 200): Response {
	return Response.json(body, { status });
}

/** Compares digests so timing does not reveal how much of the token matched. */
export async function safeEqual(a: string, b: string): Promise<boolean> {
	const [x, y] = await Promise.all(
		[a, b].map(async (value) => new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)))),
	);
	let difference = 0;
	for (let i = 0; i < x.length; i++) difference |= x[i] ^ y[i];
	return difference === 0;
}

function clip(text: string, limit: number): string {
	return Array.from(text.trim()).slice(0, limit).join("");
}

/** undefined: absent; null: present but malformed (the request is rejected). */
function parseReplyTo(value: unknown): ReplyTarget | undefined | null {
	if (value === undefined || value === null) return undefined;
	if (typeof value !== "object" || Array.isArray(value)) return null;
	const v = value as Record<string, unknown>;
	if (typeof v.authorName !== "string" || !v.authorName.trim() || v.authorName.length > MAX_NAME_LENGTH) return null;
	if (typeof v.fromCelestia !== "boolean" || typeof v.content !== "string" || !v.content.trim()) return null;
	return { authorName: v.authorName.trim(), fromCelestia: v.fromCelestia, content: clip(v.content, MAX_CONTEXT_LENGTH) };
}

function parse(body: unknown): RelayRequest | null {
	if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
	const b = body as Record<string, unknown>;
	const guildId = b.guildId ?? null;
	const mode = b.mode ?? "normal";
	if (guildId !== null && (typeof guildId !== "string" || !SNOWFLAKE.test(guildId))) return null;
	if (b.guildName !== undefined && (typeof b.guildName !== "string" || b.guildName.length > MAX_NAME_LENGTH)) return null;
	if (typeof b.userId !== "string" || !SNOWFLAKE.test(b.userId)) return null;
	if (typeof b.userName !== "string" || !b.userName.trim() || b.userName.length > MAX_NAME_LENGTH) return null;
	if (typeof b.message !== "string" || !b.message.trim()) return null;
	if (mode !== "normal" && mode !== "styleRewrite" && mode !== "spontaneous") return null;
	const replyTo = parseReplyTo(b.replyTo);
	if (replyTo === null) return null;
	return {
		guildId,
		guildName: b.guildName as string | undefined,
		userId: b.userId,
		userName: b.userName.trim(),
		// Long enough for text to translate inline; chat is clipped to MAX_PROMPT_LENGTH below.
		message: clip(b.message, MAX_TRANSLATE_CHARS),
		mode,
		replyTo,
		recent: parseRecent(b.recent),
		people: parsePeople(b.people),
		online: parseOnline(b.online),
	};
}

export async function handleRelay(request: Request, env: CelestiaEnv, deps: Deps): Promise<Response> {
	if (!env.RELAY_TOKEN) return json({ error: "not_configured" }, 503);
	const header = request.headers.get("Authorization") ?? "";
	if (!header.startsWith(BEARER) || !(await safeEqual(header.slice(BEARER.length), env.RELAY_TOKEN))) {
		return json({ error: "unauthorized" }, 401);
	}

	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return json({ error: "invalid_json" }, 400);
	}
	const relay = parse(body);
	if (!relay) return json({ error: "invalid_request" }, 400);

	// Uninvited: either a short message for the room or { pass: true }; never an error text.
	if (relay.mode === "spontaneous") {
		const chime = await chimeIn(env, deps, {
			scopeId: relay.guildId ?? "dm",
			userId: relay.userId,
			userName: relay.userName,
			where: describeWhere(relay.guildId, relay.guildName),
			message: clip(relay.message, MAX_PROMPT_LENGTH),
			mode: "spontaneous",
			recent: relay.recent,
			guildId: relay.guildId ?? null,
			people: relay.people,
			online: relay.online,
		});
		return json("reply" in chime ? { reply: chime.reply } : { pass: true });
	}

	// "Celestia chan~ translate" as a reply translates the replied-to message; text plus
	// "translate this @Celestia" in one message translates that text. Otherwise she chats.
	const canTranslate = relay.mode === "normal" || relay.mode === undefined;
	const replied = canTranslate && relay.replyTo && isTranslateRequest(relay.message) ? relay.replyTo : null;
	const inline = canTranslate && !replied ? inlineTranslateText(relay.message) : null;
	const result = replied
		? await translateMessage(env, deps, replied.content, replied.fromCelestia ? "Celestia" : replied.authorName)
		: inline
			? await translateMessage(env, deps, inline, relay.userName)
			: await converse(env, deps, {
					scopeId: relay.guildId ?? "dm",
					userId: relay.userId,
					userName: relay.userName,
					where: describeWhere(relay.guildId, relay.guildName),
					message: clip(relay.message, MAX_PROMPT_LENGTH),
					mode: relay.mode ?? "normal",
					replyTo: relay.replyTo,
					recent: relay.recent,
					guildId: relay.guildId ?? null,
					people: relay.people,
					online: relay.online,
				});
	const response: RelayResponse = result.ok ? { reply: result.reply } : { error: "unavailable", text: result.text };
	return json(response);
}
