import { describe, it, expect } from "vitest";
import { writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import {
	downloadVideo,
	previewLinks,
	loadPreviewSettings,
	previewsAllowed,
	MAX_UPLOAD_BYTES,
	previewText,
	SerialQueue,
	ytDlpArgs,
	type Runner,
} from "../src/linkPreview.ts";

describe("previewLinks", () => {
	it("finds Instagram reels, posts and TV links in any common form", () => {
		const text =
			"look https://www.instagram.com/reel/Dfosppwv5Lp/?igsh=abc and https://instagram.com/for_everyoung10/p/DhC97llker8/ lol";
		expect(previewLinks(text)).toEqual([
			{ site: "instagram", url: "https://www.instagram.com/reel/Dfosppwv5Lp/", id: "Dfosppwv5Lp" },
			{ site: "instagram", url: "https://www.instagram.com/p/DhC97llker8/", id: "DhC97llker8" },
		]);
		expect(previewLinks("https://m.instagram.com/reels/DebUZggI-59")[0].url).toBe("https://www.instagram.com/reel/DebUZggI-59/");
		expect(previewLinks("https://www.instagram.com/tv/DdYldtkv2HZ/")[0].id).toBe("DdYldtkv2HZ");
	});
	it("finds Facebook videos, reels, share links and posts", () => {
		const url = (text: string) => previewLinks(text)[0]?.url;
		expect(url("https://www.facebook.com/NASA/videos/whats-up-for-december-2026/1196498732708107/?ref=x")).toBe(
			"https://www.facebook.com/NASA/videos/1196498732708107/",
		);
		expect(url("https://m.facebook.com/watch/?v=123456789&t=3")).toBe("https://www.facebook.com/watch/?v=123456789");
		expect(url("https://www.facebook.com/reel/987654321")).toBe("https://www.facebook.com/reel/987654321/");
		expect(url("https://fb.watch/abCD12_x/")).toBe("https://fb.watch/abCD12_x/");
		expect(url("https://www.facebook.com/share/v/1AbCdEf/")).toBe("https://www.facebook.com/share/v/1AbCdEf/");
		expect(url("https://web.facebook.com/groups/strinovavietnam/permalink/1156540860544313/")).toBe(
			"https://www.facebook.com/groups/strinovavietnam/posts/1156540860544313/",
		);
		expect(url("https://www.facebook.com/NASA/posts/pfbid02abcDEF123")).toBe("https://www.facebook.com/NASA/posts/pfbid02abcDEF123/");
		expect(previewLinks("https://www.facebook.com/x/videos/1")[0].site).toBe("facebook");
	});
	it("turns a group feed link that highlights a post into that post's link", () => {
		const link = previewLinks(
			"https://www.facebook.com/groups/472667445598328/?multi_permalinks=1156540860544313&hoisted_section_header_type=recently_seen",
		)[0];
		expect(link).toEqual({
			site: "facebook",
			url: "https://www.facebook.com/groups/472667445598328/posts/1156540860544313/",
			id: "1156540860544313",
		});
	});
	it("skips <no-preview> links, profiles, plain pages, other sites, duplicates and extra links", () => {
		expect(previewLinks("<https://www.instagram.com/reel/Dfosppwv5Lp/>")).toEqual([]);
		expect(previewLinks("https://www.instagram.com/for_everyoung10/")).toEqual([]);
		expect(previewLinks("https://www.facebook.com/NASA https://www.facebook.com/groups/strinovavietnam/")).toEqual([]);
		expect(previewLinks("https://notinstagram.com/reel/Dfosppwv5Lp/ https://facebook.com.evil.io/reel/1")).toEqual([]);
		const many = ["A1aaaaa", "A1aaaaa", "B2bbbbb", "C3ccccc"].map((c) => `https://www.instagram.com/reel/${c}/`).join(" ");
		expect(previewLinks(many).map((l) => l.id)).toEqual(["A1aaaaa", "B2bbbbb"]);
	});
});

describe("ytDlpArgs", () => {
	it("asks for one MP4 under the upload limit and ends with the URL", () => {
		const args = ytDlpArgs("https://www.instagram.com/reel/X1xxxxx/", "/tmp/d");
		expect(args.at(-1)).toBe("https://www.instagram.com/reel/X1xxxxx/");
		expect(args).toContain("--max-filesize");
		expect(args).toContain(String(MAX_UPLOAD_BYTES));
		expect(args[args.indexOf("-f") + 1]).toContain("[height<=720]");
		expect(args[args.indexOf("-o") + 1]).toBe(join("/tmp/d", "video.%(ext)s"));
	});
});

const link = { site: "instagram" as const, url: "https://www.instagram.com/reel/X1xxxxx/", id: "X1xxxxx" };

/** A fake yt-dlp that writes the given files into the output folder. */
function fakeYtDlp(files: Record<string, string | Buffer>): Runner {
	return async (_cmd, args) => {
		const dir = dirname(args[args.indexOf("-o") + 1]);
		for (const [name, body] of Object.entries(files)) await writeFile(join(dir, name), body);
	};
}

describe("downloadVideo", () => {
	it("returns the file with author and caption, and cleanup removes it", async () => {
		const info = JSON.stringify({ uploader_id: "47598283663", channel: "for_everyoung10", uploader: "장원영 WONYOUNG", description: "\nhello 🎀\nsecond line" });
		const video = await downloadVideo(link, { ytDlp: "yt-dlp", run: fakeYtDlp({ "video.mp4": "abc", "video.info.json": info }) });
		expect(video).toMatchObject({ bytes: 3, author: "for_everyoung10", caption: "hello 🎀\nsecond line" });
		expect(existsSync(video!.file)).toBe(true);
		await video!.cleanup();
		expect(existsSync(video!.file)).toBe(false);
	});
	it("is null, with a reason, for photos, failures and files over the limit", async () => {
		const reasons: string[] = [];
		const onError = (r: string) => reasons.push(r);
		expect(await downloadVideo(link, { ytDlp: "yt-dlp", run: fakeYtDlp({ "video.info.json": "{}" }), onError })).toBeNull();
		const blocked: Runner = async () => {
			throw new Error("login required");
		};
		expect(await downloadVideo(link, { ytDlp: "yt-dlp", run: blocked, onError })).toBeNull();
		const big = Buffer.alloc(MAX_UPLOAD_BYTES + 1);
		expect(await downloadVideo(link, { ytDlp: "yt-dlp", run: fakeYtDlp({ "video.mp4": big }), onError })).toBeNull();
		expect(reasons).toHaveLength(3);
		expect(reasons[1]).toContain("login required");
	});
});

describe("previewText", () => {
	it("credits the author, links without a second preview and shows the caption's first line", () => {
		expect(previewText(link, { author: "for_everyoung10", caption: "\nhello 🎀\nmore" })).toBe(
			"📸 **@for\\_everyoung10** · [Instagram](<https://www.instagram.com/reel/X1xxxxx/>)\n-# hello 🎀",
		);
		expect(previewText(link, { author: null, caption: null })).toBe("📸 Instagram · [Instagram](<https://www.instagram.com/reel/X1xxxxx/>)");
		expect([...previewText(link, { author: null, caption: "x".repeat(500) }).split("\n")[1]].length).toBe(203);
		const fb = { site: "facebook" as const, url: "https://www.facebook.com/NASA/videos/1/", id: "1" };
		expect(previewText(fb, { author: "NASA - National Aeronautics", caption: null })).toBe(
			"📘 **NASA - National Aeronautics** · [Facebook](<https://www.facebook.com/NASA/videos/1/>)",
		);
	});
});

describe("settings and queue", () => {
	it("runs in whole servers and single channels, and is off without either", () => {
		const off = loadPreviewSettings({});
		expect(previewsAllowed(off, "1454865742729056363", "1584161562040471632")).toBe(false);
		const server = loadPreviewSettings({ PREVIEW_GUILDS: "1454865742729056363", PREVIEW_CHANNELS: "1584161562040471699" });
		expect(previewsAllowed(server, "1454865742729056363", "1454865743626633429")).toBe(true);
		expect(previewsAllowed(server, "900000000000000000", "1584161562040471699")).toBe(true);
		expect(previewsAllowed(server, "900000000000000000", "1454865743626633429")).toBe(false);
		expect(loadPreviewSettings({}).channels.size).toBe(0);
		const s = loadPreviewSettings({ PREVIEW_CHANNELS: "1584161562040471632, x", YTDLP_PATH: " /usr/local/bin/yt-dlp " });
		expect([...s.channels]).toEqual(["1584161562040471632"]);
		expect(s.ytDlp).toBe("/usr/local/bin/yt-dlp");
	});
	it("runs one job at a time and drops jobs past the limit", async () => {
		const queue = new SerialQueue();
		const order: number[] = [];
		let release!: () => void;
		const gate = new Promise<void>((r) => (release = r));
		expect(queue.push(async () => { await gate; order.push(1); })).toBe(true);
		expect(queue.push(async () => { order.push(2); })).toBe(true);
		expect(queue.push(async () => { throw new Error("x"); })).toBe(true);
		expect(queue.push(async () => { order.push(4); })).toBe(false);
		release();
		await new Promise((r) => setTimeout(r, 10));
		expect(order).toEqual([1, 2]);
		expect(queue.push(async () => { order.push(5); })).toBe(true);
		await new Promise((r) => setTimeout(r, 10));
		expect(order).toEqual([1, 2, 5]);
	});
});
