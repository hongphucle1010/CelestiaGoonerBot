import { describe, it, expect } from "vitest";
import { recentChat, RECENT_MAX_CHARS, type ChannelMessage } from "../src/recent.ts";

const BOT = "900000000000000001";
const NOW = Date.UTC(2026, 11, 14, 12, 0);

function msg(id: string, minutesAgo: number, content: string, overrides: Partial<ChannelMessage> = {}): ChannelMessage {
	return { id, authorId: `1000${id}`, authorName: `user${id}`, isBot: false, content, createdAt: NOW - minutesAgo * 60_000, ...overrides };
}

describe("recentChat", () => {
	it("says who each message replies to, and marks replies to Celestia", () => {
		const result = recentChat(
			[
				msg("1", 3, "who is she?"),
				msg("2", 2, "not canon", { replyTo: { authorId: "10001", authorName: "Pear" } }),
				msg("3", 1, "lol", { replyTo: { authorId: BOT, authorName: "CelestiaGooner" } }),
			],
			{ botId: BOT, now: NOW },
		);
		expect(result).toEqual([
			{ authorName: "user1", fromCelestia: false, content: "who is she?", minutesAgo: 3 },
			{ authorName: "user2", fromCelestia: false, content: "not canon", minutesAgo: 2, replyToName: "Pear" },
			{ authorName: "user3", fromCelestia: false, content: "lol", minutesAgo: 1, replyToCelestia: true },
		]);
	});

	it("returns the last 20 minutes oldest first, with minutes ago", () => {
		const result = recentChat([msg("3", 1, "c"), msg("1", 30, "old"), msg("2", 5, "b")], { botId: BOT, now: NOW });
		expect(result).toEqual([
			{ authorName: "user2", fromCelestia: false, content: "b", minutesAgo: 5 },
			{ authorName: "user3", fromCelestia: false, content: "c", minutesAgo: 1 },
		]);
	});

	it("keeps Celestia's own messages but drops other bots, empty messages and the replied-to one", () => {
		const result = recentChat(
			[
				msg("1", 4, "haiii", { authorId: BOT, authorName: "CelestiaGooner", isBot: true }),
				msg("2", 3, "beep", { isBot: true }),
				msg("3", 2, "   "),
				msg("4", 1, "replied"),
				msg("5", 1, "kept"),
			],
			{ botId: BOT, now: NOW, excludeIds: new Set(["4"]) },
		);
		expect(result.map((r) => [r.content, r.fromCelestia])).toEqual([
			["haiii", true],
			["kept", false],
		]);
	});

	it("clips long messages and keeps the newest within the character budget", () => {
		const messages = Array.from({ length: 15 }, (_, i) => msg(String(i), 15 - i, "x".repeat(500)));
		const result = recentChat(messages, { botId: BOT, now: NOW });
		expect(result.every((r) => Array.from(r.content).length === 300)).toBe(true);
		expect(result.length).toBe(Math.floor(RECENT_MAX_CHARS / 300));
		expect(result.at(-1)?.authorName).toBe("user14");
	});
});
