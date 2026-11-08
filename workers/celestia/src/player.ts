/**
 * /player: members describe their own Strinova account (IGN, rank, SP, mains) and anyone in
 * the server can view it as a card, or see the server's rank leaderboard. Self-reported:
 * nothing is read from the game. No DeepSeek call. Stored in D1 (migration 0005).
 */
import { PLAYER } from "./commands";
import { CallbackType, displayName, EPHEMERAL, NO_MENTIONS, type DiscordUser, type Interaction, type InteractionOption } from "./discord";
import { matchTitles, type CardStore } from "./card";

/** Ranks from lowest to highest, as listed on https://strinova.org/wiki/Ranked. */
export const RANKS = [
	"Unranked",
	"Substance III", "Substance II", "Substance I",
	"Molecule III", "Molecule II", "Molecule I",
	"Atom IV", "Atom III", "Atom II", "Atom I",
	"Proton IV", "Proton III", "Proton II", "Proton I",
	"Neutron IV", "Neutron III", "Neutron II", "Neutron I",
	"Electron V", "Electron IV", "Electron III", "Electron II", "Electron I",
	"Quark V", "Quark IV", "Quark III", "Quark II", "Quark I",
	"Superstring",
	"Singularity",
] as const;

const WIKI_FILES = "https://static.wikitide.net/strinovawiki/thumb";
/** Rank icons from the wiki's Ranked page, one per major rank (index = tier). */
const RANK_ICONS = [
	"b/bb/Rank_Icon_0.png", "5/59/Rank_Icon_1.png", "8/85/Rank_Icon_2.png", "8/89/Rank_Icon_3.png", "9/93/Rank_Icon_4.png",
	"d/de/Rank_Icon_5.png", "1/1e/Rank_Icon_6.png", "8/87/Rank_Icon_7.png", "6/65/Rank_Icon_8.png", "7/7d/Rank_Icon_9.png",
].map((path) => `${WIKI_FILES}/${path}/200px-${path.split("/").pop()}`);
const TIERS = ["Unranked", "Substance", "Molecule", "Atom", "Proton", "Neutron", "Electron", "Quark", "Superstring", "Singularity"];
const TIER_COLORS = [0x7f8c8d, 0x95a5a6, 0x6fbf73, 0x3fa7d6, 0x3c7fd6, 0x6c5ce7, 0xa55eea, 0xe84393, 0xf5b041, 0xf1c40f];

export const LIMITS = { ign: 32, uid: 24, region: 20, note: 150, main: 40, mains: 3, sp: 99_999 } as const;
const LEADERBOARD_SIZE = 15;
const MAX_CHOICES = 25;
/** Typed as a value, it clears that field. */
export const CLEAR = "-";

export interface PlayerProfile {
	userId: string;
	displayName: string;
	ign: string;
	uid?: string | null;
	rank?: string | null;
	sp?: number | null;
	mains: string[];
	/** Character whose picture the card shows; null means the first main. */
	art?: string | null;
	region?: string | null;
	note?: string | null;
	updatedAt: number;
}

export interface PlayerStore {
	profiles(guildId: string, userIds: readonly string[]): Promise<PlayerProfile[]>;
	/** Everyone with a rank in the server, highest first. */
	leaderboard(guildId: string, limit: number): Promise<PlayerProfile[]>;
	save(guildId: string, profile: PlayerProfile): Promise<void>;
	/** True when there was a profile to delete. */
	remove(guildId: string, userId: string): Promise<boolean>;
}

type Row = {
	userId: string;
	displayName: string;
	ign: string;
	uid: string | null;
	rank: string | null;
	sp: number | null;
	mains: string | null;
	art: string | null;
	region: string | null;
	note: string | null;
	updatedAt: number;
};

const COLUMNS = `user_id AS userId, display_name AS displayName, ign, uid, rank, sp, mains, art, region, note, updated_at AS updatedAt`;

function fromRow(row: Row): PlayerProfile {
	return { ...row, mains: row.mains ? row.mains.split(",").filter(Boolean) : [] };
}

export class D1PlayerStore implements PlayerStore {
	private readonly db: D1Database;

	constructor(db: D1Database) {
		this.db = db;
	}

	async profiles(guildId: string, userIds: readonly string[]): Promise<PlayerProfile[]> {
		const ids = [...new Set(userIds)].slice(0, 20);
		if (ids.length === 0) return [];
		const { results } = await this.db
			.prepare(`SELECT ${COLUMNS} FROM player_profile WHERE guild_id = ? AND user_id IN (${ids.map(() => "?").join(", ")})`)
			.bind(guildId, ...ids)
			.all<Row>();
		return results.map(fromRow);
	}

