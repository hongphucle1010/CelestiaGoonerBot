import { describe, it, expect, vi } from "vitest";
import { formatUserPrompt, generateReply, MAX_TOKENS } from "../src/deepseek";
import { handleInteraction } from "../src/interactions";
import { classifyTier, fallbackTier, parseLabel, ruleTier } from "../src/router";
import { command, makeDeps, makeEnv, makeSigner } from "./helpers";

function reply(content: string) {
	return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
}

describe("ruleTier", () => {
	it("settles the clear cases", () => {
		expect(ruleTier("wiki", "hi")).toBe("smart");
		expect(ruleTier("styleRewrite", "why is the sky blue and how does it work?")).toBe("chat");
		expect(ruleTier("normal", "lol gg")).toBe("chat");
	});

	it("leaves questions and longer messages to the classifier", () => {
		expect(ruleTier("normal", "ult?")).toBeNull();
		expect(ruleTier("normal", "what's the best loadout for Celestia in ranked")).toBeNull();
	});
});

describe("fallbackTier", () => {
	it("sends game questions and long questions to smart", () => {
		expect(fallbackTier("what does her ult do?", true)).toBe("smart");
		expect(fallbackTier("giải thích giúp tôi tại sao đội mình thua hoài khi chơi Demolition vậy", false)).toBe("smart");
	});

	it("keeps banter on chat", () => {
		expect(fallbackTier("skill issue honestly, Celestia carried me today", true)).toBe("chat");
		expect(fallbackTier("why lol", false)).toBe("chat");
	});
});

describe("classifyTier", () => {
	it("reads the label and sends a cheap, deterministic request", async () => {
		const fetchFn = vi.fn(async () => reply("SMART"));

		expect(await classifyTier({ message: "how does Lawine's ult work?" }, { apiKey: "k", model: "deepseek-flash", fetchFn })).toBe("smart");
		const body = JSON.parse((fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
		expect(body).toMatchObject({ model: "deepseek-flash", thinking: { type: "disabled" }, temperature: 0, max_tokens: 3 });
	});

	it("returns null on errors and unclear answers", async () => {
		const options = { apiKey: "k", model: "m" };
		expect(await classifyTier({ message: "x" }, { ...options, fetchFn: async () => new Response("", { status: 500 }) })).toBeNull();
		expect(await classifyTier({ message: "x" }, { ...options, fetchFn: async () => reply("maybe") })).toBeNull();
		expect(await classifyTier({ message: "x" }, { ...options, fetchFn: async () => Promise.reject(new Error("down")) })).toBeNull();
		expect(parseLabel(" chat.")).toBe("chat");
	});
});

describe("smart requests", () => {
	it("turn thinking on with an effort and leave temperature out", async () => {
		const fetchFn = vi.fn(async () => reply("Astral Gate, obviously."));
		await generateReply({
			apiKey: "k",
			model: "deepseek-v4-pro",
			system: "s",
			history: [],
			message: "what's your ult?",
			userName: "a",
			where: "w",
			mode: "normal",
			tier: "smart",
			reasoning: "low",
			fetchFn,
		});
		const body = JSON.parse((fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);

		expect(body).toMatchObject({ model: "deepseek-v4-pro", thinking: { type: "enabled" }, reasoning_effort: "low", max_tokens: MAX_TOKENS.thinking });
		expect(body.temperature).toBeUndefined();
	});

	it("ask for a careful answer instead of a one-liner", () => {
		const prompt = formatUserPrompt("why do I lose every clutch?", "a", "w", "normal", () => 0, undefined, "smart");

		expect(prompt).toContain("correct, thoughtful answer");
		expect(prompt).not.toContain("under 2 sentences");
	});
});

describe("tier routing in conversations", () => {
	async function ask(text: string, setup: (fakes: ReturnType<typeof makeDeps>) => void = () => {}, env = {}) {
		const signer = await makeSigner();
		const fakes = makeDeps();
		setup(fakes);
		await handleInteraction(await signer.request(command("celestia", { message: text })), makeEnv(signer.publicKeyHex, env), fakes.deps);
		await fakes.settle();
		return fakes;
	}

	it("answers banter on the chat tier without asking the classifier", async () => {
		const fakes = await ask("gn Celestia");

		expect(fakes.deps.classify).not.toHaveBeenCalled();
		expect(fakes.generate.mock.calls[0][0].tier).toBe("chat");
	});

	it("uses the smart tier when the classifier says so, and counts it", async () => {
		const fakes = await ask("how does Lawine's ultimate work?", (f) => vi.mocked(f.deps.classify).mockResolvedValue("smart"));

		expect(fakes.generate.mock.calls[0][0].tier).toBe("smart");
		expect(fakes.store.calls.get("2026-11-04:smart")).toBe(1);
		expect(fakes.store.calls.get("2026-11-04")).toBe(1);
	});

	it("falls back to the chat model when the smart call fails", async () => {
		const fakes = await ask("explain how armor works in Strinova", (f) => {
			vi.mocked(f.deps.classify).mockResolvedValue("smart");
			f.generate.mockRejectedValueOnce(new Error("timeout"));
		});

		expect(fakes.generate.mock.calls.map((c) => c[0].tier)).toEqual(["smart", "chat"]);
		expect(fakes.discord.editOriginal.mock.calls[0][1]).toContain("ara ara~");
	});

	it("drops to chat once the smart cap is used up, or when no smart model is set", async () => {
		const capped = await ask("how does Lawine's ultimate work?", (f) => vi.mocked(f.deps.classify).mockResolvedValue("smart"), {
			SMART_DAILY_LIMIT: "0",
		});
		const off = await ask("how does Lawine's ultimate work?", (f) => vi.mocked(f.deps.classify).mockResolvedValue("smart"), {
			SMART_MODEL: "",
		});

		expect(capped.generate.mock.calls[0][0].tier).toBe("chat");
		expect(off.generate.mock.calls[0][0].tier).toBe("chat");
	});

	it("uses the keyword fallback when the classifier gives no answer", async () => {
		const fakes = await ask("giải thích giúp tôi tại sao đội mình thua hoài khi chơi Demolition vậy", (f) =>
			vi.mocked(f.deps.classify).mockResolvedValue(null),
		);

		expect(fakes.generate.mock.calls[0][0].tier).toBe("smart");
	});
});
