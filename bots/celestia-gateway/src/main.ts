import { Client, Events, GatewayIntentBits, type Message } from "discord.js";
import { loadConfig, type Config } from "./config.ts";
import { askCelestia, type ReplyContext } from "./relay.ts";
import { decide, PendingSummons, typoWarning } from "./triggers.ts";

const MAX_LENGTH = 2000;
const MAX_CONTEXT_LENGTH = 1000;
const PRUNE_EVERY_MS = 10 * 60 * 1000;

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

const client = new Client({
	// MessageContent is privileged: it must also be enabled in the Developer Portal.
	intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
});

function withWarning(text: string, typoedName: string | null): string {
	const warning = typoWarning(typoedName);
	const full = warning ? `${warning}\n${text}` : text;
	const chars = Array.from(full);
	return chars.length <= MAX_LENGTH ? full : chars.slice(0, MAX_LENGTH - 1).join("") + "…";
}

/** Replies to the caller (that one ping is fine); text from the AI never pings anyone else. */
function reply(message: Message, content: string) {
	return message.reply({ content, allowedMentions: { parse: [], repliedUser: true } });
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

client.once(Events.ClientReady, (ready) => log(`Connected as ${ready.user.tag}.`));

client.on(Events.MessageCreate, async (message) => {
	if (message.author.bot || !message.inGuild() || !client.user) return;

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
		const text = await askCelestia(
			{ url: config.relayUrl, token: config.relayToken },
			{
				guildId: message.guildId,
				guildName: message.guild.name,
				userId: message.author.id,
				userName: message.member?.displayName ?? message.author.displayName,
				message: action.content,
				replyTo: replyContext(referenced, botId),
			},
		);
		await reply(message, withWarning(text, action.typoedName));
		log(`Answered a message in channel ${message.channelId}.`);
	} catch (error) {
		log(`Failed to answer in channel ${message.channelId}: ${(error as Error).message}`);
	}
});

setInterval(() => pending.prune(), PRUNE_EVERY_MS).unref();

function shutdown(): void {
	log("Shutting down.");
	void client.destroy().finally(() => process.exit(0));
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

client.login(config.botToken).catch((error: Error) => {
	console.error(`Login failed: ${error.message}`);
	if (/disallowed intents/i.test(error.message)) {
		console.error("Enable the Message Content intent: Developer Portal > Bot > Privileged Gateway Intents.");
	}
	process.exit(1);
});
