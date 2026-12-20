import { COMMAND, MAX_PROMPT_LENGTH } from "./commands";
import {
	describeWhere,
	generateReply,
	parseReasoning,
	type ReplyMode,
	type ReplyRequest,
	type RecentMessage,
	type ReplyTarget,
	type Tier,
} from "./deepseek";
import {
	CallbackType,
	CommandType,
	DiscordRest,
	displayName,
	EPHEMERAL,
	InteractionType,
	NO_MENTIONS,
	truncate,
	type Interaction,
} from "./discord";
import { buildContext, uniquePeople, type OnlineMember, type Person } from "./context";
import type { CelestiaEnv } from "./env";
import { cachedCatalog, emojiInstructions, renderEmojis, type EmojiCatalog } from "./emoji";
import { cachedValue } from "./cache";
import { D1WikiStore, findExcerpts, knowledgeContext, planLookup, sources, type WikiStore } from "./wiki";
import { D1LoreStore, type LoreStore } from "./lore";
import { handleLore } from "./loreCommand";
import { cardAutocomplete, D1CardStore, handleCard, type CardStore } from "./card";
import { D1PlayerStore, handlePlayer, playerAutocomplete, playerSummary, type PlayerStore } from "./player";
import { SYSTEM_PROMPT } from "./persona";
import { D1Store, type Store } from "./store";
import { verifyDiscordSignature } from "./verify";
import { classifyTier, fallbackTier, ruleTier, type ClassifyInput } from "./router";
import { formatTranslation, MAX_TRANSLATE_CHARS, translateToEnglish, type Translation } from "./translate";

/** Things the handler needs from the outside world; replaced by fakes in tests. */
export interface Deps {
	store: Store;
	lore: LoreStore;
	discord: DiscordRest;
	/** Picks the model from `request.tier` (chat when absent). */
	generate: (request: Omit<ReplyRequest, "apiKey" | "model" | "system" | "reasoning">) => Promise<string>;
	/** Asks the cheap model whether a message needs the smart tier; null when unsure. */
	classify: (input: ClassifyInput) => Promise<Tier | null>;
	/** Translates a message to English with the chat model. */
	translate: (text: string) => Promise<Translation>;
	now: () => number;
	/** Celestia's custom emotes; empty when none or when Discord cannot be reached. */
	emojis: () => Promise<EmojiCatalog>;
	wiki: WikiStore;
	/** Wiki page titles (cached), used to spot game questions. */
	wikiTitles: () => Promise<string[]>;
	/** Character cards for /card. */
	cards: CardStore;
	/** Titles that have a card (cached), for /card and its autocomplete. */
	cardTitles: () => Promise<string[]>;
	/** Self-reported Strinova player cards for /player. */
	players: PlayerStore;
	/** Runs work after the response is sent (ctx.waitUntil in production). */
	defer: (work: Promise<unknown>) => void;
}

/** One cached emoji loader per Worker isolate, created on first use. */
let emojiLoader: (() => Promise<EmojiCatalog>) | null = null;
let wikiTitleLoader: (() => Promise<string[]>) | null = null;
let cardTitleLoader: (() => Promise<string[]>) | null = null;

export function productionDeps(env: CelestiaEnv, ctx: ExecutionContext): Deps {
	const discord = new DiscordRest(env.DISCORD_APPLICATION_ID, env.DISCORD_BOT_TOKEN, fetch);
	emojiLoader ??= cachedCatalog(() => discord.applicationEmojis());
	const wiki = new D1WikiStore(env.DB);
	wikiTitleLoader ??= cachedValue("wiki titles", () => wiki.titles(), [] as string[]);
	const cards = new D1CardStore(env.DB);
	cardTitleLoader ??= cachedValue("card titles", () => cards.cardTitles(), [] as string[]);
	return {
		store: new D1Store(env.DB),
		lore: new D1LoreStore(env.DB),
		discord,
		emojis: emojiLoader,
		wiki,
		wikiTitles: wikiTitleLoader,
		cards,
		cardTitles: cardTitleLoader,
		players: new D1PlayerStore(env.DB),
		generate: (request) => {
			const smart = request.tier === "smart" && Boolean(env.SMART_MODEL);
			return generateReply({
				...request,
				apiKey: env.DEEPSEEK_API_KEY,
				model: smart ? env.SMART_MODEL! : env.DEEPSEEK_MODEL,
				reasoning: smart ? parseReasoning(env.SMART_REASONING) : null,
				system: SYSTEM_PROMPT,
			});
		},
		classify: (input) => classifyTier(input, { apiKey: env.DEEPSEEK_API_KEY, model: env.DEEPSEEK_MODEL }),
		translate: (text) => translateToEnglish(text, { apiKey: env.DEEPSEEK_API_KEY, model: env.DEEPSEEK_MODEL }),
		now: Date.now,
		defer: (work) => ctx.waitUntil(work),
	};
}

