import type { OnlinePayload, PersonPayload } from "./presence.ts";
import type { RecentPayload } from "./recent.ts";

/** Asks the Celestia Worker (POST /relay) for a reply. The Worker holds the AI key and history. */

/** Above the Worker's 25-second translation timeout, so a long translation can finish. */
const TIMEOUT_MS = 30_000;
export const LAGGED = "Ara... my brain lagged. Try that again in a sec.";

export interface RelayConfig {
	url: string;
	token: string;
}

/** The message being replied to, so Celestia knows what "this" refers to. */
export interface ReplyContext {
	authorName: string;
	/** True when the replied-to message is one of Celestia's own. */
	fromCelestia: boolean;
	content: string;
}

export interface RelayPayload {
	guildId: string | null;
	guildName?: string;
	userId: string;
	userName: string;
	message: string;
	/** "spontaneous": she was not called; the Worker answers { reply } or { pass: true }. */
	mode?: "spontaneous";
	replyTo?: ReplyContext;
	/** Recent chat in the channel, oldest first (context only). */
	recent?: RecentPayload[];
	people?: PersonPayload[];
	online?: OnlinePayload[];
}

/** Returns the text to post: Celestia's reply, the Worker's in-character notice, or LAGGED. */
export async function askCelestia(
	config: RelayConfig,
	payload: RelayPayload,
	fetchFn: typeof fetch = fetch,
): Promise<string> {
	try {
		const response = await fetchFn(config.url, {
			method: "POST",
			headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json" },
			body: JSON.stringify(payload),
			signal: AbortSignal.timeout(TIMEOUT_MS),
		});
		if (!response.ok) {
			console.error(`Relay refused the request: HTTP ${response.status}`);
			return LAGGED;
		}
		const body = (await response.json()) as { reply?: unknown; text?: unknown };
		if (typeof body.reply === "string" && body.reply.trim()) return body.reply;
		if (typeof body.text === "string" && body.text.trim()) return body.text;
		return LAGGED;
	} catch (error) {
		console.error(`Relay call failed: ${(error as Error).message}`);
		return LAGGED;
	}
}

/**
 * Asks whether Celestia wants to chime in. Returns her message, or null for PASS, a cap or
 * any failure: an uninvited bot must never post an error.
 */
export async function askToChimeIn(
	config: RelayConfig,
	payload: Omit<RelayPayload, "mode" | "replyTo">,
	fetchFn: typeof fetch = fetch,
): Promise<string | null> {
	try {
		const response = await fetchFn(config.url, {
			method: "POST",
			headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json" },
			body: JSON.stringify({ ...payload, mode: "spontaneous" }),
			signal: AbortSignal.timeout(TIMEOUT_MS),
		});
		if (!response.ok) {
			console.error(`Relay refused the chime-in: HTTP ${response.status}`);
			return null;
		}
		const body = (await response.json()) as { reply?: unknown };
		return typeof body.reply === "string" && body.reply.trim() ? body.reply : null;
	} catch (error) {
		console.error(`Chime-in call failed: ${(error as Error).message}`);
		return null;
	}
}
