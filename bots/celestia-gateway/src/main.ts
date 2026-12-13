import { ActivityType, Client, Events, GatewayIntentBits, type GuildMember, type Message, type User } from "discord.js";
import { loadConfig, type Config } from "./config.ts";
import { onlineNow, peopleInvolved, type MemberInfo, type Status } from "./presence.ts";
import { askCelestia, type ReplyContext } from "./relay.ts";
import { recentChat, RECENT_LIMIT, type RecentPayload } from "./recent.ts";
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
let client: Client | null = null;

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
		const messages = [...fetched.values()].map((m) => ({
			id: m.id,
			authorId: m.author.id,
			authorName: m.member?.displayName ?? m.author.displayName,
			isBot: m.author.bot,
			content: m.content,
			createdAt: m.createdTimestamp,
		}));
		return recentChat(messages, { botId, now: Date.now(), excludeIds: new Set(referenced ? [referenced.id] : []) });
	} catch (error) {
		log(`Could not read recent messages in channel ${message.channelId}: ${(error as Error).message}`);
		return [];
	}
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

async function onMessage(message: Message): Promise<void> {
	if (message.author.bot || !message.inGuild() || !client?.user) return;

	const botId = client.user.id;
	// Only look up the replied-to message when the message is a reply at all.
	const referenced = message.reference ? await referencedMessage(message) : null;
	const repliedToBot = referenced?.author.id === botId;
	const action = decide(message.content, botId, pending, `${message.channelId}:${message.author.id}`, repliedToBot);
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
		log(`Answered a message in channel ${message.channelId} (${recent.length} recent messages as context).`);
	} catch (error) {
		log(`Failed to answer in channel ${message.channelId}: ${(error as Error).message}`);
	}
}

function createClient(intents: GatewayIntentBits[]): Client {
	const created = new Client({ intents });
	created.once(Events.ClientReady, (ready) => log(`Connected as ${ready.user.tag}.`));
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
