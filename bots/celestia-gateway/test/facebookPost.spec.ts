import { describe, it, expect, vi } from "vitest";
import { downloadPictures, fetchFacebookPost, isFacebookPost, postEmbeds, type FacebookPost } from "../src/facebookPost.ts";

const post: FacebookPost = {
	url: "https://www.facebook.com/groups/472667445598328/posts/1156540860544313/",
	group: "Strinova Việt Nam",
	author: "Every Realm Eika Bedazzles",
	text: "À thì thế giới Strinova… 😗👍",
	images: ["https://a.fbcdn.net/1.jpg", "https://a.fbcdn.net/2.jpg"],
};
const config = { url: "https://celestia.test/relay", token: "secret" };

describe("isFacebookPost", () => {
	it("matches the post links the Worker accepts, not videos", () => {
		expect(isFacebookPost(post.url)).toBe(true);
		expect(isFacebookPost("https://www.facebook.com/NASA/posts/pfbid02abcDEF123/")).toBe(true);
		expect(isFacebookPost("https://www.facebook.com/share/p/1AbCdEf/")).toBe(true);
		expect(isFacebookPost("https://www.facebook.com/NASA/videos/1196498732708107/")).toBe(false);
		expect(isFacebookPost("https://www.facebook.com/reel/987654321/")).toBe(false);
	});
});

describe("fetchFacebookPost", () => {
	it("calls /preview with the relay token and returns the post", async () => {
		const fetchFn = vi.fn(async () => Response.json({ post }));
		expect(await fetchFacebookPost(config, post.url, fetchFn as unknown as typeof fetch)).toEqual({ post });
		const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toBe("https://celestia.test/preview");
		expect((init.headers as Record<string, string>).Authorization).toBe("Bearer secret");
		expect(JSON.parse(init.body as string)).toEqual({ url: post.url });
	});
	it("waits and tries once more when the Worker's browser is busy", async () => {
		const answers = [Response.json({ error: "browser_busy" }, { status: 503 }), Response.json({ post })];
		const fetchFn = vi.fn(async () => answers.shift()!);
		const wait = vi.fn(async () => {});
		expect(await fetchFacebookPost(config, post.url, fetchFn as unknown as typeof fetch, wait)).toEqual({ post });
		expect(wait).toHaveBeenCalledWith(21_000);
		expect(fetchFn).toHaveBeenCalledTimes(2);
	});
	it("returns the error for refusals and network failures", async () => {
		const refused = vi.fn(async () => Response.json({ error: "daily_limit" }, { status: 429 }));
		expect(await fetchFacebookPost(config, post.url, refused as unknown as typeof fetch)).toEqual({ error: "daily_limit" });
		const broken = vi.fn(async () => {
			throw new Error("timeout");
		});
		expect(await fetchFacebookPost(config, post.url, broken as unknown as typeof fetch)).toEqual({ error: "timeout" });
	});
});

describe("downloadPictures", () => {
	it("keeps real images and skips failures, other types and oversized files", async () => {
		const fetchFn = vi.fn(async (url: string) => {
			if (url.endsWith("1.jpg")) return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/jpeg" } });
			if (url.endsWith("2.jpg")) return new Response("<html>", { headers: { "content-type": "text/html" } });
			if (url.endsWith("3.jpg")) return new Response(new Uint8Array(9 * 1024 * 1024), { headers: { "content-type": "image/png" } });
			throw new Error("boom");
		});
		const pictures = await downloadPictures(["https://a/1.jpg", "https://a/2.jpg", "https://a/3.jpg", "https://a/4.jpg"], fetchFn as unknown as typeof fetch);
		expect(pictures.map((p) => [p.name, p.data.length])).toEqual([["fb0.jpg", 3]]);
	});
});

describe("postEmbeds", () => {
	it("puts the post in the first embed and extra pictures in a gallery", () => {
		const pictures = [
			{ name: "fb0.jpg", data: Buffer.from("a") },
			{ name: "fb2.png", data: Buffer.from("b") },
		];
		expect(postEmbeds(post, pictures)).toEqual([
			{
				color: 0x1877f2,
				url: post.url,
				title: "Strinova Việt Nam",
				author: { name: "Every Realm Eika Bedazzles" },
				description: post.text,
				image: { url: "attachment://fb0.jpg" },
				footer: { text: "Facebook" },
			},
			{ url: post.url, image: { url: "attachment://fb2.png" } },
		]);
	});
	it("still works without author, text or pictures", () => {
		const [embed] = postEmbeds({ ...post, group: null, author: null, text: null, images: [] }, []);
		expect(embed).toEqual({ color: 0x1877f2, url: post.url, title: "Facebook post", footer: { text: "Facebook" } });
	});
});
