import { describe, it, expect } from "vitest";
import { MAX_ONLINE, onlineNow, peopleInvolved, type MemberInfo } from "../src/presence.ts";

function member(id: string, overrides: Partial<MemberInfo> = {}): MemberInfo {
	return { id, name: `user${id}`, bot: false, roles: [], ...overrides };
}

describe("peopleInvolved", () => {
	it("lists the caller first, then the replied-to author and mentions, without bots or duplicates", () => {
		const caller = member("1", { roles: ["Admin", "Nerd"], status: "online", activity: "Strinova" });
		const people = peopleInvolved(
			caller,
			[member("2"), member("1"), member("9", { bot: true })],
			member("3", { status: "idle" }),
		);

		expect(people).toEqual([
			{ id: "1", name: "user1", relation: "caller", roles: ["Admin", "Nerd"], status: "online", activity: "Strinova" },
			{ id: "3", name: "user3", relation: "replied-to", roles: undefined, status: "idle", activity: undefined },
			{ id: "2", name: "user2", relation: "mentioned", roles: undefined, status: undefined, activity: undefined },
		]);
	});

	it("never reports offline or invisible as a status", () => {
		const [caller] = peopleInvolved(member("1", { status: "invisible" }), [], null);

		expect(caller.status).toBeUndefined();
	});
});

describe("onlineNow", () => {
	it("keeps humans who are online, idle or busy, players first", () => {
		const online = onlineNow([
			member("1", { name: "Zed", status: "online" }),
			member("2", { name: "Amy", status: "idle", activity: "Strinova" }),
			member("3", { name: "Off", status: "offline" }),
			member("4", { name: "Bot", status: "online", bot: true }),
			member("5", { name: "Bee", status: "dnd" }),
		]);

		expect(online).toEqual([
			{ name: "Amy", status: "idle", activity: "Strinova" },
			{ name: "Bee", status: "dnd", activity: undefined },
			{ name: "Zed", status: "online", activity: undefined },
		]);
	});

	it(`caps the list at ${MAX_ONLINE}`, () => {
		const many = Array.from({ length: 50 }, (_, i) => member(String(i), { status: "online" }));

		expect(onlineNow(many)).toHaveLength(MAX_ONLINE);
	});

	it("is empty without presence data (intent off)", () => {
		expect(onlineNow([member("1"), member("2")])).toEqual([]);
	});
});
