import { describe, it, expect } from "vitest";
import { DiscordRest, MAX_MESSAGE_PARTS, NO_MENTIONS, splitMessage } from "../src/discord";

type Call = { url: string; init: RequestInit };

/**
 * Behaves like the Workers runtime's fetch, which throws "Illegal invocation" when called
 * as a method of another object. This is what left interactions stuck on "thinking…".
 */
function strictFetch(calls: Call[], status = 204): typeof fetch {
	return function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
		if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
		calls.push({ url: String(input), init: init ?? {} });
		return Promise.resolve(new Response(null, { status }));
	} as typeof fetch;
}

describe("DiscordRest", () => {
	it("calls fetch without binding `this` to itself", async () => {
		const calls: Call[] = [];
		const rest = new DiscordRest("100000000000000001", "bot-secret", strictFetch(calls));

		await rest.editOriginal("tok", "hi");
		await rest.deleteOriginal("tok");
		await rest.createMessage("400000000000000001", "hi");

		expect(calls.map((c) => c.init.method)).toEqual(["PATCH", "DELETE", "POST"]);
	});

	it("edits the original response through the webhook, without the bot token", async () => {
		const calls: Call[] = [];
		await new DiscordRest("100000000000000001", "bot-secret", strictFetch(calls)).editOriginal("tok", "hello");

		expect(calls[0].url).toBe("https://discord.com/api/v10/webhooks/100000000000000001/tok/messages/@original");
		expect((calls[0].init.headers as Record<string, string>).Authorization).toBeUndefined();
		expect(JSON.parse(calls[0].init.body as string)).toEqual({ content: "hello", allowed_mentions: NO_MENTIONS });
	});

	it("posts as the bot, as a reply when asked", async () => {
		const calls: Call[] = [];
		await new DiscordRest("1", "bot-secret", strictFetch(calls)).createMessage("400000000000000001", "yo", "700000000000000001");

		expect(calls[0].url).toBe("https://discord.com/api/v10/channels/400000000000000001/messages");
		expect((calls[0].init.headers as Record<string, string>).Authorization).toBe("Bot bot-secret");
		expect(JSON.parse(calls[0].init.body as string).message_reference).toEqual({
			message_id: "700000000000000001",
			fail_if_not_exists: false,
		});
	});

	it("throws on a Discord error so the caller can report it", async () => {
		await expect(new DiscordRest("1", "t", strictFetch([], 403)).editOriginal("tok", "x")).rejects.toThrow("HTTP 403");
	});

	it("lists the application's emojis by name, with the bot token", async () => {
		const calls: Call[] = [];
		const fetchFn = function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
			if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
			calls.push({ url: String(input), init: init ?? {} });
			return Promise.resolve(Response.json({ items: [{ id: "9", name: "celestia_cry", animated: false }] }));
		} as typeof fetch;

		const emojis = await new DiscordRest("100000000000000001", "bot-secret", fetchFn).applicationEmojis();

		expect(calls[0].url).toBe("https://discord.com/api/v10/applications/100000000000000001/emojis");
		expect((calls[0].init.headers as Record<string, string>).Authorization).toBe("Bot bot-secret");
		expect(emojis.get("celestia_cry")).toEqual({ id: "9", animated: false });
	});

	it("works with the runtime's real fetch reference", () => {
		// Constructing with the global fetch must not bind it to the instance.
		expect(() => new DiscordRest("1", "t", fetch)).not.toThrow();
	});
});

describe("splitMessage", () => {
	it("keeps a short message whole", () => {
		expect(splitMessage("hello")).toEqual(["hello"]);
	});

	it("breaks a long message at a line, and every part fits Discord's limit", () => {
		const text = `${"a".repeat(1500)}\n${"b".repeat(1500)}`;
		expect(splitMessage(text)).toEqual(["a".repeat(1500), "b".repeat(1500)]);
	});

	it("breaks at a space when there is no line break", () => {
		const parts = splitMessage(`${"word ".repeat(500)}end`);
		expect(parts.length).toBe(2);
		expect(parts.every((p) => Array.from(p).length <= 2000)).toBe(true);
		expect(parts.join(" ")).toBe(`${"word ".repeat(500)}end`.replace(/\s+/g, " "));
	});

	it("cuts hard inside a long word, counting emojis as one character", () => {
		const parts = splitMessage("😀".repeat(2500));
		expect(parts.map((p) => Array.from(p).length)).toEqual([2000, 500]);
	});

	it("stops at four messages and marks the cut", () => {
		const parts = splitMessage("x".repeat(9000));
		expect(parts.length).toBe(MAX_MESSAGE_PARTS);
		expect(parts[3].endsWith("…")).toBe(true);
		expect(Array.from(parts[3]).length).toBe(2000);
	});
});

describe("createMessage with long text", () => {
	it("posts several messages and only the first replies to the target", async () => {
		const calls: Call[] = [];
		const rest = new DiscordRest("100000000000000001", "bot-secret", strictFetch(calls, 200));
		await rest.createMessage("400000000000000001", `${"a".repeat(1500)}\n${"b".repeat(1500)}`, "400000000000000009");

		const bodies = calls.map((c) => JSON.parse(String(c.init.body)) as Record<string, unknown>);
		expect(bodies.map((b) => (b.content as string).length)).toEqual([1500, 1500]);
		expect(bodies[0].message_reference).toEqual({ message_id: "400000000000000009", fail_if_not_exists: false });
		expect(bodies[1].message_reference).toBeUndefined();
	});
});
