import { env } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import migration from "../migrations/0003_wiki.sql?raw";
import { handleInteraction } from "../src/interactions";
import {
	D1WikiStore,
	findExcerpts,
	ftsQuery,
	knowledgeContext,
	mentionedTitles,
	planLookup,
	sources,
	type WikiHit,
	type WikiStore,
} from "../src/wiki";
import { chunkText, htmlToText, pageChunks, pageUrl, shouldSync, splitSections } from "../src/wikiText";
import { command, makeDeps, makeEnv, makeSigner } from "./helpers";

const db = (env as unknown as { DB: D1Database }).DB;
const hit = (title: string, body: string): WikiHit => ({ title, section: "Skills", body, url: `https://w/${title}` });

beforeAll(async () => {
	const statements = migration
		.replace(/--.*$/gm, "")
		.split(";")
		.map((sql) => sql.trim())
		.filter(Boolean);
	await db.batch(statements.map((sql) => db.prepare(sql)));
});

const SKILL_HTML = `
<p>Celestia is a support character.</p>
<div class="mw-heading"><h2 id="Skills">Skills</h2></div>
<div class="skill-box"><div class="skill-header">Active Skill: Guardian Star</div>
<div class="tab-button-container tab-default-style" data-group="1"><div class="tab-button tab-button-selected">Description</div><div class="tab-button">Details</div></div>
<div class="tab-panel-container tab-default-style" data-group="1">
<div class="tab-panel"><p>Type: Armor &amp; shields</p></div>
<div class="tab-panel tab-panel-hidden">
<div class="tab-button-container tab-default-style" data-group="2"><div class="tab-button tab-button-selected">Demolition</div><div class="tab-button">Outbreak</div></div>
<div class="tab-panel-container tab-default-style" data-group="2">
<div class="tab-panel"><ul><li>Cooldown: 25 sec</li></ul></div>
<div class="tab-panel tab-panel-hidden"><ul><li>Temporary Armor: 200</li></ul></div>
</div></div></div></div>
<div class="mw-heading"><h3 id="Stats">Stats</h3></div>
<table><tr><th>HP</th><td>100</td></tr></table>
<div class="mw-heading"><h2 id="Gallery">Gallery</h2></div>
<p>Pictures only <img src="x.png"></p>`;

describe("wiki text extraction", () => {
	it("keeps the content, labels tabs (also nested ones) and tables", () => {
		const text = htmlToText(SKILL_HTML);

		expect(text).toContain("Type: Armor & shields");
		expect(text).toMatch(/Description:\nType: Armor/);
		expect(text).toMatch(/Demolition:\n- Cooldown: 25 sec/);
		expect(text).toMatch(/Outbreak:\n- Temporary Armor: 200/);
		expect(text).toContain("HP | 100");
		expect(text).not.toContain("<");
	});

	it("drops navigation boxes, nested divs and all, but keeps what follows", () => {
		const html = `<p>Lawine is a duelist.</p><div class="navbox-styles"></div><div role="navigation" class="navbox"><div>Playable Characters<div class="navbox-character-list">Bai Mo Celestia</div></div></div><p>After.</p>`;
		const text = htmlToText(html);

		expect(text).toContain("Lawine is a duelist.");
		expect(text).toContain("After.");
		expect(text).not.toContain("Playable Characters");
		expect(text).not.toContain("Bai Mo");
	});

	it("splits sections at h2, keeps h3 inside, and drops gallery sections", () => {
		const sections = splitSections(htmlToText(SKILL_HTML));

		expect(sections.map((s) => s.section)).toEqual(["Overview", "Skills"]);
		expect(sections[1].text).toContain("### Stats");
	});

	it("packs lines into chunks no longer than the limit", () => {
		const chunks = chunkText(["a".repeat(30), "b".repeat(30), "c".repeat(90)].join("\n"), 64);

		expect(chunks.every((c) => c.length <= 64)).toBe(true);
		expect(chunks.join("").replace(/\n/g, "")).toBe("a".repeat(30) + "b".repeat(30) + "c".repeat(90));
	});

	it("builds page chunks with their section", () => {
		expect(pageChunks(SKILL_HTML)[0]).toEqual({ section: "Overview", body: "Celestia is a support character." });
	});

	it("syncs main pages, damage tables, gacha banners and seasons, not translations", () => {
		expect(shouldSync("Celestia")).toBe(true);
		expect(shouldSync("Celestia/damage")).toBe(true);
		expect(shouldSync("Celestia/gallery")).toBe(false);
		expect(shouldSync("Celestia/ru")).toBe(false);
		expect(shouldSync("Gacha/Path of Black Wings")).toBe(true);
		expect(shouldSync("Seasons/Season 26SP6")).toBe(true);
		expect(shouldSync("Gacha/Path of Black Wings/ru")).toBe(false);
		expect(shouldSync("Seasons/Season 26SP6/pt-br")).toBe(false);
		expect(shouldSync("Celestia/ja")).toBe(false);
		expect(pageUrl("Bai Mo/damage")).toBe("https://strinova.org/wiki/Bai_Mo/damage");
	});
});

