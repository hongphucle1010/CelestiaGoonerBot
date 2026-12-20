import { describe, it, expect } from "vitest";
import { writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import {
	downloadVideo,
	instagramLinks,
	loadPreviewSettings,
	MAX_UPLOAD_BYTES,
	previewText,
	SerialQueue,
	ytDlpArgs,
	type Runner,
} from "../src/linkPreview.ts";

describe("instagramLinks", () => {
	it("finds reels, posts and TV links in any common form", () => {
		const text =
			"look https://www.instagram.com/reel/Dfosppwv5Lp/?igsh=abc and https://instagram.com/for_everyoung10/p/DhC97llker8/ lol";
		expect(instagramLinks(text)).toEqual([
			{ url: "https://www.instagram.com/reel/Dfosppwv5Lp/", shortcode: "Dfosppwv5Lp" },
			{ url: "https://www.instagram.com/p/DhC97llker8/", shortcode: "DhC97llker8" },
		]);
		expect(instagramLinks("https://m.instagram.com/reels/DebUZggI-59")[0].url).toBe("https://www.instagram.com/reel/DebUZggI-59/");
		expect(instagramLinks("https://www.instagram.com/tv/DdYldtkv2HZ/")[0].shortcode).toBe("DdYldtkv2HZ");
	});
	it("skips <no-preview> links, profiles, other sites, duplicates and extra links", () => {
		expect(instagramLinks("<https://www.instagram.com/reel/Dfosppwv5Lp/>")).toEqual([]);
		expect(instagramLinks("https://www.instagram.com/for_everyoung10/")).toEqual([]);
		expect(instagramLinks("https://notinstagram.com/reel/Dfosppwv5Lp/")).toEqual([]);
		const many = ["A1aaaaa", "A1aaaaa", "B2bbbbb", "C3ccccc"].map((c) => `https://www.instagram.com/reel/${c}/`).join(" ");
		expect(instagramLinks(many).map((l) => l.shortcode)).toEqual(["A1aaaaa", "B2bbbbb"]);
	});
});

describe("ytDlpArgs", () => {
	it("asks for one MP4 under the upload limit and ends with the URL", () => {
		const args = ytDlpArgs("https://www.instagram.com/reel/X1xxxxx/", "/tmp/d");
		expect(args.at(-1)).toBe("https://www.instagram.com/reel/X1xxxxx/");
		expect(args).toContain("--max-filesize");
		expect(args).toContain(String(MAX_UPLOAD_BYTES));
		expect(args[args.indexOf("-o") + 1]).toBe(join("/tmp/d", "video.%(ext)s"));
	});
});

const link = { url: "https://www.instagram.com/reel/X1xxxxx/", shortcode: "X1xxxxx" };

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
	});
});

describe("settings and queue", () => {
	it("is off without channels", () => {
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
