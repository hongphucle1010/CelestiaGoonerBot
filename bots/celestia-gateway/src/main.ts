import { ActivityType, Client, Events, GatewayIntentBits, MessageReferenceType, type GuildMember, type Message, type User } from "discord.js";
import { loadConfig, type Config } from "./config.ts";
import { downloadPictures, fetchFacebookPost, isFacebookPost, postEmbeds } from "./facebookPost.ts";
import { downloadVideo, loadPreviewSettings, previewLinks, previewsAllowed, previewText, SerialQueue, type PreviewLink } from "./linkPreview.ts";
import { onlineNow, peopleInvolved, type MemberInfo, type Status } from "./presence.ts";
import { askCelestia, askToChimeIn, type ReplyContext } from "./relay.ts";
import { recentChat, RECENT_LIMIT, type RecentPayload } from "./recent.ts";
import { isPauseRequest, loadSpontaneousSettings, Spontaneity } from "./spontaneous.ts";
import { splitMessage } from "./split.ts";
import { decide, PendingSummons, typoWarning } from "./triggers.ts";

/** The replied-to message, whole: Discord allows up to 4000 characters with Nitro. */
const MAX_CONTEXT_LENGTH = 4000;
const PRUNE_EVERY_MS = 10 * 60 * 1000;

const BASE_INTENTS = [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent];
// Privileged: enable "Presence Intent" and "Server Members Intent" in the Developer Portal.
// Without them the bot still runs, just without "who is online" and member roles.
const PRESENCE_INTENTS = [GatewayIntentBits.GuildPresences, GatewayIntentBits.GuildMembers];
const SHOWN_ACTIVITIES = new Set([ActivityType.Playing, ActivityType.Streaming, ActivityType.Competing]);

function log(text: string): void {
	console.log(`${new Date().toISOString()} ${text}`);
}

let config: Config;
try {
	config = loadConfig(process.env);
} catch (error) {
	console.error((error as Error).message);
	process.exit(1);
}

const pending = new PendingSummons();
const spontaneity = new Spontaneity(loadSpontaneousSettings(process.env));
const previews = loadPreviewSettings(process.env);
const downloads = new SerialQueue();
let client: Client | null = null;
/** Her application emojis by name ("celestia_laugh" → "celestia_laugh:123…"), for reactions. */
let appEmojis = new Map<string, string>();
const EMOJI_REFRESH_MS = 60 * 60 * 1000;

async function loadAppEmojis(): Promise<void> {
	try {
		const emojis = await client?.application?.emojis.fetch();
		if (emojis) appEmojis = new Map([...emojis.values()].map((e) => [e.name ?? "", `${e.name}:${e.id}`]));
	} catch (error) {
		log(`Could not load application emojis: ${(error as Error).message}`);
	}
}

function withWarning(text: string, typoedName: string | null): string {
	const warning = typoWarning(typoedName);
	return warning ? `${warning}\n${text}` : text;
}

/**
 * Replies to the caller (that one ping is fine); text from the AI never pings anyone else.
 * A long answer (a translation, say) continues in up to 3 more messages in the channel.
 */
async function reply(message: Message, content: string): Promise<void> {
	const [first, ...rest] = splitMessage(content);
	await message.reply({ content: first, allowedMentions: { parse: [], repliedUser: true } });
	for (const part of rest) {
		if (!message.channel.isSendable()) return;
		await message.channel.send({ content: part, allowedMentions: { parse: [] } });
	}
}

/** The message this one replies to, if any; discord.js usually has it from the payload. */
async function referencedMessage(message: Message): Promise<Message | null> {
	if (!message.reference?.messageId) return null;
	try {
		return await message.fetchReference();
	} catch {
		return null;
	}
}

function replyContext(referenced: Message | null, botId: string): ReplyContext | undefined {
	const content = referenced?.content.trim();
	if (!referenced || !content) return undefined;
	return {
		authorName: referenced.member?.displayName ?? referenced.author.displayName,
		fromCelestia: referenced.author.id === botId,
		content: Array.from(content).slice(0, MAX_CONTEXT_LENGTH).join(""),
	};
}

/**
 * The channel's recent messages before this one (one API call; needs Read Message History).
 * Any failure just means no recent context: it must never stop the reply.
 */
async function recentContext(message: Message, botId: string, referenced: Message | null): Promise<RecentPayload[]> {
	try {
		const fetched = await message.channel.messages.fetch({ limit: RECENT_LIMIT, before: message.id });
		const nameOf = (m: Message) => m.member?.displayName ?? m.author.displayName;
		const messages = [...fetched.values()].map((m) => ({
			id: m.id,
			authorId: m.author.id,
			authorName: nameOf(m),
			isBot: m.author.bot,
			content: m.content,
			createdAt: m.createdTimestamp,
			replyTo: repliedAuthor(m, fetched.get(m.reference?.messageId ?? ""), nameOf),
		}));
		return recentChat(messages, { botId, now: Date.now(), excludeIds: new Set(referenced ? [referenced.id] : []) });
	} catch (error) {
		log(`Could not read recent messages in channel ${message.channelId}: ${(error as Error).message}`);
		return [];
	}
}

