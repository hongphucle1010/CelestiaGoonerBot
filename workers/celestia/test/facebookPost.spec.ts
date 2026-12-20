import { describe, it, expect, vi } from "vitest";
import { cleanPost, handlePreview, isFacebookPostUrl, MAX_IMAGES, type RawPost } from "../src/facebookPost";
import { makeEnv, MemoryStore } from "./helpers";

const POST = "https://www.facebook.com/groups/472667445598328/posts/1156540860544313/";
const raw: RawPost = {
	finalUrl: POST,
	ogTitle: "Strinova Việt Nam | À thì thế giới Strinova sắp va chạm.. | Facebook",
	ogDescription: "À thì thế giới Strinova sắp va chạm với hành tinh khác... vậy sao chúng ta không...you know 😗👍",
	ogImage: "https://scontent-sin6-3.xx.fbcdn.net/v/t39/936741612_n.jpg?oh=1",
	storyText: "À thì thế giới",
	author: "Every Realm Eika Bedazzles",
	images: ["https://scontent-sin6-3.xx.fbcdn.net/v/t39/936741612_n.jpg?oh=1", "https://evil.example/x.jpg"],
};

describe("isFacebookPostUrl", () => {
	it("accepts public post links only", () => {
		expect(isFacebookPostUrl(POST)).toBe(true);
		expect(isFacebookPostUrl("https://www.facebook.com/NASA/posts/pfbid02abcDEF123/")).toBe(true);
		expect(isFacebookPostUrl("https://www.facebook.com/share/p/1AbCdEf/")).toBe(true);
		for (const bad of [
			"http://www.facebook.com/NASA/posts/pfbid02abcDEF123/",
			"https://facebook.com.evil.io/NASA/posts/pfbid02abcDEF123/",
			"https://www.facebook.com/NASA",
			"https://www.facebook.com/settings",
			"https://example.com/",
			"not a url",
		])
			expect(isFacebookPostUrl(bad), bad).toBe(false);
	});
});

describe("cleanPost", () => {
	it("keeps group, author, text and Facebook pictures only, without duplicates", () => {
		expect(cleanPost(raw, POST)).toEqual({
			url: POST,
			group: "Strinova Việt Nam",
			author: "Every Realm Eika Bedazzles",
			text: raw.ogDescription,
			images: [raw.ogImage],
		});
	});
	it("treats two sizes of one picture as the same picture", () => {
		const big = "https://scontent.xx.fbcdn.net/v/t39/9_n.jpg?ctp=s720x720&oh=a";
		const small = "https://scontent.xx.fbcdn.net/v/t39/9_n.jpg?ctp=p600x600&oh=b";
		expect(cleanPost({ ...raw, images: [big], ogImage: small }, POST)!.images).toEqual([big]);
	});
	it("returns null for a login page or a post with nothing to show", () => {
		expect(cleanPost({ ...raw, ogTitle: "Log in or sign up to view" }, POST)).toBeNull();
		expect(cleanPost({ ...raw, ogDescription: null, storyText: null, ogImage: null, images: [] }, POST)).toBeNull();
	});
	it("falls back to the post text, trims long text and caps pictures", () => {
		const many = Array.from({ length: 9 }, (_, i) => `https://a.fbcdn.net/${i}.jpg`);
		const post = cleanPost({ ...raw, ogDescription: null, storyText: "x".repeat(5000), images: many }, POST)!;
		expect([...post.text!].length).toBe(3500);
		expect(post.images).toHaveLength(MAX_IMAGES);
		expect(cleanPost({ ...raw, author: "Strinova Việt Nam" }, POST)!.author).toBeNull();
	});
});

describe("POST /preview", () => {
	const TOKEN = "relay-secret";
	async function call(body: unknown, options: { token?: string; limit?: string; read?: () => Promise<RawPost> } = {}) {
		const store = new MemoryStore();
		const readPost = vi.fn(options.read ?? (async () => raw));
		const request = new Request("https://celestia.test/preview", {
			method: "POST",
			headers: { Authorization: `Bearer ${options.token ?? TOKEN}`, "Content-Type": "application/json" },
			body: JSON.stringify(body),
		});
		const env = makeEnv("", { RELAY_TOKEN: TOKEN, PREVIEW_DAILY_LIMIT: options.limit ?? "80" });
		const response = await handlePreview(request, env, { readPost, store, now: () => Date.UTC(2026, 11, 20) });
		return { status: response.status, body: (await response.json()) as Record<string, unknown>, readPost, store };
	}

	it("returns the post and counts it against the daily cap", async () => {
		const { status, body, store } = await call({ url: POST });
		expect(status).toBe(200);
		expect(body.post).toMatchObject({ group: "Strinova Việt Nam", author: "Every Realm Eika Bedazzles" });
		expect(store.calls.get("2026-12-20:preview")).toBe(1);
	});
	it("refuses a wrong token, other URLs and calls past the cap, without opening a browser", async () => {
		for (const result of [
			await call({ url: POST }, { token: "wrong" }),
			await call({ url: "https://www.facebook.com/settings" }),
			await call({ url: POST }, { limit: "0" }),
		]) {
			expect(result.status).toBeGreaterThanOrEqual(400);
			expect(result.readPost).not.toHaveBeenCalled();
		}
	});
	it("reports an unreadable page or a browser failure", async () => {
		expect((await call({ url: POST }, { read: async () => ({ ...raw, ogTitle: "Log into Facebook" }) })).status).toBe(422);
		expect(
			(
				await call({ url: POST }, {
					read: async () => {
						throw new Error("net::ERR_TIMED_OUT");
					},
				})
			).status,
		).toBe(502);
		const busy = await call({ url: POST }, {
			read: async () => {
				throw new Error("Unable to create new browser: code: 429: message: Rate limit exceeded");
			},
		});
		expect([busy.status, busy.body]).toEqual([503, { error: "browser_busy" }]);
	});
});
