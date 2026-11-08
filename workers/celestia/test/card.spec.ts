import { env } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import migration from "../migrations/0004_wiki_card.sql?raw";
import { cardEmbed, D1CardStore, matchTitles } from "../src/card";
import { handleInteraction } from "../src/interactions";
import { characterCard, type CharacterCard } from "../src/wikiText";
import { command, makeDeps, makeEnv, makeSigner } from "./helpers";

const db = (env as unknown as { DB: D1Database }).DB;

beforeAll(async () => {
	await db.prepare(migration.replace(/--.*$/gm, "").trim().replace(/;$/, "")).run();
});

/** A trimmed copy of the real Lawine page's markup. */
const PAGE = `
<div class="character-infobox-container"><table class="wikitable character-infobox"><tbody>
<tr><th colspan="2" style="background-color:#2d4c72;color:white" title="Lawine">Lawine</th></tr>
<tr><td colspan="2"><span typeof="mw:File"><a href="/wiki/File:Lawine_Default.png"><img alt="Image of Lawine" src="//static.wikitide.net/strinovawiki/thumb/2/27/Lawine_Default.png/260px-Lawine_Default.png" srcset="//static.wikitide.net/strinovawiki/thumb/2/27/Lawine_Default.png/520px-Lawine_Default.png 2x" /></a></span></td></tr>
<tr><td>NameEN</td><td lang="en">Lawine</td></tr>
<tr><td>Birthday</td><td>October 29</td></tr><tr><td>Age</td><td>21<br /><small>Age information is non-canon.</small><sup class="reference"><a href="#n">[note 1]</a></sup></td></tr>
<tr><td>Faction</td><td><span typeof="mw:Error mw:File"><a href="/wiki/Special:Upload" class="new"><span class="mw-file-element mw-broken-media" data-width="30">Logo of The Scissors</span></a></span><span><a href="/wiki/The_Scissors">The Scissors</a><span></span></span></td></tr>
<tr><td>Title</td><td>The Enforcer</td></tr>
<tr><td>Role</td><td><span><a href="/wiki/Vanguard">Vanguard</a></span></td></tr>
<tr><td>Quote</td><td>Someone must uncover the world&#39;s truth.</td></tr>
</tbody></table></div>
<div class="mw-heading mw-heading2"><h2 id="Skills">Skills</h2></div>
<div><div class="skill-box"><div class="skill-header">Ultimate Skill: Stealth Master</div><div class="skill-icon"></div><div class="skill-body"><div>
<div class="tab-button-container tab-default-style" data-group="1"><div class="tab-button tab-button-selected">Description</div><div class="tab-button">Details</div></div>
<div class="tab-panel-container tab-default-style" data-group="1"><div class="tab-panel">
<div><p>Type: Stealth</p><p>Description: Create a Stealth Zone ahead.</p></div></div><div class="tab-panel tab-panel-hidden"><p>Cooldown: 90s</p></div></div></div></div></div>
<div class="skill-box"><div class="skill-header">Active Skill: Pulse Blade</div><div class="skill-body"><p>Throw a Pulse Blade.</p></div></div></div>
<div class="primary-weapon-container">
<div class="weapon-title"><b><a href="/wiki/Shadow_Assault">Shadow Assault</a></b> (AR)</div>
<div class="weapon-image"><span><a href="/wiki/File:W.png"><img src="//static.wikitide.net/strinovawiki/thumb/9/90/W.png/300px-W.png" /></a></span></div>
<div class="weapon-text">Short assault rifle.</div>
</div>`;

const LAWINE: CharacterCard = {
	name: "Lawine",
	epithet: "The Enforcer",
	role: "Vanguard",
	faction: "The Scissors",
	color: "#2d4c72",
	portrait: "https://x/p.png",
	weapon: { name: "Shadow Assault", kind: "AR", description: "Short assault rifle.", image: "https://x/w.png" },
	skills: [
		{ kind: "Ultimate", name: "Stealth Master", type: "Stealth", description: "Create a Stealth Zone ahead." },
		{ kind: "Passive", name: "Shadow Reveal", description: "Faster while aiming." },
	],
};

