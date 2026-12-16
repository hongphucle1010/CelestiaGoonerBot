import { describe, it, expect } from "vitest";
import { formatUserPrompt } from "../src/deepseek";
import { isPass } from "../src/interactions";
import { handleRelay } from "../src/relay";
import { GUILD, makeDeps, makeEnv } from "./helpers";

const TOKEN = "relay-secret";
const USER = "500000000000000001";
const recent = [
	{ authorName: "Minh", fromCelestia: false, content: "Lawine is broken", minutesAgo: 3 },
	{ authorName: "DaeKo", fromCelestia: false, content: "nah Bai Mo is worse", minutesAgo: 1 },
];
const chime = { guildId: GUILD, guildName: "Strinova", userId: USER, userName: "DaeKo", message: "fr", mode: "spontaneous", recent };

async function relay(body: object, fakes = makeDeps(), env = {}) {
	const request = new Request("https://celestia.test/relay", {
		method: "POST",
		headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
		body: JSON.stringify(body),
	});
	const response = await handleRelay(request, makeEnv("", { RELAY_TOKEN: TOKEN, ...env }), fakes.deps);
	return { status: response.status, body: (await response.json()) as Record<string, unknown>, ...fakes };
}

describe("isPass", () => {
	it("recognises PASS with punctuation or quotes, not words that start with pass", () => {
		for (const text of ["PASS", "pass.", "`PASS`", " PASS \n", '"Pass"']) expect(isPass(text), text).toBe(true);
		for (const text of ["passionate take lol", "I'd pass on Lawine tbh", "Bai Mo? skill issue"]) expect(isPass(text), text).toBe(false);
	});
});

describe("chiming in (relay, mode spontaneous)", () => {
	it("posts a short message, without history and outside the normal daily cap", async () => {
		const { body, generate, store } = await relay(chime, makeDeps("both of you are coping"));

		expect(body).toEqual({ reply: "both of you are coping" });
		expect(generate.mock.calls[0][0]).toMatchObject({ mode: "spontaneous", recent, history: [], tier: "chat" });
		expect(await store.recentTurns(GUILD, USER)).toHaveLength(0);
		expect(store.calls.get("2026-11-04")).toBeUndefined();
		expect(store.calls.get("2026-11-04:spontaneous")).toBe(1);
		expect(store.calls.get("2026-11-04:spontaneous-reply")).toBe(1);
	});

	it("says nothing when the model passes; that still counts as a look", async () => {
		const { body, store } = await relay(chime, makeDeps("PASS"));
		expect(body).toEqual({ pass: true });
		expect(store.calls.get("2026-11-04:spontaneous")).toBe(1);
		expect(store.calls.get("2026-11-04:spontaneous-reply")).toBeUndefined();
	});

	it("stops at the look cap and the reply cap", async () => {
		const looked = await relay(chime, makeDeps("hi"), { SPONTANEOUS_DAILY_LIMIT: "0" });
		expect(looked.body).toEqual({ pass: true });
		expect(looked.generate).not.toHaveBeenCalled();

		const replied = await relay(chime, makeDeps("hi"), { SPONTANEOUS_REPLY_LIMIT: "0" });
		expect(replied.body).toEqual({ pass: true });
	});

	it("never posts an error text: a failure or missing chat is a quiet pass", async () => {
		expect((await relay(chime, makeDeps(new Error("timeout")))).body).toEqual({ pass: true });
		const empty = await relay({ ...chime, recent: [] });
		expect(empty.body).toEqual({ pass: true });
		expect(empty.generate).not.toHaveBeenCalled();
	});

	it("does not translate in this mode", async () => {
		const { deps } = await relay({ ...chime, message: "chào mọi người\ntranslate" });
		expect(deps.translate).not.toHaveBeenCalled();
	});
});

describe("formatUserPrompt in spontaneous mode", () => {
	it("tells her nobody called her, allows PASS, and shows the latest message", () => {
		const prompt = formatUserPrompt("fr", "DaeKo", "the server", "spontaneous", () => 0, undefined, "chat", recent);
		expect(prompt).toContain("Nobody called you");
		expect(prompt).toContain("reply with exactly PASS");
		expect(prompt).toContain("Latest message, from DaeKo: fr");
		expect(prompt).not.toContain("Message: fr");
	});
});
