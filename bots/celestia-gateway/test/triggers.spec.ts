import { describe, it, expect } from "vitest";
import { decide, mentionsBot, parseMention, parseSummon, PendingSummons, typoWarning, withoutMentions } from "../src/triggers.ts";

const BOT = "900000000000000001";

describe("parseSummon", () => {
	it.each([
		["Celestia chan~, tell me something funny", "tell me something funny"],
		["Celestia chan~ tell me something funny", "tell me something funny"],
		["celestia chan~~~ Hi", "Hi"],
		["CELESTIA CHAN Am I Good?", "Am I Good?"],
	])("reads %j", (text, content) => {
		expect(parseSummon(text)).toEqual({ content, typoedName: null });
	});

	it("keeps the text's case (the old bot lowercased it)", () => {
		expect(parseSummon("Celestia chan~ Lemon IS Cool")?.content).toBe("Lemon IS Cool");
	});

	it("treats a bare summon as a greeting", () => {
		expect(parseSummon("Celestia chan~")).toEqual({ content: null, typoedName: null });
	});

	it.each(["Celesia", "Celetia", "Celestai"])("accepts the near-miss %s and reports it", (name) => {
		expect(parseSummon(`${name} chan~ hi`)).toEqual({ content: "hi", typoedName: name });
	});

	it.each(["hello there", "Bob chan~ hi", "Celestia hi", "Cerberus chan~ hi"])("ignores %j", (text) => {
		expect(parseSummon(text)).toBeNull();
	});
});

describe("parseMention", () => {
	it.each([
		[`<@${BOT}> tell me something`, "tell me something"],
		[`<@!${BOT}>, tell me something`, "tell me something"],
		[`<@${BOT}>, Celestia tell me something`, "tell me something"],
		[`<@${BOT}> Celestia chan~ hi`, "hi"],
	])("reads %j", (text, content) => {
		expect(parseMention(text, BOT)?.content).toBe(content);
	});

	it("treats a bare mention as a greeting", () => {
		expect(parseMention(`<@${BOT}>`, BOT)).toEqual({ content: null, typoedName: null });
	});

	it("ignores mentions of someone else and mentions later in the text", () => {
		expect(parseMention("<@111111111111111111> hi", BOT)).toBeNull();
		expect(parseMention(`hi <@${BOT}>`, BOT)).toBeNull();
	});
});

describe("decide", () => {
	function setup() {
		const clock = { now: 0 };
		return { clock, pending: new PendingSummons(() => clock.now, 60_000) };
	}

	it("asks straight away when the summon carries text", () => {
		const { pending } = setup();

		expect(decide("Celestia chan~ hi", BOT, pending, "c:u")).toEqual({ kind: "ask", content: "hi", typoedName: null, via: "summon" });
	});

	it("greets a bare summon, then sends the next message from the same person", () => {
		const { pending } = setup();

		expect(decide("Celestia chan~", BOT, pending, "c:u")).toEqual({ kind: "greet", typoedName: null });
		expect(decide("someone else", BOT, pending, "c:other")).toEqual({ kind: "none" });
		expect(decide("what's up?", BOT, pending, "c:u")).toEqual({ kind: "ask", content: "what's up?", typoedName: null, via: "follow-up" });
		expect(decide("and again", BOT, pending, "c:u")).toEqual({ kind: "none" });
	});

	it("does not take a reply to someone else as the follow-up, and keeps waiting", () => {
		const { pending } = setup();
		decide("Celestia chan~", BOT, pending, "c:u");

		expect(decide("yeah I saw it", BOT, pending, "c:u", false, true)).toEqual({ kind: "none" });
		expect(decide("so what do you think?", BOT, pending, "c:u")).toEqual({
			kind: "ask",
			content: "so what do you think?",
			typoedName: null,
			via: "follow-up",
		});
	});

	it("forgets a summon after the timeout", () => {
		const { clock, pending } = setup();
		decide("Celestia chan~", BOT, pending, "c:u");

		clock.now = 60_001;

		expect(decide("late reply", BOT, pending, "c:u")).toEqual({ kind: "none" });
	});

	it("ignores ordinary chat", () => {
		const { pending } = setup();

		expect(decide("gg wp", BOT, pending, "c:u")).toEqual({ kind: "none" });
	});

	it("prunes expired summons", () => {
		const { clock, pending } = setup();
		pending.arm("a");
		clock.now = 60_001;
		pending.prune();

		expect(pending.size).toBe(0);
	});
});

describe("mentions anywhere and replies to Celestia", () => {
	const fresh = () => new PendingSummons(() => 0, 60_000);

	it("answers a mention in the middle or at the end of a message", () => {
		expect(decide(`what do you think <@${BOT}>?`, BOT, fresh(), "c:u")).toEqual({
			kind: "ask",
			content: "what do you think Celestia?",
			typoedName: null,
			via: "mention",
		});
		expect(decide(`lol <@!${BOT}>`, BOT, fresh(), "c:u").kind).toBe("ask");
	});

	it("answers a reply to one of her messages, even without her name", () => {
		expect(decide("no you're wrong", BOT, fresh(), "c:u", true)).toEqual({
			kind: "ask",
			content: "no you're wrong",
			typoedName: null,
			via: "reply-to-bot",
		});
	});

	it("ignores a reply to her that has no text (e.g. only an image)", () => {
		expect(decide("  ", BOT, fresh(), "c:u", true)).toEqual({ kind: "none" });
	});

	it("still ignores replies to other people that do not mention her", () => {
		expect(decide("agreed", BOT, fresh(), "c:u", false)).toEqual({ kind: "none" });
	});

	it("finds and replaces her mentions only", () => {
		expect(mentionsBot(`hi <@${BOT}>`, BOT)).toBe(true);
		expect(mentionsBot("hi <@111111111111111111>", BOT)).toBe(false);
		expect(withoutMentions(`hey <@${BOT}>  and <@111111111111111111>`, BOT)).toBe(
			"hey Celestia and <@111111111111111111>",
		);
	});
});

describe("typoWarning", () => {
	it("calls out the misspelt name, and says nothing otherwise", () => {
		expect(typoWarning("Celesia")).toBe("dumbass, it's Celestia, not Celesia.");
		expect(typoWarning(null)).toBeNull();
	});
});
