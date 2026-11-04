import { describe, it, expect, beforeAll } from "vitest";
import { handleInteraction, parseReplyTarget } from "../src/interactions";
import { EPHEMERAL } from "../src/discord";
import { CALLER, CHANNEL, GUILD, command, makeDeps, makeEnv, makeSigner } from "./helpers";

let signer: Awaited<ReturnType<typeof makeSigner>>;
beforeAll(async () => {
	signer = await makeSigner();
});

async function call(payload: unknown, fakes = makeDeps(), envOverrides = {}) {
	const response = await handleInteraction(await signer.request(payload), makeEnv(signer.publicKeyHex, envOverrides), fakes.deps);
	await fakes.settle();
	return { response, body: (await response.json()) as any, ...fakes };
}

describe("POST /interactions security", () => {
	it("rejects requests that Discord did not sign", async () => {
		const fakes = makeDeps();
		const request = await signer.request({ type: 1 });
		const forged = new Request(request, { body: JSON.stringify({ type: 2 }) });

		const response = await handleInteraction(forged, makeEnv(signer.publicKeyHex), fakes.deps);

		expect(response.status).toBe(401);
	});

	it("rejects everything when no public key is configured", async () => {
		const { response } = await call({ type: 1 }, makeDeps(), { DISCORD_PUBLIC_KEY: "" });

		expect(response.status).toBe(503);
	});

	it("answers Discord's PING with PONG", async () => {
		const { response, body } = await call({ type: 1 });

		expect(response.status).toBe(200);
		expect(body).toEqual({ type: 1 });
	});
});

describe("/ping and /help", () => {
	it("answers /ping immediately", async () => {
		const { body, generate } = await call(command("ping"));

		expect(body.type).toBe(4);
		expect(body.data.content).toContain("Pong");
		expect(generate).not.toHaveBeenCalled();
	});

	it("shows /help only to the caller", async () => {
		const { body } = await call(command("help"));

		expect(body.data.flags).toBe(EPHEMERAL);
		expect(body.data.content).toContain("/celestiacall");
	});
});

describe("/celestia", () => {
	it("defers publicly, then shows the question and Celestia's answer", async () => {
		const { body, discord, generate, store } = await call(command("celestia", { message: "am I good at aim?" }));

		expect(body).toEqual({ type: 5 });
		expect(generate).toHaveBeenCalledWith(
			expect.objectContaining({
				message: "am I good at aim?",
				userName: "LuckyPear04",
				mode: "normal",
				history: [],
				where: "a channel in the Discord server",
			}),
		);
		expect(discord.editOriginal).toHaveBeenCalledWith(
			"interaction-token",
			"> **LuckyPear04:** am I good at aim?\nara ara~",
		);
		expect(await store.recentTurns(GUILD, CALLER.id)).toEqual([
			{ role: "user", content: "am I good at aim?" },
			{ role: "assistant", content: "ara ara~" },
		]);
	});

	it("sends earlier turns as history", async () => {
		const fakes = makeDeps();
		await fakes.store.appendTurns(GUILD, CALLER.id, [{ role: "user", content: "hi" }]);

		await call(command("celestia", { message: "again" }), fakes);

		expect(fakes.generate.mock.calls[0][0].history).toEqual([{ role: "user", content: "hi" }]);
	});

	it("stops calling DeepSeek once the daily limit is reached", async () => {
		const { discord, generate } = await call(command("celestia", { message: "hi" }), makeDeps(), { DAILY_AI_LIMIT: "0" });

		expect(generate).not.toHaveBeenCalled();
		expect(discord.editOriginal.mock.calls[0][1]).toContain("out of energy");
	});

	it("says it lagged when DeepSeek fails, and keeps no history", async () => {
		const { discord, store } = await call(command("celestia", { message: "hi" }), makeDeps(new Error("boom")));

		expect(discord.editOriginal.mock.calls[0][1]).toContain("my brain lagged");
		expect(await store.recentTurns(GUILD, CALLER.id)).toEqual([]);
	});

	it("refuses to call DeepSeek without an API key", async () => {
		const { discord, generate } = await call(command("celestia", { message: "hi" }), makeDeps(), { DEEPSEEK_API_KEY: "" });

		expect(generate).not.toHaveBeenCalled();
		expect(discord.editOriginal.mock.calls[0][1]).toContain("not configured");
	});

	it("rejects an empty message without deferring", async () => {
		const { body, generate } = await call(command("celestia", { message: "   " }));

		expect(body.type).toBe(4);
		expect(body.data.flags).toBe(EPHEMERAL);
		expect(generate).not.toHaveBeenCalled();
	});
});

