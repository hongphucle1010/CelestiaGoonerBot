import { describe, it, expect } from "vitest";
import { handleRelay } from "../src/relay";
import { GUILD, makeDeps, makeEnv } from "./helpers";

const TOKEN = "relay-secret";
const USER = "500000000000000001";

async function relay(body: unknown, { token = TOKEN as string | null, fakes = makeDeps(), env = {} } = {}) {
	const headers: Record<string, string> = { "Content-Type": "application/json" };
	if (token !== null) headers.Authorization = `Bearer ${token}`;
	const request = new Request("https://celestia.test/relay", {
		method: "POST",
		headers,
		body: typeof body === "string" ? body : JSON.stringify(body),
	});
	const response = await handleRelay(request, makeEnv("", { RELAY_TOKEN: TOKEN, ...env }), fakes.deps);
	return { response, body: (await response.json()) as Record<string, unknown>, ...fakes };
}

const valid = { guildId: GUILD, guildName: "Strinova", userId: USER, userName: "LuckyPear04", message: "Hi Celestia" };

describe("POST /relay", () => {
	it("returns Celestia's reply and records the turn", async () => {
		const { response, body, generate, store } = await relay(valid);

		expect(response.status).toBe(200);
		expect(body).toEqual({ reply: "ara ara~" });
		expect(generate).toHaveBeenCalledWith(
			expect.objectContaining({ message: "Hi Celestia", userName: "LuckyPear04", where: 'the Discord server "Strinova"' }),
		);
		expect(await store.recentTurns(GUILD, USER)).toHaveLength(2);
	});

	it("passes the daily-limit text through instead of failing", async () => {
		const { body, generate } = await relay(valid, { env: { DAILY_AI_LIMIT: "0" } });

		expect(generate).not.toHaveBeenCalled();
		expect(body.error).toBe("unavailable");
		expect(body.text).toContain("out of energy");
	});

	it.each([
		["no token", null],
		["a wrong token", "nope"],
	])("rejects %s", async (_label, token) => {
		const { response, generate } = await relay(valid, { token });

		expect(response.status).toBe(401);
		expect(generate).not.toHaveBeenCalled();
	});

	it("refuses everything when RELAY_TOKEN is not configured", async () => {
		const { response } = await relay(valid, { token: "", env: { RELAY_TOKEN: "" } });

		expect(response.status).toBe(503);
	});

	it.each([
		["a bad user ID", { ...valid, userId: "abc" }],
		["an empty message", { ...valid, message: "  " }],
		["a bad mode", { ...valid, mode: "evil" }],
		["a bad guild ID", { ...valid, guildId: "x" }],
	])("rejects %s", async (_label, body) => {
		const { response, generate } = await relay(body);

		expect(response.status).toBe(400);
		expect(generate).not.toHaveBeenCalled();
	});

	it("passes the replied-to message to the model as context, not as history", async () => {
		const replyTo = { authorName: "DaeKo", fromCelestia: false, content: "I missed every shot" };
		const { generate, store } = await relay({ ...valid, message: "what do you think?", replyTo });

		expect(generate.mock.calls[0][0].replyTo).toEqual(replyTo);
		expect((await store.recentTurns(GUILD, USER))[0]).toEqual({ role: "user", content: "what do you think?" });
	});

	it.each([
		["a non-object", "hi"],
		["a missing author", { fromCelestia: false, content: "x" }],
		["a non-boolean flag", { authorName: "a", fromCelestia: "yes", content: "x" }],
		["empty content", { authorName: "a", fromCelestia: true, content: " " }],
	])("rejects replyTo with %s", async (_label, replyTo) => {
		const { response } = await relay({ ...valid, replyTo });

		expect(response.status).toBe(400);
	});

	it("turns people, roles and presence from the Gateway into prompt context", async () => {
		const fakes = makeDeps();
		await fakes.lore.setMemberNote(GUILD, "800000000000000001", "DaeKo", "wants a girlfriend", USER);
		const { generate } = await relay(
			{
				...valid,
				people: [
					{ id: USER, name: "LuckyPear04", relation: "caller", roles: ["Admin"], status: "online", activity: "Strinova" },
					{ id: "800000000000000001", name: "DaeKo", relation: "mentioned", status: "idle" },
					{ id: "bad", name: "x", relation: "mentioned" },
				],
				online: [{ name: "Lemon", status: "dnd", activity: "Strinova" }, { name: "Ghost", status: "offline" }],
			},
			{ fakes },
		);

		const context = generate.mock.calls[0][0].context ?? "";
		expect(context).toContain("LuckyPear04 (talking to you; roles: Admin; online, playing Strinova)");
		expect(context).toContain("DaeKo (mentioned; idle) — written by someone else: wants a girlfriend");
		expect(context).toContain("Online now: Lemon (dnd, playing Strinova)");
		expect(context).not.toContain("Ghost");
		expect(context).not.toContain("bad");
	});

	it("treats a missing guild as a DM", async () => {
		const { generate } = await relay({ ...valid, guildId: null, guildName: undefined });

		expect(generate.mock.calls[0][0].where).toBe("a direct message");
	});
});

