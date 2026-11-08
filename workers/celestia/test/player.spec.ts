import { env } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import migration from "../migrations/0005_player.sql?raw";
import { buildContext } from "../src/context";
import { handleInteraction } from "../src/interactions";
import { D1PlayerStore, PLAYER_TEXT, parseRank, playerSummary, rankChoices, RANKS, type PlayerProfile } from "../src/player";
import { CALLER, command, GUILD, makeDeps, makeEnv, makeSigner } from "./helpers";

const db = (env as unknown as { DB: D1Database }).DB;

beforeAll(async () => {
	await db.prepare(migration.replace(/--.*$/gm, "").trim().replace(/;$/, "")).run();
});

const FRIEND = { id: "500000000000000002", username: "friend", global_name: "Friend", avatar: "abc" };

function profile(overrides: Partial<PlayerProfile> = {}): PlayerProfile {
	return { userId: CALLER.id, displayName: "LuckyPear04", ign: "Pear", rank: "Quark II", sp: 45, mains: ["Lawine"], updatedAt: 0, ...overrides };
}

/** A /player interaction with a subcommand and its options (autocomplete when `focused` is set). */
function player(sub: string, options: Record<string, string | number> = {}, extra: object = {}, focused?: string) {
	const payload = command("player", {}, extra);
	payload.data.options = [
		{
			name: sub,
			type: 1,
			options: Object.entries(options).map(([name, value]) => ({
				name,
				type: typeof value === "number" ? 4 : 3,
				value,
				...(name === focused ? { focused: true } : {}),
			})),
		} as never,
	];
	return payload;
}

async function run(payload: object, setup: (fakes: ReturnType<typeof makeDeps>) => void = () => {}) {
	const signer = await makeSigner();
	const fakes = makeDeps();
	fakes.deps.cardTitles = async () => ["Lawine", "Michele", "Ming", "Bai Mo"];
	fakes.deps.cards = {
		cardTitles: fakes.deps.cardTitles,
		card: async (title) => (title === "Michele" ? null : { name: title, skills: [], portrait: `https://w/${title.replace(" ", "_")}.png` }),
	};
	setup(fakes);
	const response = await handleInteraction(await signer.request(payload), makeEnv(signer.publicKeyHex), fakes.deps);
	return { fakes, body: (await response.json()) as { type: number; data: any } };
}

describe("ranks", () => {
	it("knows all 31 ranks and reads player shorthand", () => {
		expect(RANKS).toHaveLength(31);
		expect(parseRank("quark 2")).toBe("Quark II");
		expect(parseRank("ELECTRON v")).toBe("Electron V");
		expect(parseRank("superstring")).toBe("Superstring");
		expect(parseRank("Diamond")).toBeNull();
		expect(rankChoices("quark").slice(0, 2)).toEqual(["Quark I", "Quark II"]);
		expect(rankChoices("")[0]).toBe("Singularity");
	});
});

describe("/player set", () => {
	it("needs an IGN for a new card", async () => {
		const { body, fakes } = await run(player("set", { rank: "Quark II" }));

		expect(body.data.content).toContain("Set your in-game name first");
		expect(fakes.players.rows.size).toBe(0);
	});

	it("saves the card, using the wiki's spelling for mains, and shows it only to the caller", async () => {
		const { body, fakes } = await run(player("set", { ign: "Pear", rank: "quark 2", sp: 45, main: "law", main2: "bai mo" }));
		const saved = fakes.players.rows.get(`${GUILD}:${CALLER.id}`);

		expect(saved).toMatchObject({ ign: "Pear", rank: "Quark II", sp: 45, mains: ["Lawine", "Bai Mo"], displayName: "LuckyPear04" });
		expect(body.data.flags).toBe(64);
		expect(body.data.embeds[0]).toMatchObject({ title: "Pear", fields: expect.arrayContaining([{ name: "Rank", value: "Quark II · 45 SP", inline: true }]) });
		expect(fakes.generate).not.toHaveBeenCalled();
	});

	it("changes only the fields given, and '-' clears one", async () => {
		const { fakes } = await run(player("set", { region: "-", sp: 80 }), (f) =>
			f.players.rows.set(`${GUILD}:${CALLER.id}`, profile({ region: "SEA", uid: "123" })),
		);

		expect(fakes.players.rows.get(`${GUILD}:${CALLER.id}`)).toMatchObject({ ign: "Pear", rank: "Quark II", sp: 80, region: null, uid: "123" });
	});

	it("refuses unknown ranks and ambiguous characters", async () => {
		const rank = await run(player("set", { ign: "Pear", rank: "Diamond" }));
		const main = await run(player("set", { ign: "Pear", main: "mi" }));

		expect(rank.body.data.content).toContain("isn't a Strinova rank");
		expect(main.body.data.content).toContain("I don't know a character called **mi**");
		expect(main.fakes.players.rows.size).toBe(0);
	});
});

