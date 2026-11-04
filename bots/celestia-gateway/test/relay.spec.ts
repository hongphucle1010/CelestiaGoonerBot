import { describe, it, expect, vi } from "vitest";
import { askCelestia, LAGGED } from "../src/relay.ts";
import { loadConfig } from "../src/config.ts";

const config = { url: "https://celestia.test/relay", token: "t".repeat(40) };
const payload = { guildId: "300000000000000001", guildName: "Strinova", userId: "500000000000000001", userName: "Lucky", message: "hi" };

function respond(status: number, body: unknown) {
	return vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status }));
}

describe("askCelestia", () => {
	it("posts the payload with the bearer token and returns the reply", async () => {
		const fetchFn = respond(200, { reply: "ara ara" });

		expect(await askCelestia(config, payload, fetchFn)).toBe("ara ara");
		const [url, init] = fetchFn.mock.calls[0];
		expect(url).toBe(config.url);
		expect((init?.headers as Record<string, string>).Authorization).toBe(`Bearer ${config.token}`);
		expect(JSON.parse(init?.body as string)).toEqual(payload);
	});

	it("passes through the Worker's in-character notice (e.g. daily limit)", async () => {
		expect(await askCelestia(config, payload, respond(200, { error: "unavailable", text: "out of energy" }))).toBe(
			"out of energy",
		);
	});

	it.each([
		["an HTTP error", respond(401, { error: "unauthorized" })],
		["an empty body", respond(200, {})],
		["a network error", vi.fn<typeof fetch>(async () => Promise.reject(new Error("offline")))],
	])("says it lagged on %s", async (_label, fetchFn) => {
		expect(await askCelestia(config, payload, fetchFn)).toBe(LAGGED);
	});
});

describe("loadConfig", () => {
	const valid = {
		DISCORD_BOT_TOKEN: "bot",
		CELESTIA_RELAY_URL: "https://celestia.example.workers.dev/relay",
		CELESTIA_RELAY_TOKEN: "x".repeat(64),
	};

	it("reads a valid configuration", () => {
		expect(loadConfig(valid)).toEqual({ botToken: "bot", relayUrl: valid.CELESTIA_RELAY_URL, relayToken: valid.CELESTIA_RELAY_TOKEN });
	});

	it("lists every problem at once", () => {
		expect(() => loadConfig({ CELESTIA_RELAY_URL: "http://insecure/relay", CELESTIA_RELAY_TOKEN: "short" })).toThrow(
			/DISCORD_BOT_TOKEN[\s\S]*CELESTIA_RELAY_URL[\s\S]*CELESTIA_RELAY_TOKEN/,
		);
	});
});
