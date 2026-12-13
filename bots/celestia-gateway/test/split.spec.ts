import { describe, it, expect } from "vitest";
import { MAX_PARTS, splitMessage } from "../src/split.ts";

describe("splitMessage", () => {
	it("keeps a short message whole", () => {
		expect(splitMessage("haiii")).toEqual(["haiii"]);
	});

	it("breaks a long translation at a line", () => {
		const text = `-# 🌐 Vietnamese → English · Minh\n${"a".repeat(1900)}\n${"b".repeat(800)}`;
		const parts = splitMessage(text);
		expect(parts.length).toBe(2);
		expect(parts[1]).toBe("b".repeat(800));
		expect(parts.every((p) => Array.from(p).length <= 2000)).toBe(true);
	});

	it("cuts hard inside a long word, counting emojis as one character", () => {
		expect(splitMessage("😀".repeat(2500)).map((p) => Array.from(p).length)).toEqual([2000, 500]);
	});

	it("stops at four messages and marks the cut", () => {
		const parts = splitMessage("x".repeat(9000));
		expect(parts.length).toBe(MAX_PARTS);
		expect(parts[3].endsWith("…")).toBe(true);
	});
});