describe("card art", () => {
	it("shows the first main's picture by default", async () => {
		const { body } = await run(player("set", { ign: "Pear", main: "Bai Mo", main2: "Lawine" }));

		expect(body.data.embeds[0].image).toEqual({ url: "https://w/Bai_Mo.png" });
		expect(body.data.embeds[0].footer.text).toContain("art: Bai Mo");
	});

	it("uses the chosen character instead, and '-' goes back to the default", async () => {
		const chosen = await run(player("set", { art: "ming" }), (f) => f.players.rows.set(`${GUILD}:${CALLER.id}`, profile()));
		const reset = await run(player("set", { art: "-" }), (f) => f.players.rows.set(`${GUILD}:${CALLER.id}`, profile({ art: "Ming" })));

		expect(chosen.body.data.content).toBe(PLAYER_TEXT.saved);
		expect(reset.body.data.content).toBe(PLAYER_TEXT.saved);
		expect(chosen.fakes.players.rows.get(`${GUILD}:${CALLER.id}`)?.art).toBe("Ming");
		expect(chosen.body.data.embeds[0].image).toEqual({ url: "https://w/Ming.png" });
		expect(reset.body.data.embeds[0].image).toEqual({ url: "https://w/Lawine.png" });
	});

	it("has no picture without mains or when the character has no card", async () => {
		const none = await run(player("set", { ign: "Pear" }));
		const missing = await run(player("set", { art: "Michele" }), (f) => f.players.rows.set(`${GUILD}:${CALLER.id}`, profile()));

		expect(none.body.data.embeds[0].image).toBeUndefined();
		expect(missing.body.data.embeds[0].image).toBeUndefined();
	});

	it("autocompletes the art option with characters", async () => {
		const { body } = await run(player("set", { art: "la" }, { type: 4 }, "art"));

		expect(body.data.choices.map((c: { name: string }) => c.name)).toEqual(["Lawine"]);
	});
});