	async leaderboard(guildId: string, limit: number): Promise<PlayerProfile[]> {
		const { results } = await this.db
			.prepare(`SELECT ${COLUMNS} FROM player_profile WHERE guild_id = ? AND rank IS NOT NULL AND rank != 'Unranked'`)
			.bind(guildId)
			.all<Row>();
		return results.map(fromRow).sort(byRank).slice(0, limit);
	}

	async save(guildId: string, p: PlayerProfile): Promise<void> {
		await this.db
			.prepare(
				`INSERT INTO player_profile (guild_id, user_id, display_name, ign, uid, rank, sp, mains, art, region, note, updated_at)
				VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
				ON CONFLICT (guild_id, user_id) DO UPDATE SET
					display_name = ?3, ign = ?4, uid = ?5, rank = ?6, sp = ?7, mains = ?8, art = ?9, region = ?10, note = ?11, updated_at = ?12`,
			)
			.bind(
				guildId, p.userId, p.displayName, p.ign, p.uid ?? null, p.rank ?? null, p.sp ?? null,
				p.mains.join(",") || null, p.art ?? null, p.region ?? null, p.note ?? null, p.updatedAt,
			)
			.run();
	}

	async remove(guildId: string, userId: string): Promise<boolean> {
		const result = await this.db.prepare("DELETE FROM player_profile WHERE guild_id = ? AND user_id = ?").bind(guildId, userId).run();
		return result.meta.changes > 0;
	}
}

export function rankIndex(rank?: string | null): number {
	return rank ? RANKS.indexOf(rank as (typeof RANKS)[number]) : -1;
}

function tier(rank?: string | null): number {
	return rank ? Math.max(0, TIERS.indexOf(rank.split(" ")[0])) : 0;
}

export function byRank(a: PlayerProfile, b: PlayerProfile): number {
	return rankIndex(b.rank) - rankIndex(a.rank) || (b.sp ?? 0) - (a.sp ?? 0) || a.ign.localeCompare(b.ign);
}

const fold = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
const ROMAN = ["", "I", "II", "III", "IV", "V"];

/** "quark 2", "Quark II" and "quarkii" all mean "Quark II"; null when it is not a rank. */
export function parseRank(input: string): string | null {
	const text = input.trim().replace(/\s*([1-5])$/, (_m, digit: string) => ` ${ROMAN[Number(digit)]}`);
	return RANKS.find((r) => fold(r) === fold(text)) ?? null;
}

export function rankChoices(input: string): string[] {
	const query = fold(input.replace(/\s*([1-5])$/, (_m, digit: string) => ROMAN[Number(digit)]));
	return [...RANKS].reverse().filter((r) => fold(r).includes(query));
}

export const PLAYER_TEXT = {
	guildOnly: "Player cards only work inside a server.",
	needIgn: "Set your in-game name first: `/player set ign:<name>`.",
	badRank: (rank: string) => `**${rank}** isn't a Strinova rank. Pick one from the list (e.g. Quark II, Superstring).`,
	badMain: (name: string) => `I don't know a character called **${name}**. Pick one from the list.`,
	saved: "Saved. Here's your card (only you see this; `/player show` posts it for everyone):",
	none: (name: string) => `**${name}** hasn't made a player card yet. \`/player set\` makes one.`,
	removed: "Deleted your player card.",
	nothingToRemove: "You don't have a player card.",
	emptyBoard: "Nobody here has set a rank yet. `/player set rank:` to be the first!",
	failed: "Ara... I couldn't reach my notes. Try again in a sec.",
};

