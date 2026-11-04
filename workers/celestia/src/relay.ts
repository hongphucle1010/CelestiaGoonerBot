import { MAX_PROMPT_LENGTH } from "./commands";
import { describeWhere, type ReplyMode } from "./deepseek";
import type { CelestiaEnv } from "./env";
import { converse, type Deps } from "./interactions";

/**
 * POST /relay: used by the Gateway process (bots/celestia-gateway), which reads ordinary
 * messages ("Celestia chan~ …", @mentions) and asks this Worker for the reply. The Worker
 * keeps the DeepSeek key, the history and the daily cap; the process only relays.
 * Authorised by a shared bearer token (RELAY_TOKEN); fails closed when it is not set.
 */

const SNOWFLAKE = /^\d{17,20}$/;
const BEARER = "Bearer ";
const MAX_NAME_LENGTH = 100;
const encoder = new TextEncoder();

export interface RelayRequest {
	guildId?: string | null;
	guildName?: string;
	userId: string;
	userName: string;
	message: string;
	mode?: ReplyMode;
}

/** Either Celestia's reply, or an in-character text to post instead (limit reached, lag). */
export type RelayResponse = { reply: string } | { error: "unavailable"; text: string };

function json(body: unknown, status = 200): Response {
	return Response.json(body, { status });
}

/** Compares digests so timing does not reveal how much of the token matched. */
async function safeEqual(a: string, b: string): Promise<boolean> {
	const [x, y] = await Promise.all(
		[a, b].map(async (value) => new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)))),
	);
	let difference = 0;
	for (let i = 0; i < x.length; i++) difference |= x[i] ^ y[i];
	return difference === 0;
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
	if (mode !== "normal" && mode !== "styleRewrite") return null;
	return {
		guildId,
		guildName: b.guildName as string | undefined,
		userId: b.userId,
		userName: b.userName.trim(),
		message: Array.from(b.message.trim()).slice(0, MAX_PROMPT_LENGTH).join(""),
		mode,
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

	const result = await converse(env, deps, {
		scopeId: relay.guildId ?? "dm",
		userId: relay.userId,
		userName: relay.userName,
		where: describeWhere(relay.guildId, relay.guildName),
		message: relay.message,
		mode: relay.mode ?? "normal",
	});
	const response: RelayResponse = result.ok ? { reply: result.reply } : { error: "unavailable", text: result.text };
	return json(response);
}
