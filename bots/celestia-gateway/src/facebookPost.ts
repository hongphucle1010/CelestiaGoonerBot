/**
 * Facebook text and picture posts. The Worker reads the post in Cloudflare Browser Run
 * (POST /preview, workers/celestia/src/facebookPost.ts); the Gateway downloads the pictures
 * and posts them as attachments, because Facebook's picture links expire after a few days.
 */
import type { RelayConfig } from "./relay.ts";

export interface FacebookPost {
	url: string;
	group: string | null;
	author: string | null;
	text: string | null;
	images: string[];
}

export interface Picture {
	name: string;
	data: Buffer;
}

const PREVIEW_TIMEOUT_MS = 40_000;
const PICTURE_TIMEOUT_MS = 15_000;
const MAX_PICTURE_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_BYTES = 19 * 1024 * 1024;
const FACEBOOK_BLUE = 0x1877f2;
const TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };

/** The post links the Worker accepts (no videos: yt-dlp handles those). */
export function isFacebookPost(url: string): boolean {
	return /^https:\/\/www\.facebook\.com\/(groups\/[\w.-]+\/posts\/\d+|[\w.-]+\/posts\/[\w-]{5,80}|share\/p\/[\w-]{4,40})\/$/.test(url);
}

/** Browser Run's free plan opens one new browser every 20 s. */
export const BUSY_RETRY_MS = 21_000;

/**
 * Asks the Worker to read the post, waiting and trying once more when its browser is busy.
 * Returns the error on any failure (logged by the caller).
 */
export async function fetchFacebookPost(
	config: RelayConfig,
	url: string,
	fetchFn: typeof fetch = fetch,
	wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<{ post: FacebookPost } | { error: string }> {
	const first = await askPreview(config, url, fetchFn);
	if (!("error" in first) || first.error !== "browser_busy") return first;
	await wait(BUSY_RETRY_MS);
	return askPreview(config, url, fetchFn);
}

async function askPreview(config: RelayConfig, url: string, fetchFn: typeof fetch): Promise<{ post: FacebookPost } | { error: string }> {
	try {
		const response = await fetchFn(config.url.replace(/\/relay$/, "/preview"), {
			method: "POST",
			headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json" },
			body: JSON.stringify({ url }),
			signal: AbortSignal.timeout(PREVIEW_TIMEOUT_MS),
		});
		const body = (await response.json().catch(() => ({}))) as { post?: FacebookPost; error?: string };
		if (response.ok && body.post) return { post: body.post };
		return { error: body.error ?? `HTTP ${response.status}` };
	} catch (error) {
		return { error: (error as Error).message };
	}
}

/** Downloads up to 4 pictures; skips anything that is not a small image. Never throws. */
export async function downloadPictures(urls: readonly string[], fetchFn: typeof fetch = fetch): Promise<Picture[]> {
	const pictures: Picture[] = [];
	let total = 0;
	for (const [index, url] of urls.slice(0, 4).entries()) {
		try {
			const response = await fetchFn(url, { signal: AbortSignal.timeout(PICTURE_TIMEOUT_MS) });
			const ext = TYPES[(response.headers.get("content-type") ?? "").split(";")[0].trim()];
			if (!response.ok || !ext) continue;
			const data = Buffer.from(await response.arrayBuffer());
			if (data.length === 0 || data.length > MAX_PICTURE_BYTES || total + data.length > MAX_TOTAL_BYTES) continue;
			total += data.length;
			pictures.push({ name: `fb${index}.${ext}`, data });
		} catch {
			// A missing picture only makes the preview smaller.
		}
	}
	return pictures;
}

/**
 * Discord embeds: the first carries the post, the others only pictures. Embeds with the same
 * URL are shown as one post with a picture gallery.
 */
export function postEmbeds(post: FacebookPost, pictures: readonly Picture[]): object[] {
	const first = {
		color: FACEBOOK_BLUE,
		url: post.url,
		title: post.group ?? "Facebook post",
		...(post.author ? { author: { name: post.author } } : {}),
		...(post.text ? { description: post.text } : {}),
		...(pictures[0] ? { image: { url: `attachment://${pictures[0].name}` } } : {}),
		footer: { text: "Facebook" },
	};
	return [first, ...pictures.slice(1).map((p) => ({ url: post.url, image: { url: `attachment://${p.name}` } }))];
}
