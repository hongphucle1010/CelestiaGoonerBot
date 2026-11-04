import { vi } from "vitest";
import type { DiscordRest } from "../src/discord";
import type { CelestiaEnv } from "../src/env";
import type { Deps } from "../src/interactions";
import type { Store } from "../src/store";
import type { Turn } from "../src/deepseek";

const encoder = new TextEncoder();

function toHex(bytes: ArrayBuffer): string {
	return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** A key pair standing in for Discord's: requests signed with it pass verification. */
export async function makeSigner() {
	const keys = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
	const publicKeyHex = toHex((await crypto.subtle.exportKey("raw", keys.publicKey)) as ArrayBuffer);
	return {
		publicKeyHex,
		async sign(timestamp: string, body: string): Promise<string> {
			return toHex(await crypto.subtle.sign({ name: "Ed25519" }, keys.privateKey, encoder.encode(timestamp + body)));
		},
		async request(payload: unknown): Promise<Request> {
			const body = JSON.stringify(payload);
			const timestamp = "1793786400";
			return new Request("https://celestia.test/interactions", {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"X-Signature-Ed25519": await this.sign(timestamp, body),
					"X-Signature-Timestamp": timestamp,
				},
				body,
			});
		},
	};
}

export function makeEnv(publicKeyHex: string, overrides: Partial<CelestiaEnv> = {}): CelestiaEnv {
	return {
		DB: undefined as unknown as D1Database,
		DISCORD_APPLICATION_ID: "100000000000000001",
		DISCORD_PUBLIC_KEY: publicKeyHex,
		DISCORD_BOT_TOKEN: "bot-secret",
		DEEPSEEK_API_KEY: "deepseek-secret",
		DEEPSEEK_MODEL: "deepseek-flash",
		DAILY_AI_LIMIT: "200",
		...overrides,
	};
}

export class MemoryStore implements Store {
	turns = new Map<string, Turn[]>();
	calls = new Map<string, number>();

	async recentTurns(scopeId: string, userId: string): Promise<Turn[]> {
		return [...(this.turns.get(`${scopeId}:${userId}`) ?? [])];
	}
	async appendTurns(scopeId: string, userId: string, turns: readonly Turn[]): Promise<void> {
		const key = `${scopeId}:${userId}`;
		this.turns.set(key, [...(this.turns.get(key) ?? []), ...turns]);
	}
	async takeDailyCall(day: string, limit: number): Promise<boolean> {
		const used = this.calls.get(day) ?? 0;
		if (used >= limit) return false;
		this.calls.set(day, used + 1);
		return true;
	}
}

/** Fake dependencies; `settle()` waits for the work the handler deferred. */
export function makeDeps(reply: string | Error = "ara ara~") {
	const deferred: Promise<unknown>[] = [];
	const discord = {
		editOriginal: vi.fn(async (_token: string, _content: string) => {}),
		deleteOriginal: vi.fn(async (_token: string) => {}),
		createMessage: vi.fn(async (_channelId: string, _content: string, _replyTo?: string) => {}),
	};
	const generate = vi.fn<Deps["generate"]>(async () => {
		if (reply instanceof Error) throw reply;
		return reply;
	});
	const store = new MemoryStore();
	const deps: Deps = {
		store,
		discord: discord as unknown as DiscordRest,
		generate,
		now: () => Date.UTC(2026, 10, 4, 10),
		defer: (work) => deferred.push(work),
	};
	return { deps, discord, generate, store, settle: () => Promise.all(deferred) };
}

export const GUILD = "300000000000000001";
export const CHANNEL = "400000000000000001";
export const CALLER = { id: "500000000000000001", username: "luckypear", global_name: "LuckyPear04" };

export function command(name: string, options: Record<string, string> = {}, extra: object = {}) {
	return {
		id: "600000000000000001",
		type: 2,
		token: "interaction-token",
		application_id: "100000000000000001",
		guild_id: GUILD,
		channel_id: CHANNEL,
		member: { nick: null, user: CALLER },
		data: {
			name,
			type: 1,
			options: Object.entries(options).map(([optionName, value]) => ({ name: optionName, type: 3, value })),
		},
		...extra,
	};
}