describe("planLookup", () => {
	const titles = ["Celestia", "Celestia/damage", "Lawine", "Bai Mo", "Area 88", "Agent"];

	it("ignores ordinary chat, even when it says Celestia", () => {
		expect(planLookup("Celestia how are you today", titles)).toBeNull();
		expect(planLookup("lol gg", titles)).toBeNull();
	});

	it("looks up a named page, or Celestia's own page when asked about the game", () => {
		expect(planLookup("is Lawine good?", titles)).toEqual({ pages: ["Lawine"] });
		expect(planLookup("what is your ult, Celestia?", titles)).toEqual({ pages: ["Celestia"] });
		expect(planLookup("best maps for ranked", titles)).toEqual({ pages: [] });
	});

	it('reads "your skill" as a question about Celestia herself', () => {
		expect(planLookup("what is the cooldown of your tactical skill?", titles)).toEqual({ pages: ["Celestia"] });
		expect(planLookup("is your ult better than Lawine's?", titles)).toEqual({ pages: ["Celestia", "Lawine"] });
		expect(planLookup("how are you", titles)).toBeNull();
	});

	it("adds the damage page when damage is asked about", () => {
		expect(planLookup("Celestia damage numbers", titles)?.pages).toEqual(["Celestia", "Celestia/damage"]);
	});

	it("always looks up for /wiki", () => {
		expect(planLookup("tell me something", titles, true)).toEqual({ pages: [] });
	});

	it("matches whole names only, longest first", () => {
		expect(mentionedTitles("bai mo and area 88 and agentx", titles)).toEqual(["Area 88", "Bai Mo"]);
	});
});

describe("ftsQuery", () => {
	it("expands player shorthand to the wiki's words", () => {
		expect(ftsQuery("what does Lawine ult do")).toBe('"lawine" OR "ult" OR "ultimate" OR "skill"');
		expect(ftsQuery("cd of her tac")).toBe('"cd" OR "cooldown" OR "tac" OR "tactical" OR "skill"');
	});

	it("quotes each meaningful word so FTS syntax cannot get through", () => {
		expect(ftsQuery('What is Celestia\'s ult? "OR" NEAR(x) *')).toBe('"celestia" OR "ult" OR "ultimate" OR "skill" OR "near"');
		expect(ftsQuery("is it ok")).toBeNull();
	});
});

describe("D1WikiStore", () => {
	beforeAll(async () => {
		const rows = [
			["Celestia", "Skills", "Ultimate Skill: Astral Gate. Teleports the team.", "u1"],
			["Celestia", "Story", "She loves stargazing.", "u1"],
			["Lawine", "Skills", "Ultimate Skill: Frost Field.", "u2"],
		];
		await db.batch([
			...rows.map((r) => db.prepare("INSERT INTO wiki_fts (title, section, body, url) VALUES (?, ?, ?, ?)").bind(...r)),
			db.prepare("INSERT INTO wiki_page (title, revid, url, synced_at) VALUES ('Celestia', 1, 'u1', 0), ('Lawine', 2, 'u2', 0)"),
		]);
	});

	it("leaves update history out unless asked for", async () => {
		await db.prepare("INSERT INTO wiki_fts (title, section, body, url) VALUES ('Lawine', 'Update History', 'Ultimate cooldown buffed.', 'u2')").run();
		const store = new D1WikiStore(db);

		expect((await store.search('"buffed"', null, 5)).length).toBe(0);
		expect((await store.search('"buffed"', null, 5, true))[0].section).toBe("Update History");
	});

	it("searches all pages or only the named ones, best match first", async () => {
		const store = new D1WikiStore(db);

		expect((await store.search('"ultimate"', null, 5)).map((h) => h.title).sort()).toEqual(["Celestia", "Lawine"]);
		expect((await store.search('"ultimate"', ["Lawine"], 5)).map((h) => h.title)).toEqual(["Lawine"]);
		expect((await store.search('"stargazing" OR "skill"', ["Celestia"], 1))[0].section).toBe("Story");
		expect((await store.titles()).sort()).toEqual(["Celestia", "Lawine"]);
	});
});