/**
 * Who a fetched message replies to: the replied-to message when it is in the same batch
 * (server nickname), else Discord's repliedUser. Undefined for messages that are not replies.
 */
function repliedAuthor(
	m: Message,
	inBatch: Message | undefined,
	nameOf: (m: Message) => string,
): { authorId: string; authorName: string } | undefined {
	if (!m.reference?.messageId || m.reference.type === MessageReferenceType.Forward) return undefined;
	if (inBatch) return { authorId: inBatch.author.id, authorName: nameOf(inBatch) };
	const user = m.mentions.repliedUser;
	return user ? { authorId: user.id, authorName: user.displayName } : undefined;
}

/** discord.js member (or bare user) to the plain shape presence.ts works with. */
function memberInfo(member: GuildMember | null | undefined, user: User): MemberInfo {
	const presence = member?.presence;
	const activity = presence?.activities.find((a) => SHOWN_ACTIVITIES.has(a.type))?.name;
	const roles = member
		? [...member.roles.cache.values()]
				.filter((role) => role.id !== member.guild.id)
				.sort((a, b) => b.position - a.position)
				.map((role) => role.name)
		: [];
	return {
		id: user.id,
		name: member?.displayName ?? user.displayName,
		bot: user.bot,
		roles,
		status: presence?.status as Status | undefined,
		activity,
	};
}

/**
 * Uninvited: a free emoji reaction, and sometimes one look at the chat, where the Worker
 * writes a short message or passes. Failures are only logged.
 */
async function maybeChimeIn(message: Message<true>, botId: string, addressed: boolean, repliedToOther: boolean): Promise<void> {
	const decision = spontaneity.observe(message.channelId, message.author.id, message.content, addressed, repliedToOther);
	if (decision.reaction) {
		const emoji = appEmojis.get(decision.reaction);
		if (emoji) await message.react(emoji).catch((error: Error) => log(`Reaction failed: ${error.message}`));
	}
	if (!decision.look) return;

	const recent = await recentContext(message, botId, null);
	const text = await askToChimeIn(
		{ url: config.relayUrl, token: config.relayToken },
		{
			guildId: message.guildId,
			guildName: message.guild.name,
			userId: message.author.id,
			userName: message.member?.displayName ?? message.author.displayName,
			message: message.content.trim() || "(an image or a sticker)",
			recent,
			people: peopleInvolved(memberInfo(message.member, message.author), [], null),
		},
	);
	if (!text || !message.channel.isSendable()) {
		log(`Looked at channel ${message.channelId}: passed.`);
		return;
	}
	await message.channel.send({ content: splitMessage(text)[0], allowedMentions: { parse: [] } });
	spontaneity.spoke(message.channelId, true);
	log(`Chimed in on her own in channel ${message.channelId} (via chime-in).`);
}

/**
 * Instagram and Facebook links get a reply with the video attached (yt-dlp, one download at a time), and
 * the original message's picture-only preview is hidden. Failures are only logged.
 */
/** A Facebook post without a video: the Worker reads it in a browser; post its text and pictures. */
async function previewFacebookPost(message: Message<true>, link: PreviewLink, started: number): Promise<void> {
	const result = await fetchFacebookPost({ url: config.relayUrl, token: config.relayToken }, link.url);
	if ("error" in result) {
		log(`facebook ${link.id}: no post preview (${result.error}).`);
		return;
	}
	const pictures = await downloadPictures(result.post.images);
	try {
		await message.reply({
			embeds: postEmbeds(result.post, pictures),
			files: pictures.map((p) => ({ attachment: p.data, name: p.name })),
			allowedMentions: { parse: [], repliedUser: false },
		});
		await message.suppressEmbeds(true).catch((error: Error) => log(`Could not hide the preview: ${error.message}`));
		log(`facebook ${link.id}: posted the post with ${pictures.length} picture(s) in ${Date.now() - started} ms.`);
	} catch (error) {
		log(`facebook ${link.id}: post preview failed: ${(error as Error).message}`);
	}
}

function previewVideos(message: Message<true>): void {
	if (!previewsAllowed(previews, message.guildId, message.channelId)) return;
	for (const link of previewLinks(message.content)) {
		const queued = downloads.push(async () => {
			await message.channel.sendTyping().catch(() => undefined);
			const started = Date.now();
			const video = await downloadVideo(link, {
				ytDlp: previews.ytDlp,
				onError: (reason) => log(`${link.site} ${link.id}: no preview (${reason}).`),
			});
			if (!video) {
				if (link.site === "facebook" && isFacebookPost(link.url)) await previewFacebookPost(message, link, started);
				return;
			}
			try {
				await message.reply({
					content: previewText(link, video),
					files: [{ attachment: video.file, name: `${link.id}.mp4` }],
					allowedMentions: { parse: [], repliedUser: false },
				});
				await message.suppressEmbeds(true).catch((error: Error) => log(`Could not hide the preview: ${error.message}`));
				log(`${link.site} ${link.id}: posted ${Math.round(video.bytes / 1024)} KB in ${Date.now() - started} ms.`);
			} catch (error) {
				log(`${link.site} ${link.id}: upload failed: ${(error as Error).message}`);
			} finally {
				await video.cleanup();
			}
		});
		if (!queued) log(`${link.site} ${link.id}: skipped, too many downloads waiting.`);
	}
}

