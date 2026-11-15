import { describe, it, expect, vi } from "vitest";
import { handleInteraction } from "../src/interactions";
import { handleRelay } from "../src/relay";
import { formatTranslation, isTranslateRequest, parseTranslation, translateToEnglish } from "../src/translate";
import { CALLER, CHANNEL, command, GUILD, makeDeps, makeEnv, makeSigner } from "./helpers";

const TOKEN = "relay-secret";

async function relay(body: object, fakes = makeDeps(), env = {}) {
	const request = new Request("https://celestia.test/relay", {
		method: "POST",
		headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
		body: JSON.stringify(body),
	});
	const response = await handleRelay(request, makeEnv("", { RELAY_TOKEN: TOKEN, ...env }), fakes.deps);
	return { body: (await response.json()) as Record<string, unknown>, ...fakes };
}

const replyTo = { authorName: "Minh", fromCelestia: false, content: "chào mọi người" };
const base = { guildId: GUILD, guildName: "Strinova", userId: CALLER.id, userName: "LuckyPear04" };

describe("isTranslateRequest", () => {
	it("accepts short requests in English and Vietnamese", () => {
		for (const text of ["translate", "Translate pls", "tl", "Celestia, translate this!", "dịch", "dịch giúp", "dịch sang tiếng anh đi", "ơi dịch hộ nha", "please translate to english", "翻译"]) {
			expect(isTranslateRequest(text), text).toBe(true);
		}
	});

	it("leaves ordinary chat alone", () => {
		for (const text of ["can you translate the Ranked page for me and explain it", "how do I translate my UID", "lol", "translated it already", ""]) {
			expect(isTranslateRequest(text), text).toBe(false);
		}
	});
});

describe("parseTranslation and formatTranslation", () => {
	it("splits the source language from the text", () => {
		expect(parseTranslation("FROM: Vietnamese\nhello everyone")).toEqual({ from: "Vietnamese", text: "hello everyone" });
		expect(parseTranslation("just text")).toEqual({ from: null, text: "just text" });
	});

	it("labels the language and the author, and skips English", () => {
		expect(formatTranslation({ from: "Vietnamese", text: "hello everyone" }, "Minh")).toBe("-# 🌐 Vietnamese → English · Minh\nhello everyone");
		expect(formatTranslation({ from: "English", text: "hi" }, "Minh")).toContain("already in English");
	});
});

describe("translateToEnglish", () => {
	it("sends one cheap, low-temperature request", async () => {
		const fetchFn = vi.fn(async () => Response.json({ choices: [{ message: { content: "FROM: Japanese\ngood morning" } }] }));

		expect(await translateToEnglish("おはよう", { apiKey: "k", model: "deepseek-flash", fetchFn })).toEqual({ from: "Japanese", text: "good morning" });
		const body = JSON.parse((fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
		expect(body).toMatchObject({ model: "deepseek-flash", thinking: { type: "disabled" }, temperature: 0.3 });
		expect(body.messages[1]).toEqual({ role: "user", content: "おはよう" });
	});

	it("throws on errors so the caller can say she lagged", async () => {
		await expect(translateToEnglish("x", { apiKey: "k", model: "m", fetchFn: async () => new Response("", { status: 500 }) })).rejects.toThrow();
	});
});

describe("translate by replying (relay)", () => {
	it("translates the replied-to message instead of chatting, without touching history", async () => {
		const { body, generate, store, deps } = await relay({ ...base, message: "translate", replyTo });

		expect(deps.translate).toHaveBeenCalledWith("chào mọi người");
		expect(generate).not.toHaveBeenCalled();
		expect(body).toEqual({ reply: "-# 🌐 Vietnamese → English · Minh\nhello everyone" });
		expect(await store.recentTurns(GUILD, CALLER.id)).toHaveLength(0);
		expect(store.calls.get("2026-11-04")).toBe(1);
	});

	it("chats as usual without a reply, or when the reply asks something else", async () => {
		const plain = await relay({ ...base, message: "translate" });
		const question = await relay({ ...base, message: "what does she mean?", replyTo });

		expect(plain.deps.translate).not.toHaveBeenCalled();
		expect(question.deps.translate).not.toHaveBeenCalled();
		expect(question.generate).toHaveBeenCalled();
	});

	it("respects the daily cap and reports failures in character", async () => {
		const capped = await relay({ ...base, message: "dịch", replyTo }, makeDeps(), { DAILY_AI_LIMIT: "0" });
		const failing = makeDeps();
		vi.mocked(failing.deps.translate).mockRejectedValue(new Error("timeout"));
		const failed = await relay({ ...base, message: "dịch", replyTo }, failing);

		expect(capped.body.text).toContain("out of energy");
		expect(failed.body.text).toContain("lagged");
	});
});

describe("Translate to English (message command)", () => {
	it("replies to the message with its translation", async () => {
		const signer = await makeSigner();
		const fakes = makeDeps();
		const target = { id: "700000000000000001", channel_id: CHANNEL, content: "chào mọi người", author: { id: "2", username: "minh", global_name: "Minh" } };
		const payload = command("Translate to English");
		Object.assign(payload.data, { type: 3, target_id: target.id, resolved: { messages: { [target.id]: target } } });

		const response = await handleInteraction(await signer.request(payload), makeEnv(signer.publicKeyHex), fakes.deps);
		await fakes.settle();

		expect(((await response.json()) as { type: number }).type).toBe(5);
		expect(fakes.discord.createMessage).toHaveBeenCalledWith(CHANNEL, "-# 🌐 Vietnamese → English · Minh\nhello everyone", target.id);
		expect(fakes.discord.deleteOriginal).toHaveBeenCalled();
	});
});
