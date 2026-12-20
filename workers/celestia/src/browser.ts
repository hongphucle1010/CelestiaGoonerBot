/** Reads a Facebook post in Cloudflare Browser Run (see src/facebookPost.ts). */
import puppeteer from "@cloudflare/puppeteer";
import type { PostReader, RawPost } from "./facebookPost";

const PAGE_TIMEOUT_MS = 20_000;

// The function passed to page.evaluate runs inside the browser, not the Worker, and the
// Worker's types have no DOM: these are the only page globals it touches.
/* eslint-disable @typescript-eslint/no-explicit-any */
declare const document: any;
declare const location: { href: string };

export function browserReader(binding: Fetcher): PostReader {
	return async (url) => {
		const browser = await puppeteer.launch(binding);
		try {
			const page = await browser.newPage();
			await page.setViewport({ width: 1280, height: 900 });
			// Videos and fonts are not needed and cost browser time.
			await page.setRequestInterception(true);
			page.on("request", (request) => {
				if (["media", "font"].includes(request.resourceType())) void request.abort();
				else void request.continue();
			});
			await page.goto(url, { waitUntil: "domcontentloaded", timeout: PAGE_TIMEOUT_MS });
			await page.waitForSelector('[role="article"]', { timeout: 8_000 }).catch(() => undefined);
			return await page.evaluate((): RawPost => {
				const meta = (name: string) => document.querySelector(`meta[property="${name}"]`)?.getAttribute("content") ?? null;
				const article = document.querySelector('[role="feed"] [role="article"]') ?? document.querySelector('[role="article"]');
				const story: any = article?.querySelector('[data-ad-rendering-role="story_message"], [data-ad-preview="message"]');
				const place: string | undefined = article?.querySelector('[data-ad-rendering-role="profile_name"]')?.innerText.split("\n")[0].trim();
				// In a group the first name in the post header that is not the group is the author.
				const names = ([...(article?.querySelectorAll('[role="button"], a, strong') ?? [])] as any[])
					.map((e: any) => e.innerText?.trim() ?? "")
					.filter((t: string) => t && t.length <= 80 && !t.includes("\n") && t !== place && !/^(join|follow|like|comment|share|see more|·)$/i.test(t))
					.filter((t: string) => !/^\d+\s?[smhdwy]$|\bago\b|^\d{1,2} \w+|^(yesterday|just now)/i.test(t));
				// Photos link to /photo; take them even if not loaded yet. Other images must be big
				// (emojis and avatars are small).
				const photos = ([...(article?.querySelectorAll('a[href*="/photo"] img') ?? [])] as any[]).map((i: any) => i.src);
				const large = ([...(article?.querySelectorAll("img") ?? [])] as any[])
					.filter((i: any) => i.naturalWidth >= 200)
					.map((i: any) => i.src);
				const images = [...photos, ...large];
				return {
					finalUrl: location.href,
					ogTitle: meta("og:title"),
					ogDescription: meta("og:description"),
					ogImage: meta("og:image"),
					storyText: story?.innerText ?? null,
					author: names[0] ?? place ?? null,
					images,
				};
			});
		} finally {
			await browser.close();
		}
	};
}