describe("/celestiacall", () => {
	it("posts the rewritten line as Celestia's own message and removes the ephemeral placeholder", async () => {
		const { body, discord, generate } = await call(command("celestiacall", { message: "Lemon is cool" }));

		expect(body).toEqual({ type: 5, data: { flags: EPHEMERAL } });
		expect(generate.mock.calls[0][0].mode).toBe("styleRewrite");
		expect(discord.createMessage).toHaveBeenCalledWith(CHANNEL, "ara ara~", undefined);
		expect(discord.deleteOriginal).toHaveBeenCalledWith("interaction-token");
	});

	it("replies to a message given by link", async () => {
		const link = `https://discord.com/channels/${GUILD}/${CHANNEL}/700000000000000001`;

		const { discord } = await call(command("celestiacall", { message: "hi", reply_to: link }));

		expect(discord.createMessage).toHaveBeenCalledWith(CHANNEL, "ara ara~", "700000000000000001");
	});

	it("rejects a reply_to in another channel", async () => {
		const link = `https://discord.com/channels/${GUILD}/400000000000000099/700000000000000001`;

		const { body, generate } = await call(command("celestiacall", { message: "hi", reply_to: link }));

		expect(body.data.content).toContain("reply_to");
		expect(generate).not.toHaveBeenCalled();
	});

	it("tells only the caller when the daily limit is reached", async () => {
		const { discord } = await call(command("celestiacall", { message: "hi" }), makeDeps(), { DAILY_AI_LIMIT: "0" });

		expect(discord.createMessage).not.toHaveBeenCalled();
		expect(discord.editOriginal.mock.calls[0][1]).toContain("out of energy");
	});

	it("reports a Discord posting failure to the caller", async () => {
		const fakes = makeDeps();
		fakes.discord.createMessage.mockRejectedValueOnce(new Error("HTTP 403"));

		await call(command("celestiacall", { message: "hi" }), fakes);

		expect(fakes.discord.editOriginal.mock.calls[0][1]).toContain("my brain lagged");
	});
});

describe("Ask Celestia (message context menu)", () => {
	const target = {
		id: "700000000000000001",
		channel_id: CHANNEL,
		content: "I missed every shot",
		author: { id: "800000000000000001", username: "daeko", global_name: "DaeKo" },
	};
	const askAbout = (message = target) =>
		command("Ask Celestia", {}, {
			data: { name: "Ask Celestia", type: 3, target_id: message.id, resolved: { messages: { [message.id]: message } } },
		});

	it("replies to the target message, talking to its author", async () => {
		const { body, discord, generate } = await call(askAbout());

		expect(body).toEqual({ type: 5, data: { flags: EPHEMERAL } });
		expect(generate).toHaveBeenCalledWith(
			expect.objectContaining({ message: "I missed every shot", userName: "DaeKo", mode: "normal" }),
		);
		expect(discord.createMessage).toHaveBeenCalledWith(CHANNEL, "ara ara~", "700000000000000001");
		expect(discord.deleteOriginal).toHaveBeenCalled();
	});

	it("says so when the message has no text", async () => {
		const { body, generate } = await call(askAbout({ ...target, content: "" }));

		expect(body.data.content).toContain("can't read");
		expect(generate).not.toHaveBeenCalled();
	});
});

describe("parseReplyTarget", () => {
	it.each([
		["a bare ID", "700000000000000001", "700000000000000001"],
		["a link", `https://discord.com/channels/${GUILD}/${CHANNEL}/700000000000000001`, "700000000000000001"],
		["a ptb link", `https://ptb.discord.com/channels/${GUILD}/${CHANNEL}/700000000000000001`, "700000000000000001"],
		["a link to another channel", `https://discord.com/channels/${GUILD}/999999999999999999/700000000000000001`, null],
		["another site", `https://evil.example/channels/${GUILD}/${CHANNEL}/700000000000000001`, null],
		["garbage", "hello", null],
	])("handles %s", (_label, input, expected) => {
		expect(parseReplyTarget(input, CHANNEL)).toBe(expected);
	});
});