describe("excerpts and context", () => {
	it("asks for update history only when the question is about changes", async () => {
		const calls: boolean[] = [];
		const store: WikiStore = { titles: async () => [], search: async (_m, _t, _l, withHistory) => (calls.push(Boolean(withHistory)), []) };

		await findExcerpts(store, "celestia ult cooldown", { pages: [] });
		await findExcerpts(store, "was celestia nerfed this season", { pages: [] });

		expect(calls).toEqual([false, true]);
	});

	it("prefers the named page, then tops up from the whole wiki without duplicates", async () => {
		const store: WikiStore = {
			titles: async () => [],
			search: async (_m, titles) => (titles ? [hit("Celestia", "a")] : [hit("Celestia", "a"), hit("Lawine", "b")]),
		};

		const hits = await findExcerpts(store, "celestia ult", { pages: ["Celestia"] });

		expect(hits.map((h) => h.title)).toEqual(["Celestia", "Lawine"]);
	});

	it("gives each named subject its share, so a comparison covers both", async () => {
		const asked: (readonly string[] | null)[] = [];
		const store: WikiStore = {
			titles: async () => [],
			search: async (_m, titles, limit) => {
				asked.push(titles);
				const title = titles?.[0] ?? "Other";
				return Array.from({ length: limit }, (_, i) => hit(title, `${title} ${i}`));
			},
		};

		const hits = await findExcerpts(store, "Lawine ult vs Bai Mo ult", { pages: ["Bai Mo", "Bai Mo/damage", "Lawine"] });

		expect(asked).toEqual([["Bai Mo", "Bai Mo/damage"], ["Lawine"]]);
		expect(hits.map((h) => h.title)).toEqual(["Bai Mo", "Bai Mo", "Lawine", "Lawine"]);
	});

	it("frames excerpts as the source of game facts and lists distinct sources", () => {
		const hits = [hit("Celestia", "Ultimate: Astral Gate"), hit("Celestia", "x"), hit("Lawine", "y"), hit("Bai Mo", "z")];

		expect(knowledgeContext(hits)).toContain("[Celestia — Skills]\nUltimate: Astral Gate");
		expect(knowledgeContext(hits)).toContain("say you are not sure instead of guessing");
		expect(knowledgeContext([])).toBeNull();
		expect(sources(hits)).toEqual([
			{ title: "Celestia", url: "https://w/Celestia" },
			{ title: "Lawine", url: "https://w/Lawine" },
		]);
	});
});

describe("/wiki", () => {
	it("answers from excerpts in wiki mode and credits the pages", async () => {
		const signer = await makeSigner();
		const fakes = makeDeps("Astral Gate teleports your team :celestia_sparkle:");
		fakes.deps.wikiTitles = async () => ["Celestia"];
		fakes.deps.wiki = { titles: async () => ["Celestia"], search: async () => [hit("Celestia", "Ultimate Skill: Astral Gate")] };

		await handleInteraction(
			await signer.request(command("wiki", { question: "What is Celestia's ultimate?" })),
			makeEnv(signer.publicKeyHex),
			fakes.deps,
		);
		await fakes.settle();

		const request = fakes.generate.mock.calls[0][0];
		expect(request.mode).toBe("wiki");
		expect(request.knowledge).toContain("Ultimate Skill: Astral Gate");
		const posted = fakes.discord.editOriginal.mock.calls[0][1];
		expect(posted).toContain("Astral Gate teleports your team");
		expect(posted).toContain("-# Source: [Celestia](<https://w/Celestia>) (Strinova Wiki, CC BY-SA 4.0)");
	});

	it("does not look anything up for ordinary /celestia chat", async () => {
		const signer = await makeSigner();
		const fakes = makeDeps();
		fakes.deps.wikiTitles = async () => ["Celestia"];

		await handleInteraction(await signer.request(command("celestia", { message: "hi Celestia" })), makeEnv(signer.publicKeyHex), fakes.deps);
		await fakes.settle();

		expect(fakes.generate.mock.calls[0][0].knowledge).toBeNull();
	});
});