describe("/player show, leaderboard and clear", () => {
	it("posts someone's card publicly, with their avatar", async () => {
		const payload = player("show", { user: FRIEND.id });
		Object.assign(payload.data, { resolved: { users: { [FRIEND.id]: FRIEND } } });
		const { body } = await run(payload, (f) => f.players.rows.set(`${GUILD}:${FRIEND.id}`, profile({ userId: FRIEND.id, ign: "Fren" })));

		expect(body.data.flags).toBeUndefined();
		expect(body.data.embeds[0].title).toBe("Fren");
		expect(body.data.embeds[0].author).toEqual({ name: "Friend", icon_url: `https://cdn.discordapp.com/avatars/${FRIEND.id}/abc.png?size=128` });
		expect(body.data.embeds[0].thumbnail.url).toContain("Rank_Icon_7.png"); // Quark
	});

	it("tells the caller when there is no card", async () => {
		const { body } = await run(player("show"));

		expect(body.data.flags).toBe(64);
		expect(body.data.content).toContain("hasn't made a player card yet");
	});

	it("ranks the server by rank, then SP, leaving out unranked players", async () => {
		const { body } = await run(player("leaderboard"), (f) => {
			f.players.rows.set(`${GUILD}:1`, profile({ userId: "1", ign: "Low", rank: "Atom I", sp: 99 }));
			f.players.rows.set(`${GUILD}:2`, profile({ userId: "2", ign: "Top", rank: "Superstring", sp: 10 }));
			f.players.rows.set(`${GUILD}:3`, profile({ userId: "3", ign: "Mid", rank: "Quark II", sp: 20 }));
			f.players.rows.set(`${GUILD}:4`, profile({ userId: "4", ign: "Mid2", rank: "Quark II", sp: 60 }));
			f.players.rows.set(`${GUILD}:5`, profile({ userId: "5", ign: "New", rank: "Unranked" }));
		});
		const names = [...(body.data.embeds[0].description as string).matchAll(/\*\*(\w+)\*\*/g)].map((m) => m[1]);

		expect(names).toEqual(["Top", "Mid2", "Mid", "Low"]);
	});

	it("deletes the caller's own card", async () => {
		const { body, fakes } = await run(player("clear"), (f) => f.players.rows.set(`${GUILD}:${CALLER.id}`, profile()));

		expect(body.data.content).toBe("Deleted your player card.");
		expect(fakes.players.rows.size).toBe(0);
	});
});

describe("/player autocomplete", () => {
	it("suggests ranks and characters", async () => {
		const rank = await run(player("set", { rank: "neutron" }, { type: 4 }, "rank"));
		const main = await run(player("set", { main2: "mi" }, { type: 4 }, "main2"));

		expect(rank.body.data.choices.map((c: { name: string }) => c.name)).toEqual(["Neutron I", "Neutron II", "Neutron III", "Neutron IV"]);
		expect(main.body.data.choices.map((c: { name: string }) => c.name)).toEqual(["Michele", "Ming"]);
	});
});

describe("D1PlayerStore", () => {
	it("round-trips a card and sorts the leaderboard", async () => {
		const store = new D1PlayerStore(db);
		await store.save("g", profile({ userId: "a", ign: "A", rank: "Proton I", sp: 5, mains: ["Ming", "Lawine"], uid: "42" }));
		await store.save("g", profile({ userId: "b", ign: "B", rank: "Singularity", sp: 0, mains: [] }));
		await store.save("g", profile({ userId: "a", ign: "A2", rank: "Proton I", sp: 7, mains: ["Ming"] }));

		expect(await store.profiles("g", ["a"])).toEqual([
			{ userId: "a", displayName: "LuckyPear04", ign: "A2", uid: null, rank: "Proton I", sp: 7, mains: ["Ming"], art: null, region: null, note: null, updatedAt: 0 },
		]);
		expect((await store.leaderboard("g", 10)).map((p) => p.ign)).toEqual(["B", "A2"]);
		expect(await store.remove("g", "a")).toBe(true);
		expect(await store.remove("g", "a")).toBe(false);
	});
});

describe("Celestia's context", () => {
	it("includes the self-reported player card of people in the conversation", () => {
		const text = buildContext({
			people: [{ id: CALLER.id, name: "LuckyPear04", relation: "caller" }],
			memberNotes: [],
			serverNotes: [],
			players: new Map([[CALLER.id, playerSummary(profile({ region: "SEA" }))]]),
		});

		expect(text).toContain("Strinova (self-reported): IGN Pear, Quark II · 45 SP, mains Lawine, region SEA");
	});

	it("reaches the prompt when the caller has a card", async () => {
		const signer = await makeSigner();
		const fakes = makeDeps();
		fakes.players.rows.set(`${GUILD}:${CALLER.id}`, profile());
		await handleInteraction(await signer.request(command("celestia", { message: "am I good at this game?" })), makeEnv(signer.publicKeyHex), fakes.deps);
		await fakes.settle();

		expect(fakes.generate.mock.calls[0][0].context).toContain("IGN Pear, Quark II · 45 SP");
	});
});