export const TEXT = {
	lagged: "Ara... my brain lagged. Try that again in a sec.",
	tired: "[dramatic anime sigh] Celestia is out of energy for today. Try again tomorrow, baka.",
	notConfigured: "Celestia is not configured yet (missing DeepSeek key).",
	empty: "You need to give me something to work with, baka.",
	unreadable: "Ehhh? I can't read that message (no text in it).",
	badReplyTo: "That `reply_to` value is invalid. Use a link or ID of a message in this channel.",
	noChannel: "I can't post here.",
	unknown: "Nani? I don't know that command.",
	help: [
		"**Celestia commands**",
		"`/celestia message` — ask me something; I answer here.",
		"`/celestiacall message [reply_to]` — I say your line in my style, as my own message.",
		"Right-click a message › **Apps › Ask Celestia** — I reply to that message.",
		"`/wiki question` — ask me about Strinova (characters, skills, weapons, maps); I answer from the wiki.",
		"`/lore me note` — tell me about yourself; `/lore show` — what I know (Manage Server can set others' notes and server notes).",
		"Or just talk to me: `Celestia chan~ …`, mention me anywhere, or reply to one of my messages.",
		"`/ping` — check that I'm awake.",
	].join("\n"),
};

function json(body: unknown, status = 200): Response {
	return Response.json(body, { status });
}

function message(content: string, ephemeral = false): Response {
	return json({
		type: CallbackType.MESSAGE,
		data: { content, allowed_mentions: NO_MENTIONS, ...(ephemeral ? { flags: EPHEMERAL } : {}) },
	});
}

function deferred(ephemeral: boolean): Response {
	return json({ type: CallbackType.DEFERRED_MESSAGE, ...(ephemeral ? { data: { flags: EPHEMERAL } } : {}) });
}

function stringOption(interaction: Interaction, name: string): string | undefined {
	const value = interaction.data?.options?.find((option) => option.name === name)?.value;
	return typeof value === "string" ? value.trim() : undefined;
}

/** Accepts a message ID or a discord.com message link; the message must be in `channelId`. */
export function parseReplyTarget(input: string, channelId: string): string | null {
	if (/^\d{17,20}$/.test(input)) return input;
	const link = /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/channels\/(?:\d+|@me)\/(\d+)\/(\d{17,20})$/.exec(input);
	return link && link[1] === channelId ? link[2] : null;
}

export function utcDay(now: number): string {
	return new Date(now).toISOString().slice(0, 10);
}

export interface Conversation {
	scopeId: string;
	userId: string;
	userName: string;
	where: string;
	message: string;
	mode: ReplyMode;
	/** Context only: not stored in history. */
	replyTo?: ReplyTarget;
	/** Recent channel chat from the Gateway; context only, not stored in history. */
	recent?: RecentMessage[];
	guildId?: string | null;
	/** The caller's own name when `userName` names someone else (Ask Celestia). */
	callerName?: string;
	/** People involved besides the caller (the caller is added automatically). */
	people?: Person[];
	online?: OnlineMember[];
}

