import { env } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import migration from "../migrations/0001_init.sql?raw";
import { D1Store, HISTORY_RETENTION_MS, MAX_TURNS_PER_CALLER } from "../src/store";

// Runs against the local D1 that the test runtime provides, with the real migration applied.
const db = (env as unknown as { DB: D1Database }).DB;

beforeAll(async () => {
	// Drop comments first: they may contain semicolons.
	const statements = migration
		.replace(/--.*$/gm, "")
		.split(";")
		.map((sql) => sql.trim())
		.filter(Boolean);
	await db.batch(statements.map((sql) => db.prepare(sql)));
});

describe("D1Store", () => {
	it("returns a caller's turns oldest first, separate from other callers", async () => {
		const store = new D1Store(db);
		await store.appendTurns("g1", "alice", [
			{ role: "user", content: "hi" },
			{ role: "assistant", content: "ara" },
		], 1000);
		await store.appendTurns("g1", "bob", [{ role: "user", content: "yo" }], 1000);

		expect(await store.recentTurns("g1", "alice")).toEqual([
			{ role: "user", content: "hi" },
			{ role: "assistant", content: "ara" },
		]);
		expect(await store.recentTurns("g2", "alice")).toEqual([]);
	});

	it(`keeps only the last ${MAX_TURNS_PER_CALLER} turns per caller`, async () => {
		const store = new D1Store(db);
		for (let i = 0; i < MAX_TURNS_PER_CALLER + 4; i++) {
			await store.appendTurns("g1", "carol", [{ role: "user", content: `m${i}` }], 2000);
		}

		const turns = await store.recentTurns("g1", "carol");
		expect(turns).toHaveLength(MAX_TURNS_PER_CALLER);
		expect(turns[0].content).toBe("m4");
		expect(turns.at(-1)?.content).toBe(`m${MAX_TURNS_PER_CALLER + 3}`);
	});

	it("forgets turns older than the retention period", async () => {
		const store = new D1Store(db);
		await store.appendTurns("g1", "dave", [{ role: "user", content: "old" }], 0);
		await store.appendTurns("g1", "erin", [{ role: "user", content: "new" }], HISTORY_RETENTION_MS + 1);

		expect(await store.recentTurns("g1", "dave")).toEqual([]);
	});

	it("counts daily calls and stops at the limit", async () => {
		const store = new D1Store(db);

		expect(await store.takeDailyCall("2026-11-04", 2)).toBe(true);
		expect(await store.takeDailyCall("2026-11-04", 2)).toBe(true);
		expect(await store.takeDailyCall("2026-11-04", 2)).toBe(false);
		expect(await store.takeDailyCall("2026-11-05", 2)).toBe(true);
	});

	it("allows nothing when the limit is 0", async () => {
		expect(await new D1Store(db).takeDailyCall("2026-11-06", 0)).toBe(false);
	});
});
