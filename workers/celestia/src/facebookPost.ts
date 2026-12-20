/**
 * Facebook text and picture posts for the Gateway's link previews (bots/celestia-gateway).
 * Facebook shows public posts only to real browsers (Discord's preview crawler gets a login
 * page), so POST /preview opens the post in Cloudflare Browser Run (src/browser.ts), logged
 * out, and returns the group, author, text and pictures. The bot never pretends to be
 * another crawler. Browser Run's free plan gives 10 browser minutes a day; about 5 s a post.
 */
import type { CelestiaEnv } from "./env";
import { BEARER, json, safeEqual } from "./relay";
import type { Store } from "./store";
import { utcDay } from "./interactions";

export const MAX_TEXT = 3500;
export const MAX_IMAGES = 4;

/** What the browser read from the page, before any checks. */
export interface RawPost {
	finalUrl: string;
	ogTitle: string | null;
	ogDescription: string | null;
	ogImage: string | null;
	storyText: string | null;
	author: string | null;
	images: string[];
}

export interface FacebookPost {
	url: string;
	/** The group or Page the post is in, when the title names one. */
	group: string | null;
	author: string | null;
	text: string | null;
	images: string[];
}

export type PostReader = (url: string) => Promise<RawPost>;

/** Only public post links on facebook.com go to the browser. */
export function isFacebookPostUrl(value: string): boolean {
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		return false;
	}
	return (
		url.protocol === "https:" &&
		url.hostname === "www.facebook.com" &&
		/^\/(groups\/[\w.-]+\/posts\/\d+|[\w.-]+\/posts\/[\w-]{5,80}|share\/p\/[\w-]{4,40}|permalink\.php)\/?$/.test(url.pathname)
	);
}

const isPicture = (src: string) => {
	try {
		const url = new URL(src);
		return url.protocol === "https:" && (url.hostname.endsWith(".fbcdn.net") || url.hostname === "fbcdn.net");
	} catch {
		return false;
	}
};

const clip = (text: string, max: number) => ([...text].length > max ? `${[...text].slice(0, max - 1).join("")}…` : text);

/** Checks and trims what the browser read; null when it is a login page or has nothing to show. */
export function cleanPost(raw: RawPost, url: string): FacebookPost | null {
	const title = raw.ogTitle?.trim() ?? "";
	if (!title || /^(log in|log into|facebook)\b/i.test(title)) return null;
	const parts = title.split(" | ");
	const group = parts.length >= 3 && parts.at(-1) === "Facebook" ? parts[0].trim() || null : null;
	const text = (raw.ogDescription ?? raw.storyText ?? "").replace(/\n{3,}/g, "\n\n").trim();
	// The same picture comes in several sizes (the post's own copy first, then og:image's
	// smaller one); they share the file path and differ only in the query.
	const seen = new Set<string>();
	const images = [...raw.images, ...(raw.ogImage ? [raw.ogImage] : [])]
		.filter(isPicture)
		.filter((src) => {
			const path = new URL(src).pathname;
			return !seen.has(path) && Boolean(seen.add(path));
		})
		.slice(0, MAX_IMAGES);
	if (!text && !images.length) return null;
	const author = raw.author?.trim() && raw.author.trim() !== group ? clip(raw.author.trim(), 80) : null;
	return { url, group: group ? clip(group, 120) : null, author, text: text ? clip(text, MAX_TEXT) : null, images };
}

export interface PreviewDeps {
	readPost: PostReader;
	store: Pick<Store, "takeDailyCall">;
	now: () => number;
}

/** POST /preview { url } with the relay token: { post } or { error }. */
export async function handlePreview(request: Request, env: CelestiaEnv, deps: PreviewDeps): Promise<Response> {
	if (!env.RELAY_TOKEN) return json({ error: "not_configured" }, 503);
	const header = request.headers.get("Authorization") ?? "";
	if (!header.startsWith(BEARER) || !(await safeEqual(header.slice(BEARER.length), env.RELAY_TOKEN))) {
		return json({ error: "unauthorized" }, 401);
	}
	let url: unknown;
	try {
		url = ((await request.json()) as { url?: unknown }).url;
	} catch {
		return json({ error: "invalid_json" }, 400);
	}
	if (typeof url !== "string" || !isFacebookPostUrl(url)) return json({ error: "invalid_url" }, 400);

	const limit = Number(env.PREVIEW_DAILY_LIMIT) || 0;
	if (!(await deps.store.takeDailyCall(`${utcDay(deps.now())}:preview`, limit))) return json({ error: "daily_limit" }, 429);
	try {
		const post = cleanPost(await deps.readPost(url), url);
		console.log(`Facebook preview: ${post ? `${post.images.length} picture(s)` : "nothing readable"}`);
		return post ? json({ post }) : json({ error: "unreadable" }, 422);
	} catch (error) {
		const message = (error as Error).message;
		console.error("Facebook preview failed:", message);
		// Free plan: one new browser every 20 s; the Gateway waits and tries once more.
		if (/\b429\b|rate limit/i.test(message)) return json({ error: "browser_busy" }, 503);
		return json({ error: "browser_failed" }, 502);
	}
}
