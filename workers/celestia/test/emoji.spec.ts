import { describe, it, expect, vi } from "vitest";
import { cachedCatalog, emojiInstructions, MAX_EMOJIS_PER_REPLY, renderEmojis } from "../src/emoji";
import { handleInteraction } from "../src/interactions";
import { CALLER, GUILD, command, makeDeps, makeEnv, makeSigner } from "./helpers";

const catalog = new Map([
	["celestia_laugh", { id: "111", animated: false }],
	["celestia_cry", { id: "222", animated: false }],
	["celestia_hype", { id: "333", animated: true }],
]);

describe("renderEmojis", () => {
	it("turns known shortcodes into Discord emoji markup", () => {
		expect(renderEmojis("skill issue :celestia_laugh:", catalog)).toBe("skill issue <:celestia_laugh:111>");
		expect(renderEmojis(":celestia_hype: let's go", catalog)).toBe("<a:celestia_hype:333> let's go");
	});

	it("drops invented celestia_ names but leaves other colon text alone", () => {
		expect(renderEmojis("nani :celestia_dance: at 10:30:00 :thumbsup:", catalog)).toBe("nani at 10:30:00 :thumbsup:");
	});

	it(`keeps at most ${MAX_EMOJIS_PER_REPLY} emotes`, () => {
		expect(renderEmojis(":celestia_laugh: :celestia_cry: :celestia_hype:", catalog)).toBe(
			"<:celestia_laugh:111> <:celestia_cry:222>",
		);
	});
});

describe("emojiInstructions", () => {
	it("lists every emote name for the model", () => {
		const text = emojiInstructions(catalog)!;
		expect(text).toContain(":celestia_cry: :celestia_hype: :celestia_laugh:");
		expect(text).toContain("Do not invent emote names");
	});

	it("says nothing without emotes", () => {
		expect(emojiInstructions(new Map())).toBeNull();
	});
});

describe("cachedCatalog", () => {
	it("loads once per cache period and survives a failed reload", async () => {
		const clock = { now: 0 };
		const load = vi.fn(async () => catalog as ReadonlyMap<string, { id: string; animated: boolean }>);
		const get = cachedCatalog(load, () => clock.now);

		await get();
		await get();
		expect(load).toHaveBeenCalledTimes(1);

		clock.now = 11 * 60 * 1000;
		load.mockRejectedValueOnce(new Error("discord down"));
		expect(await get()).toBe(catalog);
	});

	it("returns an empty catalog when the first load fails", async () => {
		const get = cachedCatalog(async () => Promise.reject(new Error("no")));
		expect((await get()).size).toBe(0);
	});
});

describe("emotes in a conversation", () => {
	it("tells the model the emotes, posts real markup, and keeps the shortcode in history", async () => {
		const signer = await makeSigner();
		const fakes = makeDeps("ara ara :celestia_laugh:");
		fakes.deps.emojis = async () => catalog;

		await handleInteraction(await signer.request(command("celestia", { message: "hi" })), makeEnv(signer.publicKeyHex), fakes.deps);
		await fakes.settle();

		expect(fakes.generate.mock.calls[0][0].emotes).toContain(":celestia_laugh:");
		expect(fakes.discord.editOriginal.mock.calls[0][1]).toContain("ara ara <:celestia_laugh:111>");
		expect((await fakes.store.recentTurns(GUILD, CALLER.id))[1].content).toBe("ara ara :celestia_laugh:");
	});
});