/** Lore and presence for this conversation; a lore failure must not stop the reply. */
async function liveContext(deps: Deps, conversation: Conversation): Promise<string | null> {
	// The Gateway may describe the caller too (roles, presence): merge that into the caller entry.
	const described = conversation.people?.find((p) => p.id === conversation.userId);
	const caller: Person = {
		...described,
		id: conversation.userId,
		name: conversation.callerName ?? conversation.userName,
		relation: "caller",
	};
	const people = uniquePeople([caller, ...(conversation.people ?? [])]);
	if (!conversation.guildId) return buildContext({ people: [], memberNotes: [], serverNotes: [], online: conversation.online });
	try {
		const [memberNotes, serverNotes, players] = await Promise.all([
			deps.lore.memberNotes(conversation.guildId, people.map((p) => p.id)),
			deps.lore.serverNotes(conversation.guildId),
			// Player cards are extra: a failure there must not drop the lore.
			deps.players.profiles(conversation.guildId, people.map((p) => p.id)).catch(() => []),
		]);
		const games = new Map(players.map((p) => [p.userId, playerSummary(p)]));
		// Only describe people who have something to say about them, plus the caller.
		const relevant = people.filter(
			(p) => p.relation === "caller" || p.roles?.length || p.status || memberNotes.some((n) => n.userId === p.id) || games.has(p.id),
		);
		return buildContext({ people: relevant, memberNotes, serverNotes, online: conversation.online, players: games });
	} catch (error) {
		console.error("Loading lore failed:", (error as Error).message);
		return buildContext({ people, memberNotes: [], serverNotes: [], online: conversation.online });
	}
}

type ConversationResult =
	| { ok: true; reply: string; sources: { title: string; url: string }[] }
	| { ok: false; text: string };

/** Wiki excerpts when the message is about the game (always for /wiki); never fails the reply. */
async function gameKnowledge(deps: Deps, conversation: Conversation) {
	if (conversation.mode === "styleRewrite") return [];
	try {
		const titles = await deps.wikiTitles();
		const lookupText = [conversation.message, conversation.replyTo?.content].filter(Boolean).join("\n");
		const plan = planLookup(lookupText, titles, conversation.mode === "wiki");
		return plan ? await findExcerpts(deps.wiki, lookupText, plan) : [];
	} catch (error) {
		console.error("Wiki lookup failed:", (error as Error).message);
		return [];
	}
}

/** Time for a smart reply, leaving room for a chat fallback inside the relay's 25 s timeout. */
export const SMART_TIMEOUT_MS = 14_000;
const FALLBACK_TIMEOUT_MS = 7_000;

/** Rules first, then the classifier; never throws. */
async function chooseTier(deps: Deps, conversation: Conversation): Promise<{ tier: Tier | null; via: string }> {
	const byRule = ruleTier(conversation.mode, conversation.message);
	if (byRule) return { tier: byRule, via: "rule" };
	try {
		return { tier: await deps.classify({ message: conversation.message, replyTo: conversation.replyTo }), via: "classifier" };
	} catch {
		return { tier: null, via: "classifier" };
	}
}

