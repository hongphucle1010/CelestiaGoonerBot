/**
 * Instagram video previews. Instagram gives Discord a picture and a title, never a playable
 * video, so the Gateway downloads the post's video with yt-dlp (installed in the Docker
 * image) and Celestia replies with the file attached. No login, no AI, no Worker call.
 * Any failure (blocked, private, photo only, too big) means she stays quiet and Discord's
 * normal preview stays.
 */
import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Discord's default upload limit is 20 MiB for bots too (2026); keep a margin. */
export const MAX_UPLOAD_BYTES = 19 * 1024 * 1024;
export const MAX_LINKS_PER_MESSAGE = 2;
export const DOWNLOAD_TIMEOUT_MS = 90_000;
/** Downloads run one at a time on the small container; more waiting than this are dropped. */
export const MAX_QUEUED = 3;
const MAX_CAPTION = 200;

export interface InstagramLink {
	/** Canonical post URL handed to yt-dlp. */
	url: string;
	shortcode: string;
}

/**
 * Instagram post, reel and TV links in a message, at most MAX_LINKS_PER_MESSAGE, without
 * duplicates. Links in <angle brackets> are skipped: in Discord that means "no preview".
 */
export function instagramLinks(text: string): InstagramLink[] {
	const pattern = /(<)?https?:\/\/(?:www\.|m\.)?instagram\.com\/(?:[\w.]+\/)?(reels?|p|tv)\/([\w-]{5,40})[^\s>]*(>)?/gi;
	const links: InstagramLink[] = [];
	for (const match of text.matchAll(pattern)) {
		if (match[1] && match[4]) continue;
		const shortcode = match[3];
		if (links.some((l) => l.shortcode === shortcode)) continue;
		const kind = match[2].toLowerCase() === "p" ? "p" : "reel";
		links.push({ url: `https://www.instagram.com/${kind}/${shortcode}/`, shortcode });
		if (links.length === MAX_LINKS_PER_MESSAGE) break;
	}
	return links;
}

/** yt-dlp arguments: the first video only, MP4 under the upload limit, plus an info file. */
export function ytDlpArgs(url: string, dir: string): string[] {
	const max = MAX_UPLOAD_BYTES;
	return [
		"--no-playlist",
		"--playlist-items",
		"1",
		"--no-warnings",
		"--quiet",
		"--no-progress",
		"--no-cache-dir",
		"--no-part",
		"-f",
		`best[ext=mp4][filesize<${max}]/best[ext=mp4][filesize_approx<${max}]/best[ext=mp4]/best`,
		"--max-filesize",
		String(max),
		"--write-info-json",
		"-o",
		join(dir, "video.%(ext)s"),
		url,
	];
}

export type Runner = (command: string, args: string[], timeoutMs: number) => Promise<void>;

/** Runs a program without a shell (arguments are never parsed as shell code). */
export const runFile: Runner = (command, args, timeoutMs) =>
	new Promise((resolve, reject) => {
		execFile(command, args, { timeout: timeoutMs, maxBuffer: 1024 * 1024 }, (error, _stdout, stderr) => {
			if (error) reject(new Error(`${error.message.split("\n")[0]} ${String(stderr).trim().slice(0, 300)}`));
			else resolve();
		});
	});

export interface Video {
	file: string;
	bytes: number;
	author: string | null;
	caption: string | null;
	/** Deletes the temporary folder; call it after the upload. */
	cleanup(): Promise<void>;
}

/** Downloads the post's video, or returns null with the reason in `onError`. Never throws. */
export async function downloadVideo(
	link: InstagramLink,
	options: { ytDlp: string; run?: Runner; onError?: (reason: string) => void },
): Promise<Video | null> {
	const run = options.run ?? runFile;
	const fail = (reason: string) => {
		options.onError?.(reason);
		return null;
	};
	let dir: string;
	try {
		dir = await mkdtemp(join(tmpdir(), "celestia-ig-"));
	} catch (error) {
		return fail(`temp folder: ${(error as Error).message}`);
	}
	const cleanup = () => rm(dir, { recursive: true, force: true });
	try {
		await run(options.ytDlp, ytDlpArgs(link.url, dir), DOWNLOAD_TIMEOUT_MS);
		const files = await readdir(dir);
		const video = files.find((f) => f.startsWith("video.") && /\.(mp4|mov|webm)$/i.test(f));
		if (!video) {
			await cleanup();
			return fail("no video in the post (photo, or over the size limit)");
		}
		const file = join(dir, video);
		const { size } = await stat(file);
		if (size === 0 || size > MAX_UPLOAD_BYTES) {
			await cleanup();
			return fail(`video is ${size} bytes`);
		}
		const info = await readInfo(dir, files);
		return { file, bytes: size, ...info, cleanup };
	} catch (error) {
		await cleanup();
		return fail((error as Error).message);
	}
}

async function readInfo(dir: string, files: string[]): Promise<{ author: string | null; caption: string | null }> {
	const name = files.find((f) => f.endsWith(".info.json"));
	if (!name) return { author: null, caption: null };
	try {
		const info = JSON.parse(await readFile(join(dir, name), "utf8")) as Record<string, unknown>;
		const text = (key: string) => (typeof info[key] === "string" && (info[key] as string).trim() ? (info[key] as string).trim() : null);
		// yt-dlp: "channel" is the @username, "uploader" the display name, "uploader_id" a number.
		return { author: text("channel") ?? text("uploader"), caption: text("description") };
	} catch {
		return { author: null, caption: null };
	}
}

/** The message text above the video: who posted it, a link without a second preview, the caption's start. */
export function previewText(link: InstagramLink, video: Pick<Video, "author" | "caption">): string {
	const who = video.author ? `**@${video.author.replace(/[*_~`|\\]/g, "\\$&")}**` : "Instagram";
	const lines = [`📸 ${who} · [Instagram](<${link.url}>)`];
	const first = video.caption?.split("\n").find((line) => line.trim())?.trim();
	if (first) {
		const clipped = [...first].length > MAX_CAPTION ? `${[...first].slice(0, MAX_CAPTION - 1).join("")}…` : first;
		lines.push(`-# ${clipped}`);
	}
	return lines.join("\n");
}

/** PREVIEW_CHANNELS (comma-separated channel IDs; empty = off) and YTDLP_PATH. */
export function loadPreviewSettings(env: Record<string, string | undefined>): { channels: ReadonlySet<string>; ytDlp: string } {
	const channels = new Set(
		(env.PREVIEW_CHANNELS ?? "")
			.split(",")
			.map((id) => id.trim())
			.filter((id) => /^\d{17,20}$/.test(id)),
	);
	return { channels, ytDlp: env.YTDLP_PATH?.trim() || "yt-dlp" };
}

/** Runs jobs one at a time; returns false (and drops the job) when too many are waiting. */
export class SerialQueue {
	private tail: Promise<void> = Promise.resolve();
	private waiting = 0;

	push(job: () => Promise<void>): boolean {
		if (this.waiting >= MAX_QUEUED) return false;
		this.waiting++;
		this.tail = this.tail.then(async () => {
			try {
				await job();
			} catch {
				// Jobs log their own failures; the queue keeps going.
			} finally {
				this.waiting--;
			}
		});
		return true;
	}
}