async function onMessage(message: Message): Promise<void> {
	if (message.author.bot || !message.inGuild() || !client?.user) return;
	previewVideos(message);

	const botId = client.user.id;
	// "Celestia, quiet": no chiming in or reactions in this channel for a while. Free, no AI.
	if (spontaneity.isAllowed(message.channelId) && isPauseRequest(message.content, botId)) {
		spontaneity.pause(message.channelId);
		const emoji = appEmojis.get("celestia_worried");
		if (emoji) await message.react(emoji).catch(() => undefined);
		log(`Paused chiming in for channel ${message.channelId}.`);
		return;
	}
	// Only look up the replied-to message when the message is a reply at all.
	const referenced = message.reference ? await referencedMessage(message) : null;
	const repliedToBot = referenced?.author.id === botId;
	// A reply to someone else is said to them: it neither counts as the follow-up to a bare
	// summon nor gets an uninvited look. Without the fetched message, fall back on the reference.
	// Forwarded messages also carry a reference; they are not replies.
	const isReply = Boolean(message.reference?.messageId) && message.reference?.type !== MessageReferenceType.Forward;
	const repliedToOther = isReply && !repliedToBot && message.mentions.repliedUser?.id !== botId;
	const action = decide(message.content, botId, pending, `${message.channelId}:${message.author.id}`, repliedToBot, repliedToOther);
	if (spontaneity.enabled) {
		await maybeChimeIn(message, botId, action.kind !== "none", repliedToOther).catch((error: Error) =>
			log(`Chime-in failed in channel ${message.channelId}: ${error.message}`),
		);
	}
	if (action.kind === "none") return;

	try {
		if (action.kind === "greet") {
			await reply(message, withWarning("haiii", action.typoedName));
			return;
		}
		await message.channel.sendTyping().catch(() => undefined);

		const mentioned = [...message.mentions.users.values()].map((user) =>
			memberInfo(message.mentions.members?.get(user.id), user),
		);
		const repliedAuthor = referenced ? memberInfo(referenced.member, referenced.author) : null;
		// Empty without the Presence intent: then Celestia simply doesn't know who is online.
		const everyone = [...message.guild.presences.cache.values()]
			.filter((presence) => presence.member)
			.map((presence) => memberInfo(presence.member, presence.member!.user));

		const recent = await recentContext(message, botId, referenced);
		const text = await askCelestia(
			{ url: config.relayUrl, token: config.relayToken },
			{
				guildId: message.guildId,
				guildName: message.guild.name,
				userId: message.author.id,
				userName: message.member?.displayName ?? message.author.displayName,
				message: action.content,
				replyTo: replyContext(referenced, botId),
				recent,
				people: peopleInvolved(memberInfo(message.member, message.author), mentioned, repliedAuthor),
				online: onlineNow(everyone),
			},
		);
		await reply(message, withWarning(text, action.typoedName));
		spontaneity.spoke(message.channelId, false);
		log(`Answered a message in channel ${message.channelId} via ${action.via} (${recent.length} recent messages as context).`);
	} catch (error) {
		log(`Failed to answer in channel ${message.channelId}: ${(error as Error).message}`);
	}
}

function createClient(intents: GatewayIntentBits[]): Client {
	const created = new Client({ intents });
	created.once(Events.ClientReady, (ready) => {
		log(`Connected as ${ready.user.tag}.`);
		if (previews.guilds.size || previews.channels.size) {
			log(`Instagram/Facebook previews are on in ${previews.guilds.size} server(s) and ${previews.channels.size} more channel(s).`);
		}
		if (spontaneity.enabled) {
			log("Chiming in and reactions are on for the configured channels.");
			void loadAppEmojis();
		}
	});
	created.on(Events.MessageCreate, (message) => void onMessage(message));
	return created;
}

async function start(): Promise<void> {
	client = createClient([...BASE_INTENTS, ...PRESENCE_INTENTS]);
	try {
		await client.login(config.botToken);
		log("Presence and member intents are on: Celestia can see who is online.");
		return;
	} catch (error) {
		if (!/disallowed intents/i.test((error as Error).message)) throw error;
		log("Presence/Server Members intents are not enabled in the Developer Portal; running without them.");
		await client.destroy();
	}
	client = createClient(BASE_INTENTS);
	await client.login(config.botToken);
}

setInterval(() => pending.prune(), PRUNE_EVERY_MS).unref();
setInterval(() => void (spontaneity.enabled && loadAppEmojis()), EMOJI_REFRESH_MS).unref();

function shutdown(): void {
	log("Shutting down.");
	void (client?.destroy() ?? Promise.resolve()).finally(() => process.exit(0));
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

start().catch((error: Error) => {
	console.error(`Login failed: ${error.message}`);
	if (/disallowed intents/i.test(error.message)) {
		console.error("Enable the Message Content intent: Developer Portal > Bot > Privileged Gateway Intents.");
	}
	process.exit(1);
});