/** Daily cap, history in, DeepSeek, history out. Never throws. Shared by commands and /relay. */
export async function converse(env: CelestiaEnv, deps: Deps, conversation: Conversation): Promise<ConversationResult> {
	if (!env.DEEPSEEK_API_KEY) return { ok: false, text: TEXT.notConfigured };
	try {
		const limit = Number(env.DAILY_AI_LIMIT) || 0;
		if (!(await deps.store.takeDailyCall(utcDay(deps.now()), limit))) return { ok: false, text: TEXT.tired };

		const [history, context, emojis, excerpts, choice] = await Promise.all([
			deps.store.recentTurns(conversation.scopeId, conversation.userId),
			liveContext(deps, conversation),
			deps.emojis(),
			gameKnowledge(deps, conversation),
			chooseTier(deps, conversation),
		]);
		let tier = choice.tier ?? fallbackTier(conversation.message, excerpts.length > 0);
		const via = choice.tier ? choice.via : "fallback";
		// The smart model costs more, so it has its own daily cap; past it, the chat model answers.
		const smartLimit = Number(env.SMART_DAILY_LIMIT) || 0;
		if (tier === "smart" && !(env.SMART_MODEL && (await deps.store.takeDailyCall(`${utcDay(deps.now())}:smart`, smartLimit)))) {
			tier = "chat";
		}
		console.log(`Celestia reply: tier=${tier} via=${via} mode=${conversation.mode}`);

		const request = {
			history,
			message: conversation.message,
			userName: conversation.userName,
			where: conversation.where,
			mode: conversation.mode,
			replyTo: conversation.replyTo,
			recent: conversation.recent,
			context,
			emotes: emojiInstructions(emojis),
			knowledge: knowledgeContext(excerpts),
		};
		let answer: string;
		if (tier === "smart") {
			try {
				answer = await deps.generate({ ...request, tier, timeoutMs: SMART_TIMEOUT_MS });
			} catch (error) {
				console.error("Smart reply failed, using the chat model:", (error as Error).message);
				answer = await deps.generate({ ...request, tier: "chat", timeoutMs: FALLBACK_TIMEOUT_MS });
			}
		} else {
			answer = await deps.generate({ ...request, tier });
		}
		// History keeps the short ":name:" form; the posted reply gets real emoji markup.
		const raw = truncate(answer);
		const reply = truncate(renderEmojis(raw, emojis));
		await deps.store.appendTurns(
			conversation.scopeId,
			conversation.userId,
			[
				{ role: "user", content: conversation.message },
				{ role: "assistant", content: raw },
			],
			deps.now(),
		);
		return { ok: true, reply, sources: sources(excerpts) };
	} catch (error) {
		console.error("Celestia conversation failed:", (error as Error).message);
		return { ok: false, text: TEXT.lagged };
	}
}

/** What chimeIn() decided: a message to post, or nothing (PASS, a cap, or any failure). */
export type ChimeResult = { reply: string } | { pass: true; why: string };

/** True when the model chose not to speak ("PASS", maybe with punctuation or quotes). */
export function isPass(answer: string): boolean {
	return /^\W*pass\W*$/i.test(answer.trim()) || /^\W*pass\b/i.test(answer.trim().split("\n")[0] ?? "");
}

/**
 * Celestia chimes in uninvited (Gateway only): one DeepSeek call that either writes a short
 * message for the room or says PASS. Own daily caps, separate from DAILY_AI_LIMIT; nothing
 * is stored in history (she was not talking with anyone). Never throws, never posts errors.
 */
export async function chimeIn(env: CelestiaEnv, deps: Deps, conversation: Conversation): Promise<ChimeResult> {
	if (!env.DEEPSEEK_API_KEY) return { pass: true, why: "not configured" };
	if (!conversation.recent?.length) return { pass: true, why: "no recent chat" };
	try {
		const day = utcDay(deps.now());
		const looks = Number(env.SPONTANEOUS_DAILY_LIMIT) || 0;
		if (!(await deps.store.takeDailyCall(`${day}:spontaneous`, looks))) return { pass: true, why: "look cap" };

		const [context, emojis] = await Promise.all([liveContext(deps, conversation), deps.emojis()]);
		const answer = await deps.generate({
			history: [],
			message: conversation.message,
			userName: conversation.userName,
			where: conversation.where,
			mode: "spontaneous",
			recent: conversation.recent,
			context,
			emotes: emojiInstructions(emojis),
			knowledge: null,
			tier: "chat",
		});
		if (isPass(answer)) {
			console.log("Celestia chime-in: pass");
			return { pass: true, why: "model passed" };
		}
		const replies = Number(env.SPONTANEOUS_REPLY_LIMIT) || 0;
		if (!(await deps.store.takeDailyCall(`${day}:spontaneous-reply`, replies))) return { pass: true, why: "reply cap" };
		console.log("Celestia chime-in: spoke");
		return { reply: truncate(renderEmojis(truncate(answer), emojis)) };
	} catch (error) {
		console.error("Celestia chime-in failed:", (error as Error).message);
		return { pass: true, why: "error" };
	}
}

