/**
 * Copies Strinova game knowledge from https://strinova.org/wiki/ (CC BY-SA 4.0) into D1 for
 * Celestia (tables from migration 0003). Incremental: only pages whose revision changed are
 * re-imported, and pages deleted from the wiki are removed.
 *
 * Run from workers/celestia:
 *   npm run wiki:sync -- --dry-run          fetch and report, write nothing
 *   npm run wiki:sync -- --local            write to the local D1 used by `wrangler dev`
 *   npm run wiki:sync -- --remote           write to the production D1
 *   add --only "Celestia" to import one page, --limit 10 to try a few,
 *   --force to re-import pages whose revision did not change (after changing the chunking)
 * Needs wrangler to be logged in (or CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in CI).
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { characterCard, pageChunks, pageUrl, shouldSync } from "../src/wikiText.ts";

const API = "https://strinova.org/w/api.php";
const USER_AGENT = "LuckyPear04-celestia-wiki-sync/1.0 (personal Discord bot; https://github.com/hongphucle1010)";
const DELAY_MS = 300;
const PAGES_PER_SQL_FILE = 20;

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const value = (name: string) => {
	const i = args.indexOf(name);
	return i >= 0 ? args[i + 1] : undefined;
};
const dryRun = flag("--dry-run");
const target = flag("--remote") ? "--remote" : flag("--local") ? "--local" : null;
const only = value("--only");
const force = flag("--force"); // re-import everything, e.g. after changing how pages are chunked
const limit = Number(value("--limit") ?? Infinity);

if (!dryRun && !target) {
	console.error("Choose --dry-run, --local or --remote.");
	process.exit(1);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function api(params: Record<string, string>): Promise<any> {
	const url = `${API}?${new URLSearchParams({ format: "json", formatversion: "2", ...params })}`;
	for (let attempt = 1; ; attempt++) {
		const response = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
		if (response.ok) return response.json();
		if (attempt >= 4 || (response.status !== 429 && response.status < 500)) {
			throw new Error(`Wiki API ${params.action} failed: HTTP ${response.status}`);
		}
		await sleep(2000 * attempt);
	}
}

async function listTitles(): Promise<string[]> {
	const titles: string[] = [];
	let from: string | undefined;
	do {
		const data = await api({
			action: "query",
			list: "allpages",
			apnamespace: "0",
			apfilterredir: "nonredirects",
			aplimit: "500",
			...(from ? { apcontinue: from } : {}),
		});
		titles.push(...data.query.allpages.map((p: { title: string }) => p.title));
		from = data.continue?.apcontinue;
		await sleep(DELAY_MS);
	} while (from);
	return titles;
}

async function revisions(titles: string[]): Promise<Map<string, number>> {
	const revids = new Map<string, number>();
	for (let i = 0; i < titles.length; i += 50) {
		const data = await api({ action: "query", prop: "revisions", rvprop: "ids", titles: titles.slice(i, i + 50).join("|") });
		for (const page of data.query.pages) if (page.revisions?.[0]) revids.set(page.title, page.revisions[0].revid);
		await sleep(DELAY_MS);
	}
	return revids;
}

function d1(sqlOrFile: { command: string } | { file: string }): any[] {
	const input = "command" in sqlOrFile ? ["--command", sqlOrFile.command] : ["--file", sqlOrFile.file];
	const output = execFileSync("npx", ["wrangler", "d1", "execute", "celestia", target!, "--json", ...input], {
		encoding: "utf8",
		stdio: ["ignore", "pipe", "inherit"],
		maxBuffer: 64 * 1024 * 1024,
	});
	return JSON.parse(output.slice(output.indexOf("[")));
}

const quote = (text: string) => `'${text.replace(/'/g, "''")}'`;

async function main() {
	const all = only ? [only] : (await listTitles()).filter(shouldSync);
	const current = await revisions(all);
	const stored = new Map<string, number>(
		dryRun ? [] : d1({ command: "SELECT title, revid FROM wiki_page" })[0].results.map((r: { title: string; revid: number }) => [r.title, r.revid]),
	);

	const changed = [...current].filter(([title, revid]) => force || stored.get(title) !== revid).slice(0, limit);
	const removed = only ? [] : [...stored.keys()].filter((title) => !current.has(title));
	console.log(`${current.size} pages on the wiki, ${stored.size} stored: ${changed.length} to import, ${removed.length} to remove.`);

	const statements: string[][] = [];
	let chunkCount = 0;
	let cardCount = 0;
	for (const [index, [title, revid]] of changed.entries()) {
		const data = await api({ action: "parse", page: title, prop: "text", disabletoc: "1", disableeditsection: "1" });
		const chunks = pageChunks(data.parse.text);
		chunkCount += chunks.length;
		const url = pageUrl(title);
		const page = [`DELETE FROM wiki_fts WHERE title = ${quote(title)};`, `DELETE FROM wiki_card WHERE title = ${quote(title)};`];
		// Character pages also get a profile card for /card.
		const card = characterCard(data.parse.text);
		if (card) {
			cardCount++;
			page.push(`INSERT INTO wiki_card (title, card) VALUES (${quote(title)}, ${quote(JSON.stringify(card))});`);
		}
		for (const chunk of chunks) {
			page.push(
				`INSERT INTO wiki_fts (title, section, body, url) VALUES (${quote(title)}, ${quote(chunk.section)}, ${quote(chunk.body)}, ${quote(url)});`,
			);
		}
		page.push(
			`INSERT INTO wiki_page (title, revid, url, synced_at) VALUES (${quote(title)}, ${revid}, ${quote(url)}, ${Date.now()}) ` +
				`ON CONFLICT (title) DO UPDATE SET revid = excluded.revid, url = excluded.url, synced_at = excluded.synced_at;`,
		);
		statements.push(page);
		if ((index + 1) % 25 === 0) console.log(`  fetched ${index + 1}/${changed.length}`);
		await sleep(DELAY_MS);
	}
	for (const title of removed) {
		statements.push([
			`DELETE FROM wiki_fts WHERE title = ${quote(title)};`,
			`DELETE FROM wiki_card WHERE title = ${quote(title)};`,
			`DELETE FROM wiki_page WHERE title = ${quote(title)};`,
		]);
	}

	console.log(`${chunkCount} chunks and ${cardCount} character cards from ${changed.length} pages.`);
	if (dryRun || statements.length === 0) return;

	const dir = mkdtempSync(join(tmpdir(), "wiki-sync-"));
	try {
		for (let i = 0; i < statements.length; i += PAGES_PER_SQL_FILE) {
			const file = join(dir, `batch-${i}.sql`);
			writeFileSync(file, statements.slice(i, i + PAGES_PER_SQL_FILE).flat().join("\n"));
			d1({ file });
			console.log(`  wrote ${Math.min(i + PAGES_PER_SQL_FILE, statements.length)}/${statements.length} pages`);
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
	console.log("Done.");
}

main().catch((error) => {
	console.error(error);
	process.exit(1);
});
