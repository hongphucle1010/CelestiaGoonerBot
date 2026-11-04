/**
 * Registers Celestia's commands with Discord (bulk overwrite: commands not listed are removed).
 * Run from workers/celestia: `npm run register-commands` (reads .dev.vars).
 * With DISCORD_GUILD_ID set, commands go to that server only and update instantly;
 * without it, they are registered globally.
 */
import { COMMAND_DEFINITIONS } from "../src/commands.ts";

const applicationId = process.env.DISCORD_APPLICATION_ID?.trim();
const botToken = process.env.DISCORD_BOT_TOKEN?.trim();
const guildId = process.env.DISCORD_GUILD_ID?.trim();

if (!applicationId || !botToken) {
	console.error("Set DISCORD_APPLICATION_ID and DISCORD_BOT_TOKEN in .dev.vars first.");
	process.exit(1);
}

const path = guildId
	? `/applications/${applicationId}/guilds/${guildId}/commands`
	: `/applications/${applicationId}/commands`;

const response = await fetch(`https://discord.com/api/v10${path}`, {
	method: "PUT",
	headers: {
		Authorization: `Bot ${botToken}`,
		"Content-Type": "application/json",
		"User-Agent": "DiscordBot (https://github.com/hongphucle1010/LuckyPear04_SuperApp, 0.1.0)",
	},
	body: JSON.stringify(COMMAND_DEFINITIONS),
});

if (!response.ok) {
	console.error(`Discord rejected the commands: HTTP ${response.status}`);
	console.error(await response.text());
	process.exit(1);
}

const registered = (await response.json()) as { name: string }[];
console.log(
	`Registered ${registered.length} commands ${guildId ? `on server ${guildId}` : "globally"}: ` +
		registered.map((command) => command.name).join(", "),
);
