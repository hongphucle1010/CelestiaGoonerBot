/**
 * /card: a Strinova character's profile card (portrait, role, weapon, skills) as a public
 * embed, built from the wiki data imported by scripts/wiki-sync.ts. No DeepSeek call, so it
 * costs nothing and answers at once. The character option autocompletes from stored cards.
 */
import { CallbackType, EPHEMERAL, NO_MENTIONS, type Interaction } from "./discord";
import { pageUrl, type CharacterCard } from "./wikiText";

export interface CardStore {
	/** Titles of the pages that have a card. */
	cardTitles(): Promise<string[]>;
	card(title: string): Promise<CharacterCard | null>;
}

export class D1CardStore implements CardStore {
	private readonly db: D1Database;

	constructor(db: D1Database) {
		this.db = db;
	}

	async cardTitles(): Promise<string[]> {
		const { results } = await this.db.prepare("SELECT title FROM wiki_card ORDER BY title").all<{ title: string }>();
		return results.map((r) => r.title);
	}

	async card(title: string): Promise<CharacterCard | null> {
		const row = await this.db.prepare("SELECT card FROM wiki_card WHERE title = ?").bind(title).first<{ card: string }>();
		return row ? (JSON.parse(row.card) as CharacterCard) : null;
	}
}

const MAX_CHOICES = 25; // Discord's limit for autocomplete
const DEFAULT_COLOR = 0x8a6fd1;
const SKILL_ORDER = ["Passive", "Active", "Tactical", "Ultimate"];
/** The wiki gives every character the same header colour, so cards are coloured by faction. */
const FACTION_COLORS: Record<string, number> = {
	"The Scissors": 0xd0453f,
	"Painting Utopia Security": 0x3c7fd6,
	Urbino: 0xe3a93b,
	Crystallines: 0x9b59b6,
};

export const CARD_TEXT = {
	empty: "Tell me which character, baka. Start typing a name and pick one.",
	unknown: (name: string, suggestions: string[]) =>
		`I don't know a character called **${name}**.` + (suggestions.length ? ` Did you mean ${suggestions.map((s) => `**${s}**`).join(", ")}?` : ""),
	noCards: "My character cards aren't loaded yet. Ask the server owner to run the wiki import.",
	failed: "Ara... I couldn't reach my notes. Try again in a sec.",
};

const fold = (text: string) => text.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]/gu, "");

/** Titles matching what was typed: exact first, then prefix, then anywhere in the name. */
export function matchTitles(input: string, titles: readonly string[]): string[] {
	const query = fold(input);
	if (!query) return [...titles];
	const scored = titles
		.map((title) => {
			const name = fold(title);
			const words = title.toLowerCase().split(/\s+/).map(fold);
			const score = name === query ? 0 : name.startsWith(query) ? 1 : words.some((w) => w.startsWith(query)) ? 2 : name.includes(query) ? 3 : -1;
			return { title, score };
		})
		.filter((t) => t.score >= 0);
	return scored.sort((a, b) => a.score - b.score || a.title.localeCompare(b.title)).map((t) => t.title);
}

function field(name: string, value: string | undefined, inline = true) {
	return value ? [{ name, value: value.slice(0, 1024), inline }] : [];
}

/** The Discord embed for a card; stays well inside the 6000-character embed limit. */
export function cardEmbed(title: string, card: CharacterCard) {
	const skills = [...card.skills].sort((a, b) => rank(a.kind) - rank(b.kind));
	const weapon = card.weapon ? `**${card.weapon.name}**${card.weapon.kind ? ` (${card.weapon.kind})` : ""}` : undefined;
	const lines = [card.description, card.quote ? `*“${card.quote}”*` : undefined].filter(Boolean);
	return {
		title: card.epithet ? `${card.name} · ${card.epithet}` : card.name,
		url: pageUrl(title),
		color:
			FACTION_COLORS[card.faction ?? ""] ??
			(card.color ? parseInt(card.color.slice(1).replace(/^(.)(.)(.)$/, "$1$1$2$2$3$3"), 16) : DEFAULT_COLOR),
		...(lines.length ? { description: lines.join("\n\n").slice(0, 4096) } : {}),
		...(card.portrait ? { thumbnail: { url: card.portrait } } : {}),
		fields: [
			...field("Role", card.role),
			...field("Faction", card.faction),
			...field("Birthday", card.birthday),
			...field("Weapon", weapon && card.weapon?.description ? `${weapon}\n${card.weapon.description}` : weapon, false),
			...skills.flatMap((s) => field(`${s.kind} · ${s.name}${s.type ? ` (${s.type})` : ""}`, s.description, false)),
		],
		...(card.weapon?.image ? { image: { url: card.weapon.image } } : {}),
		footer: { text: "Strinova Wiki (strinova.org) · CC BY-SA 4.0" },
	};
}

function rank(kind: string): number {
	const i = SKILL_ORDER.indexOf(kind);
	return i < 0 ? SKILL_ORDER.length : i;
}

function ephemeral(content: string): Response {
	return Response.json({ type: CallbackType.MESSAGE, data: { content, flags: EPHEMERAL, allowed_mentions: NO_MENTIONS } });
}

function characterOption(interaction: Interaction): string {
	const value = interaction.data?.options?.find((o) => o.name === "character")?.value;
	return typeof value === "string" ? value.trim() : "";
}

/** Autocomplete for the character option: up to 25 matching names. */
export async function cardAutocomplete(interaction: Interaction, titles: () => Promise<string[]>): Promise<Response> {
	let choices: { name: string; value: string }[] = [];
	try {
		choices = matchTitles(characterOption(interaction), await titles())
			.slice(0, MAX_CHOICES)
			.map((t) => ({ name: t, value: t }));
	} catch (error) {
		console.error("/card autocomplete failed:", (error as Error).message);
	}
	return Response.json({ type: CallbackType.AUTOCOMPLETE_RESULT, data: { choices } });
}

/** /card character: a public embed, or an ephemeral hint when the name is unknown. */
export async function handleCard(interaction: Interaction, store: CardStore, titles: () => Promise<string[]>): Promise<Response> {
	const input = characterOption(interaction);
	if (!input) return ephemeral(CARD_TEXT.empty);
	try {
		const known = await titles();
		if (known.length === 0) return ephemeral(CARD_TEXT.noCards);
		const [best, ...others] = matchTitles(input, known);
		const exact = best && fold(best) === fold(input);
		// A single partial match is clear enough ("law" → Lawine); several are not.
		if (!best || (!exact && others.length > 0)) return ephemeral(CARD_TEXT.unknown(input, [best, ...others].filter(Boolean).slice(0, 5)));
		const card = await store.card(best);
		if (!card) return ephemeral(CARD_TEXT.unknown(input, []));
		return Response.json({
			type: CallbackType.MESSAGE,
			data: { embeds: [cardEmbed(best, card)], allowed_mentions: NO_MENTIONS },
		});
	} catch (error) {
		console.error("/card failed:", (error as Error).message);
		return ephemeral(CARD_TEXT.failed);
	}
}