function avatarUrl(user?: DiscordUser): string | undefined {
	return user?.avatar ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128` : undefined;
}

export function rankText(p: Pick<PlayerProfile, "rank" | "sp">): string | undefined {
	if (!p.rank) return undefined;
	return p.sp !== null && p.sp !== undefined && p.rank !== "Unranked" ? `${p.rank} · ${p.sp} SP` : p.rank;
}

/** A one-line summary for Celestia's context. */
export function playerSummary(p: PlayerProfile): string {
	return [`IGN ${p.ign}`, rankText(p), p.mains.length ? `mains ${p.mains.join(", ")}` : null, p.region ? `region ${p.region}` : null]
		.filter(Boolean)
		.join(", ");
}

/** The character the card shows: the chosen art, else the first main. */
export function artCharacter(p: Pick<PlayerProfile, "art" | "mains">): string | undefined {
	return p.art ?? p.mains[0];
}

/** The picture for a card from the character cards; none when unknown or unreachable. */
export async function artUrl(p: Pick<PlayerProfile, "art" | "mains">, cards: CardStore): Promise<string | undefined> {
	const name = artCharacter(p);
	if (!name) return undefined;
	try {
		return (await cards.card(name))?.portrait;
	} catch (error) {
		console.error("Loading card art failed:", (error as Error).message);
		return undefined;
	}
}

export function playerEmbed(p: PlayerProfile, user?: DiscordUser, image?: string) {
	const t = tier(p.rank);
	const field = (name: string, value: string | null | undefined, inline = true) => (value ? [{ name, value, inline }] : []);
	return {
		author: { name: p.displayName, ...(avatarUrl(user) ? { icon_url: avatarUrl(user) } : {}) },
		title: p.ign,
		color: TIER_COLORS[t],
		...(p.note ? { description: `*${p.note}*` } : {}),
		...(p.rank ? { thumbnail: { url: RANK_ICONS[t] } } : {}),
		fields: [
			...field("Rank", rankText(p)),
			...field("Mains", p.mains.join(", ")),
			...field("Region", p.region),
			...field("UID", p.uid ? `\`${p.uid}\`` : null),
		],
		...(image ? { image: { url: image } } : {}),
		footer: { text: `Self-reported · ${image ? `art: ${artCharacter(p)}, ` : ""}images via Strinova Wiki` },
		timestamp: new Date(p.updatedAt).toISOString(),
	};
}

export function leaderboardEmbed(players: readonly PlayerProfile[]) {
	const lines = players.map((p, i) => {
		const medal = ["🥇", "🥈", "🥉"][i] ?? `\`${String(i + 1).padStart(2)}\``;
		const mains = p.mains.length ? ` · ${p.mains.join(", ")}` : "";
		return `${medal} **${p.ign}** (${p.displayName}) — ${rankText(p)}${mains}`;
	});
	return {
		title: "Strinova ranks in this server",
		color: TIER_COLORS[tier(players[0]?.rank)],
		description: lines.join("\n").slice(0, 4096),
		...(players[0]?.rank ? { thumbnail: { url: RANK_ICONS[tier(players[0].rank)] } } : {}),
		footer: { text: "Self-reported with /player set" },
	};
}

function respond(data: object, ephemeral = false): Response {
	return Response.json({
		type: CallbackType.MESSAGE,
		data: { allowed_mentions: NO_MENTIONS, ...data, ...(ephemeral ? { flags: EPHEMERAL } : {}) },
	});
}

function option(options: InteractionOption[] | undefined, name: string): unknown {
	return options?.find((o) => o.name === name)?.value;
}

function text(options: InteractionOption[] | undefined, name: string, max: number): string | undefined {
	const value = option(options, name);
	if (typeof value !== "string") return undefined;
	return Array.from(value.replace(/\s+/g, " ").trim()).slice(0, max).join("");
}

/** Updates only the fields given; "-" clears one. Returns an error message or the new profile. */
function applyChanges(
	current: PlayerProfile | undefined,
	options: InteractionOption[] | undefined,
	base: { userId: string; displayName: string; now: number },
	characters: readonly string[],
): PlayerProfile | string {
	const pick = (name: string, max: number, old: string | null | undefined) => {
		const value = text(options, name, max);
		return value === undefined ? (old ?? null) : value === CLEAR || value === "" ? null : value;
	};
	const ign = pick("ign", LIMITS.ign, current?.ign);
	if (!ign) return PLAYER_TEXT.needIgn;

	let rank = current?.rank ?? null;
	const rankInput = text(options, "rank", 30);
	if (rankInput !== undefined) {
		if (rankInput === CLEAR) rank = null;
		else {
			rank = parseRank(rankInput);
			if (!rank) return PLAYER_TEXT.badRank(rankInput);
		}
	}

	// Use the wiki's spelling when cards are loaded; otherwise keep what was typed.
	const character = (name: string): string | null => {
		if (!characters.length) return name;
		const [best, ...others] = matchTitles(name, characters);
		return !best || (others.length && fold(best) !== fold(name)) ? null : best;
	};

	let art = current?.art ?? null;
	const artInput = text(options, "art", LIMITS.main);
	if (artInput !== undefined) {
		art = artInput === CLEAR ? null : character(artInput);
		if (!art && artInput !== CLEAR) return PLAYER_TEXT.badMain(artInput);
	}

	let mains = current?.mains ?? [];
	const typed = ["main", "main2", "main3"].map((name) => text(options, name, LIMITS.main));
	if (typed.some((t) => t !== undefined)) {
		const next: string[] = [];
		for (const [i, value] of typed.entries()) {
			const name = value === undefined ? mains[i] : value === CLEAR ? undefined : value;
			if (!name) continue;
			const known = character(name);
			if (!known) return PLAYER_TEXT.badMain(name);
			next.push(known);
		}
		mains = [...new Set(next)].slice(0, LIMITS.mains);
	}

	const spValue = option(options, "sp");
	const sp = typeof spValue === "number" ? Math.max(0, Math.min(LIMITS.sp, Math.floor(spValue))) : (current?.sp ?? null);
	return {
		userId: base.userId,
		displayName: base.displayName,
		ign,
		uid: pick("uid", LIMITS.uid, current?.uid),
		rank,
		sp,
		mains,
		art,
		region: pick("region", LIMITS.region, current?.region),
		note: pick("note", LIMITS.note, current?.note),
		updatedAt: base.now,
	};
}

