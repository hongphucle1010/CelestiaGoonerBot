import { describe, it, expect } from "vitest";
import { verifyDiscordSignature } from "../src/verify";
import { makeSigner } from "./helpers";

describe("verifyDiscordSignature", () => {
	it("accepts a signature over timestamp + body", async () => {
		const signer = await makeSigner();
		const signature = await signer.sign("123", '{"type":1}');

		expect(await verifyDiscordSignature(signer.publicKeyHex, signature, "123", '{"type":1}')).toBe(true);
	});

	it.each([
		["a changed body", "123", '{"type":2}'],
		["a changed timestamp", "124", '{"type":1}'],
	])("rejects %s", async (_label, timestamp, body) => {
		const signer = await makeSigner();
		const signature = await signer.sign("123", '{"type":1}');

		expect(await verifyDiscordSignature(signer.publicKeyHex, signature, timestamp, body)).toBe(false);
	});

	it("rejects a signature made with another key", async () => {
		const [signer, other] = await Promise.all([makeSigner(), makeSigner()]);
		const signature = await other.sign("123", "{}");

		expect(await verifyDiscordSignature(signer.publicKeyHex, signature, "123", "{}")).toBe(false);
	});

	it.each([
		["missing headers", null, null],
		["a non-hex signature", "zz", "123"],
		["a short signature", "abcd", "123"],
	])("rejects %s", async (_label, signature, timestamp) => {
		const signer = await makeSigner();

		expect(await verifyDiscordSignature(signer.publicKeyHex, signature, timestamp, "{}")).toBe(false);
	});

	it("rejects everything when the configured public key is malformed", async () => {
		const signer = await makeSigner();
		const signature = await signer.sign("123", "{}");

		expect(await verifyDiscordSignature("not-a-key", signature, "123", "{}")).toBe(false);
	});
});