describe("characterCard", () => {
	it("reads the infobox, the skill descriptions and the weapon", () => {
		expect(characterCard(PAGE)).toEqual({
			name: "Lawine",
			epithet: "The Enforcer",
			role: "Vanguard",
			faction: "The Scissors",
			birthday: "October 29",
			quote: "Someone must uncover the world's truth.",
			color: "#2d4c72",
			portrait: "https://static.wikitide.net/strinovawiki/thumb/2/27/Lawine_Default.png/520px-Lawine_Default.png",
			weapon: {
				name: "Shadow Assault",
				kind: "AR",
				description: "Short assault rifle.",
				image: "https://static.wikitide.net/strinovawiki/thumb/9/90/W.png/300px-W.png",
			},
			skills: [
				{ kind: "Ultimate", name: "Stealth Master", type: "Stealth", description: "Create a Stealth Zone ahead." },
				{ kind: "Active", name: "Pulse Blade", description: "Throw a Pulse Blade." },
			],
		});
	});

	it("returns null for pages without a character infobox", () => {
		expect(characterCard("<p>Demolition is a game mode.</p>")).toBeNull();
		// Song pages reuse the infobox but have no skills.
		expect(characterCard(PAGE.slice(0, PAGE.indexOf('<div class="mw-heading')))).toBeNull();
	});
});

describe("matchTitles", () => {
	const titles = ["Bai Mo", "Celestia", "Lawine", "Michele", "Ming"];

	it("ranks exact, then prefix, then word, then anywhere; ignoring case and spaces", () => {
		expect(matchTitles("baimo", titles)).toEqual(["Bai Mo"]);
		expect(matchTitles("mi", titles)).toEqual(["Michele", "Ming"]);
		expect(matchTitles("mo", titles)).toEqual(["Bai Mo"]);
		expect(matchTitles("est", titles)).toEqual(["Celestia"]);
		expect(matchTitles("", titles)).toEqual(titles);
		expect(matchTitles("zzz", titles)).toEqual([]);
	});
});

describe("cardEmbed", () => {
	it("puts skills in game order and credits the wiki", () => {
		const embed = cardEmbed("Lawine", LAWINE);

		expect(embed.title).toBe("Lawine · The Enforcer");
		expect(embed.url).toBe("https://strinova.org/wiki/Lawine");
		expect(embed.color).toBe(0xd0453f); // The Scissors
		expect(cardEmbed("X", { ...LAWINE, faction: "Elsewhere" }).color).toBe(0x2d4c72);
		expect(embed.fields.map((f) => f.name)).toEqual(["Role", "Faction", "Weapon", "Passive · Shadow Reveal", "Ultimate · Stealth Master (Stealth)"]);
		expect(embed.image).toEqual({ url: "https://x/w.png" });
		expect(embed.footer.text).toContain("CC BY-SA 4.0");
		expect(JSON.stringify(embed).length).toBeLessThan(6000);
	});
});

describe("D1CardStore", () => {
	it("stores cards as JSON and lists their titles", async () => {
		await db.prepare("INSERT INTO wiki_card (title, card) VALUES (?, ?)").bind("Lawine", JSON.stringify(LAWINE)).run();
		const store = new D1CardStore(db);

		expect(await store.cardTitles()).toEqual(["Lawine"]);
		expect(await store.card("Lawine")).toEqual(LAWINE);
		expect(await store.card("Nobody")).toBeNull();
	});
});

describe("/card", () => {
	async function run(payload: object, titles = ["Lawine", "Michele", "Ming"]) {
		const signer = await makeSigner();
		const fakes = makeDeps();
		fakes.deps.cardTitles = async () => titles;
		fakes.deps.cards = { cardTitles: async () => titles, card: async (t) => (t === "Lawine" ? LAWINE : null) };
		const response = await handleInteraction(await signer.request(payload), makeEnv(signer.publicKeyHex), fakes.deps);
		return { fakes, body: (await response.json()) as { type: number; data: any } };
	}

	it("posts the card publicly without calling DeepSeek", async () => {
		const { fakes, body } = await run(command("card", { character: "law" }));

		expect(body.type).toBe(4);
		expect(body.data.flags).toBeUndefined();
		expect(body.data.embeds[0].title).toBe("Lawine · The Enforcer");
		expect(fakes.generate).not.toHaveBeenCalled();
	});

	it("asks which one when the name is unclear or unknown, only to the caller", async () => {
		const unclear = await run(command("card", { character: "mi" }));
		const unknown = await run(command("card", { character: "Nobody" }));
		const empty = await run(command("card", { character: "Lawine" }), []);

		expect(unclear.body.data.flags).toBe(64);
		expect(unclear.body.data.content).toContain("**Michele**, **Ming**");
		expect(unknown.body.data.content).toContain("I don't know a character called **Nobody**");
		expect(empty.body.data.content).toContain("aren't loaded yet");
	});

	it("autocompletes character names", async () => {
		const typing = command("card", {}, { type: 4 });
		typing.data.options = [{ name: "character", type: 3, value: "mi", focused: true } as never];
		const { body } = await run(typing);

		expect(body).toEqual({ type: 8, data: { choices: [{ name: "Michele", value: "Michele" }, { name: "Ming", value: "Ming" }] } });
	});
});