export async function handlePlayer(
	interaction: Interaction,
	store: PlayerStore,
	cards: CardStore,
	characters: () => Promise<string[]>,
	now: number,
): Promise<Response> {
	const guildId = interaction.guild_id;
	const member = interaction.member;
	if (!guildId || !member) return respond({ content: PLAYER_TEXT.guildOnly }, true);
	const sub = interaction.data?.options?.[0];
	const options = sub?.options;
	const self = member.user;
	const selfName = displayName(self, member.nick);

	try {
		switch (sub?.name) {
			case PLAYER.set: {
				const [[current], names] = await Promise.all([store.profiles(guildId, [self.id]), characters()]);
				const result = applyChanges(current, options, { userId: self.id, displayName: selfName, now }, names);
				if (typeof result === "string") return respond({ content: result }, true);
				await store.save(guildId, result);
				return respond({ content: PLAYER_TEXT.saved, embeds: [playerEmbed(result, self, await artUrl(result, cards))] }, true);
			}

			case PLAYER.show: {
				const userOption = option(options, "user");
				const id = typeof userOption === "string" ? userOption : self.id;
				const user = id === self.id ? self : interaction.data?.resolved?.users?.[id];
				const name = id === self.id ? selfName : user ? displayName(user, interaction.data?.resolved?.members?.[id]?.nick) : `<@${id}>`;
				const [profile] = await store.profiles(guildId, [id]);
				if (!profile) return respond({ content: PLAYER_TEXT.none(name) }, true);
				return respond({ embeds: [playerEmbed({ ...profile, displayName: name }, user, await artUrl(profile, cards))] });
			}

			case PLAYER.leaderboard: {
				const players = await store.leaderboard(guildId, LEADERBOARD_SIZE);
				if (players.length === 0) return respond({ content: PLAYER_TEXT.emptyBoard }, true);
				return respond({ embeds: [leaderboardEmbed(players)] });
			}

			case PLAYER.clear: {
				const removed = await store.remove(guildId, self.id);
				return respond({ content: removed ? PLAYER_TEXT.removed : PLAYER_TEXT.nothingToRemove }, true);
			}

			default:
				return respond({ content: "Nani? Unknown /player option." }, true);
		}
	} catch (error) {
		console.error("/player failed:", (error as Error).message);
		return respond({ content: PLAYER_TEXT.failed }, true);
	}
}

/** Autocomplete for /player set: ranks, and character names for the mains. */
export async function playerAutocomplete(interaction: Interaction, characters: () => Promise<string[]>): Promise<Response> {
	const focused = interaction.data?.options?.[0]?.options?.find((o) => o.focused);
	const typed = typeof focused?.value === "string" ? focused.value : "";
	let names: string[] = [];
	try {
		if (focused?.name === "rank") names = rankChoices(typed);
		else if (focused?.name?.startsWith("main") || focused?.name === "art") names = matchTitles(typed, await characters());
	} catch (error) {
		console.error("/player autocomplete failed:", (error as Error).message);
	}
	return Response.json({
		type: CallbackType.AUTOCOMPLETE_RESULT,
		data: { choices: names.slice(0, MAX_CHOICES).map((n) => ({ name: n, value: n })) },
	});
}