/** Translates one message to English under the daily cap; no history is kept. Never throws. */
export async function translateMessage(
	env: CelestiaEnv,
	deps: Deps,
	text: string,
	authorName: string,
): Promise<ConversationResult> {
	if (!env.DEEPSEEK_API_KEY) return { ok: false, text: TEXT.notConfigured };
	try {
		const limit = Number(env.DAILY_AI_LIMIT) || 0;
		if (!(await deps.store.takeDailyCall(utcDay(deps.now()), limit))) return { ok: false, text: TEXT.tired };
		const result = await deps.translate(Array.from(text).slice(0, MAX_TRANSLATE_CHARS).join(""));
		console.log(`Celestia translation: from=${result.from ?? "?"} chars=${text.length}`);
		// Not truncated: the Gateway and createMessage split long translations into several messages.
		return { ok: true, reply: formatTranslation(result, authorName), sources: [] };
	} catch (error) {
		console.error("Celestia translation failed:", (error as Error).message);
		return { ok: false, text: TEXT.lagged };
	}
}

/** Runs after the deferred response: the visible answer, or an error in the caller's ephemeral reply. */
async function finish(deps: Deps, token: string, work: () => Promise<void>): Promise<void> {
	try {
		await work();
	} catch (error) {
		console.error("Celestia follow-up failed:", (error as Error).message);
		await deps.discord.editOriginal(token, TEXT.lagged).catch(() => undefined);
	}
}

function handleCommand(interaction: Interaction, env: CelestiaEnv, deps: Deps): Response | Promise<Response> {
	const data = interaction.data;
	const caller = interaction.member?.user ?? interaction.user;
	if (!data || !caller) return message(TEXT.unknown, true);

	const base = {
		scopeId: interaction.guild_id ?? "dm",
		guildId: interaction.guild_id ?? null,
		userId: caller.id,
		userName: displayName(caller, interaction.member?.nick),
		where: describeWhere(interaction.guild_id),
	};
	const channelId = interaction.channel_id;

	switch (data.name) {
		case COMMAND.lore:
			return handleLore(interaction, deps.lore, deps.now());

		case COMMAND.card:
			return handleCard(interaction, deps.cards, deps.cardTitles);

		case COMMAND.player:
			return handlePlayer(interaction, deps.players, deps.cards, deps.cardTitles, deps.now());

		case COMMAND.ping:
			return message("Pong! [sips tea]");

		case COMMAND.help:
			return message(TEXT.help, true);

		case COMMAND.ask: {
			const text = stringOption(interaction, "message")?.slice(0, MAX_PROMPT_LENGTH);
			if (!text) return message(TEXT.empty, true);
			// Public deferred reply: everyone sees the question and the answer.
			deps.defer(
				finish(deps, interaction.token, async () => {
					const result = await converse(env, deps, { ...base, message: text, mode: "normal" });
					const question = `> **${base.userName}:** ${text.replace(/\n/g, "\n> ")}`;
					await deps.discord.editOriginal(interaction.token, `${question}\n${result.ok ? result.reply : result.text}`);
				}),
			);
			return deferred(false);
		}

		case COMMAND.wiki: {
			const text = stringOption(interaction, "question")?.slice(0, MAX_PROMPT_LENGTH);
			if (!text) return message(TEXT.empty, true);
			deps.defer(
				finish(deps, interaction.token, async () => {
					const result = await converse(env, deps, { ...base, message: text, mode: "wiki" });
					const question = `> **${base.userName}:** ${text.replace(/\n/g, "\n> ")}`;
					// Subtext line with the pages used: the wiki's CC BY-SA licence asks for attribution.
					const credit =
						result.ok && result.sources.length
							? `\n-# Source: ${result.sources.map((s) => `[${s.title}](<${s.url}>)`).join(" · ")} (Strinova Wiki, CC BY-SA 4.0)`
							: "";
					await deps.discord.editOriginal(
						interaction.token,
						`${question}\n${result.ok ? result.reply : result.text}${credit}`,
					);
				}),
			);
			return deferred(false);
		}

		case COMMAND.call: {
			const text = stringOption(interaction, "message")?.slice(0, MAX_PROMPT_LENGTH);
			if (!text) return message(TEXT.empty, true);
			if (!channelId) return message(TEXT.noChannel, true);
			const replyInput = stringOption(interaction, "reply_to");
			const replyTo = replyInput ? parseReplyTarget(replyInput, channelId) : undefined;
			if (replyTo === null) return message(TEXT.badReplyTo, true);
			// Ephemeral "thinking…" for the caller; the line itself is posted as Celestia's own message.
			deps.defer(
				finish(deps, interaction.token, async () => {
					const result = await converse(env, deps, { ...base, message: text, mode: "styleRewrite" });
					if (!result.ok) return deps.discord.editOriginal(interaction.token, result.text);
					await deps.discord.createMessage(channelId, result.reply, replyTo);
					await deps.discord.deleteOriginal(interaction.token);
				}),
			);
			return deferred(true);
		}

		case COMMAND.askAboutMessage: {
			if (data.type !== CommandType.MESSAGE || !data.target_id) return message(TEXT.unknown, true);
			const target = data.resolved?.messages?.[data.target_id];
			const text = target?.content.trim().slice(0, MAX_PROMPT_LENGTH);
			if (!target || !text) return message(TEXT.unreadable, true);
			deps.defer(
				finish(deps, interaction.token, async () => {
					const result = await converse(env, deps, {
						...base,
						userName: displayName(target.author),
						callerName: base.userName,
						people: [{ id: target.author.id, name: displayName(target.author), relation: "asked-about" }],
						message: text,
						mode: "normal",
					});
					if (!result.ok) return deps.discord.editOriginal(interaction.token, result.text);
					await deps.discord.createMessage(target.channel_id, result.reply, target.id);
					await deps.discord.deleteOriginal(interaction.token);
				}),
			);
			return deferred(true);
		}

		case COMMAND.translateMessage: {
			if (data.type !== CommandType.MESSAGE || !data.target_id) return message(TEXT.unknown, true);
			const target = data.resolved?.messages?.[data.target_id];
			const text = target?.content.trim();
			if (!target || !text) return message(TEXT.unreadable, true);
			deps.defer(
				finish(deps, interaction.token, async () => {
					const result = await translateMessage(env, deps, text, displayName(target.author));
					if (!result.ok) return deps.discord.editOriginal(interaction.token, result.text);
					await deps.discord.createMessage(target.channel_id, result.reply, target.id);
					await deps.discord.deleteOriginal(interaction.token);
				}),
			);
			return deferred(true);
		}

		default:
			return message(TEXT.unknown, true);
	}
}

