import { describe, it, expect } from "vitest";
import {
	DEFAULT_SETTINGS,
	isPauseRequest,
	loadSpontaneousSettings,
	reactionFor,
	Spontaneity,
	type SpontaneousSettings,
} from "../src/spontaneous.ts";

const BOT = "900000000000000001";
const CH = "1454865743626633429";
const MIN = 60_000;

function setup(overrides: Partial<SpontaneousSettings> = {}, roll = 0) {
	let now = Date.UTC(2026, 11, 17, 12, 0);
	const settings: SpontaneousSettings = { ...DEFAULT_SETTINGS, channels: new Set([CH]), ...overrides };
	const s = new Spontaneity(settings, () => now, () => roll);
	return { s, advance: (ms: number) => (now += ms) };
}

/** Six messages from two people, a few seconds apart; `look` is true if any of them led to a look. */
function chat(s: Spontaneity, advance: (ms: number) => void, text = "ok", count = 6) {
	let look = false;
	for (let i = 0; i < count; i++) {
		advance(5_000);
		look = s.observe(CH, i % 2 ? "a" : "b", text, false).look || look;
	}
	return { look };
}

describe("reactionFor", () => {
	it("picks her emoji from words and symbols, in English and Vietnamese", () => {
		expect(reactionFor("LMAO 💀")).toBe("celestia_laugh");
		expect(reactionFor("huhu thua rồi")).toBe("celestia_cry");
		expect(reactionFor("gg ez")).toBe("celestia_hype");
		expect(reactionFor("đói quá")).toBe("celestia_yum");
		expect(reactionFor("buồn ngủ vl")).toBe("celestia_cry"); // "buồn" alone is sad; laugh/cry come first
		expect(reactionFor("đi ngủ đây")).toBe("celestia_exhausted");
	});
	it("ignores parts of other words", () => {
		expect(reactionFor("lollipop")).toBeNull();
		expect(reactionFor("eaten? the gaming chair")).toBeNull();
		expect(reactionFor("Agg")).toBeNull();
	});
});

describe("isPauseRequest", () => {
	it("accepts her name or a mention followed by quiet words", () => {
		for (const t of ["Celestia, quiet", "celestia chan~ shut up", `<@${BOT}> please be quiet`, "Celestia im lặng"])
			expect(isPauseRequest(t, BOT), t).toBe(true);
	});
	it("does not trigger on normal talk", () => {
		for (const t of ["quiet day today", "Celestia is quiet lol", "Celestia chan~ what's up"]) expect(isPauseRequest(t, BOT), t).toBe(false);
	});
});

describe("Spontaneity", () => {
	it("never looks in a quiet room or a channel that is not allowed", () => {
		const { s, advance } = setup();
		expect(chat(s, advance, "ok", 5).look).toBe(false);
		expect(s.observe("123456789012345678", "a", "ok", false).look).toBe(false);
	});

	it("looks once the chat is lively, then waits", () => {
		const { s, advance } = setup();
		expect(chat(s, advance).look).toBe(true);
		advance(10_000);
		expect(s.observe(CH, "a", "ok", false).look).toBe(false); // look gap
		advance(6 * MIN);
		expect(chat(s, advance).look).toBe(true); // passed before, so only the gap applies
		s.spoke(CH, true);
		advance(30 * MIN);
		expect(chat(s, advance).look).toBe(false); // 45 min cooldown after speaking
		advance(16 * MIN);
		expect(chat(s, advance).look).toBe(true);
	});

	it("never looks at a reply to someone else, but may still react to it", () => {
		const { s, advance } = setup();
		for (let i = 0; i < 6; i++) {
			advance(5_000);
			expect(s.observe(CH, i % 2 ? "a" : "b", "ok", false, true).look).toBe(false);
		}
		advance(5_000);
		const replyToSomeone = s.observe(CH, "a", "lmao who?", false, true);
		expect(replyToSomeone.look).toBe(false);
		expect(replyToSomeone.reaction).toBe("celestia_laugh");
		advance(5_000);
		expect(s.observe(CH, "b", "who?", false).look).toBe(true); // the chat still counts as lively
	});

	it("needs two people, ignores addressed messages, and stops when paused", () => {
		const { s, advance } = setup();
		for (let i = 0; i < 8; i++) {
			advance(5_000);
			expect(s.observe(CH, "a", "ok", false).look).toBe(false);
		}
		advance(5_000);
		expect(s.observe(CH, "b", "Celestia chan~ hi", true).look).toBe(false);
		s.pause(CH);
		expect(chat(s, advance, "lmao").look).toBe(false);
		expect(s.observe(CH, "a", "lmao", false).reaction).toBeNull();
		advance(3 * 60 * MIN);
		expect(chat(s, advance).look).toBe(true);
	});

	it("respects the chance, doubled for topics", () => {
		const { s, advance } = setup({}, 0.15); // above 10%, below 20%
		expect(chat(s, advance, "ok").look).toBe(false);
		expect(chat(s, advance, "who's better, Lawine or Bai Mo?").look).toBe(true);
	});

	it("caps looks and replies per day", () => {
		const { s, advance } = setup({ maxLooksPerDay: 2, maxRepliesPerDay: 1 });
		expect(chat(s, advance).look).toBe(true);
		advance(6 * MIN);
		expect(chat(s, advance).look).toBe(true);
		advance(6 * MIN);
		expect(chat(s, advance).look).toBe(false);

		const other = setup({ maxRepliesPerDay: 1 });
		other.s.spoke(CH, true);
		other.advance(60 * MIN);
		expect(chat(other.s, other.advance).look).toBe(false);
	});

	it("reacts by chance with a gap between reactions", () => {
		const { s, advance } = setup();
		advance(1_000);
		expect(s.observe(CH, "a", "lmao", false).reaction).toBe("celestia_laugh");
		advance(1_000);
		expect(s.observe(CH, "b", "lmao", false).reaction).toBeNull();
		advance(3 * MIN);
		expect(s.observe(CH, "b", "gg", false).reaction).toBe("celestia_hype");
		expect(setup({}, 0.2).s.observe(CH, "a", "lmao", false).reaction).toBe("celestia_laugh"); // 25% chance
		expect(setup({}, 0.3).s.observe(CH, "a", "lmao", false).reaction).toBeNull();
	});
});

describe("loadSpontaneousSettings", () => {
	it("is off without channels and reads the chance", () => {
		expect(loadSpontaneousSettings({}).channels.size).toBe(0);
		const s = loadSpontaneousSettings({ SPONTANEOUS_CHANNELS: ` ${CH}, nope `, SPONTANEOUS_CHANCE: "0.2" });
		expect([...s.channels]).toEqual([CH]);
		expect(s.chance).toBe(0.2);
		expect(loadSpontaneousSettings({ SPONTANEOUS_CHANCE: "2" }).chance).toBe(DEFAULT_SETTINGS.chance);
		expect(loadSpontaneousSettings({ SPONTANEOUS_REACT_CHANCE: "0.5" }).reactChance).toBe(0.5);
		expect(loadSpontaneousSettings({ SPONTANEOUS_REACT_CHANCE: "" }).reactChance).toBe(DEFAULT_SETTINGS.reactChance);
	});
});