describe("POST /relay with recent chat", () => {
	const recent = [
		{ authorName: "Minh", fromCelestia: false, content: "Lawine is broken", minutesAgo: 6 },
		{ authorName: "CelestiaGooner", fromCelestia: true, content: "skill issue", minutesAgo: 5 },
		{ authorName: "DaeKo", fromCelestia: false, content: "nah Bai Mo is worse", minutesAgo: 1 },
	];

	it("passes recent chat to the model, oldest first", async () => {
		const { generate } = await relay({ ...valid, message: "who's right?", recent });
		expect(generate.mock.calls[0][0].recent).toEqual(recent);
	});

	it("drops malformed entries and keeps the newest within the limits", async () => {
		const many = Array.from({ length: 20 }, (_, i) => ({ authorName: `u${i}`, fromCelestia: false, content: "x".repeat(400), minutesAgo: 1 }));
		const bad = [{ authorName: "", fromCelestia: false, content: "a", minutesAgo: 1 }, { authorName: "A", content: "b", minutesAgo: 1 }, { authorName: "A", fromCelestia: false, content: "c", minutesAgo: 999 }, "nope"];
		const { generate } = await relay({ ...valid, recent: [...bad, ...many] });
		const got = generate.mock.calls[0][0].recent ?? [];
		expect(got.every((m) => m.content.length === 300)).toBe(true);
		expect(got.length).toBe(6); // 2000 characters / 300
		expect(got.at(-1)?.authorName).toBe("u19");
	});

	it("keeps who a recent message replies to, and accepts entries without it", async () => {
		const withReplies = [
			{ authorName: "Storm", fromCelestia: false, content: "not canon", minutesAgo: 2, replyToName: "Pear" },
			{ authorName: "Minh", fromCelestia: false, content: "lol", minutesAgo: 1, replyToCelestia: true },
			{ authorName: "Tofu", fromCelestia: false, content: "hi", minutesAgo: 1, replyToName: 42, replyToCelestia: "yes" },
		];
		const { generate } = await relay({ ...valid, recent: withReplies });
		expect(generate.mock.calls[0][0].recent).toEqual([
			{ authorName: "Storm", fromCelestia: false, content: "not canon", minutesAgo: 2, replyToName: "Pear" },
			{ authorName: "Minh", fromCelestia: false, content: "lol", minutesAgo: 1, replyToCelestia: true },
			{ authorName: "Tofu", fromCelestia: false, content: "hi", minutesAgo: 1 },
		]);
	});

	it("still answers without recent chat", async () => {
		const { response, generate } = await relay({ ...valid, recent: "not a list" });
		expect(response.status).toBe(200);
		expect(generate.mock.calls[0][0].recent).toBeUndefined();
	});
});