/** POST /interactions: verify Discord's signature, then answer within Discord's 3-second window. */
export async function handleInteraction(request: Request, env: CelestiaEnv, deps: Deps): Promise<Response> {
	if (!env.DISCORD_PUBLIC_KEY) return json({ error: "not_configured" }, 503);

	const body = await request.text();
	const valid = await verifyDiscordSignature(
		env.DISCORD_PUBLIC_KEY,
		request.headers.get("X-Signature-Ed25519"),
		request.headers.get("X-Signature-Timestamp"),
		body,
	);
	if (!valid) return json({ error: "invalid_signature" }, 401);

	let interaction: Interaction;
	try {
		interaction = JSON.parse(body) as Interaction;
	} catch {
		return json({ error: "invalid_json" }, 400);
	}

	if (interaction.type === InteractionType.PING) return json({ type: CallbackType.PONG });
	if (interaction.type === InteractionType.APPLICATION_COMMAND) return handleCommand(interaction, env, deps);
	if (interaction.type === InteractionType.AUTOCOMPLETE && interaction.data?.name === COMMAND.card) {
		return cardAutocomplete(interaction, deps.cardTitles);
	}
	if (interaction.type === InteractionType.AUTOCOMPLETE && interaction.data?.name === COMMAND.player) {
		return playerAutocomplete(interaction, deps.cardTitles);
	}
	return json({ error: "unsupported_interaction" }, 400);
}
