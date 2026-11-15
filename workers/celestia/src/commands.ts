/**
 * Command definitions sent to Discord by `scripts/register-commands.ts`, and the names the
 * Worker dispatches on. Plain data with no imports, so Node can load it directly.
 */

export const COMMAND = {
	ping: "ping",
	help: "help",
	ask: "celestia",
	call: "celestiacall",
	askAboutMessage: "Ask Celestia",
	translateMessage: "Translate to English",
	lore: "lore",
	wiki: "wiki",
	card: "card",
	player: "player",
} as const;

/** Subcommands of /player. */
export const PLAYER = {
	set: "set",
	show: "show",
	leaderboard: "leaderboard",
	clear: "clear",
} as const;

/** Subcommands of /lore. */
export const LORE = {
	me: "me",
	set: "set",
	show: "show",
	forget: "forget",
	serverAdd: "server-add",
	serverRemove: "server-remove",
} as const;

export const MAX_LORE_NOTE_LENGTH = 300;

export const MAX_PROMPT_LENGTH = 1500;

const SUB_COMMAND = 1;
const STRING = 3;
const INTEGER = 4;
const USER = 6;

const noteOption = (description: string) => ({
	type: STRING,
	name: "note",
	description,
	required: true,
	max_length: MAX_LORE_NOTE_LENGTH,
});

export const COMMAND_DEFINITIONS = [
	{ type: 1, name: COMMAND.ping, description: "Check whether Celestia is responding." },
	{ type: 1, name: COMMAND.help, description: "List Celestia's commands." },
	{
		type: 1,
		name: COMMAND.ask,
		description: "Ask Celestia something; she answers in this channel.",
		options: [
			{
				type: STRING,
				name: "message",
				description: "What you want to say to Celestia",
				required: true,
				max_length: MAX_PROMPT_LENGTH,
			},
		],
	},
	{
		type: 1,
		name: COMMAND.call,
		description: "Celestia says your line in her own style, as her own message.",
		options: [
			{
				type: STRING,
				name: "message",
				description: "What Celestia should say",
				required: true,
				max_length: MAX_PROMPT_LENGTH,
			},
			{
				type: STRING,
				name: "reply_to",
				description: "Message link or ID in this channel to reply to",
				required: false,
			},
		],
	},
	{
		type: 1,
		name: COMMAND.wiki,
		description: "Ask Celestia about Strinova: characters, skills, weapons, maps. Answers from the wiki.",
		options: [
			{
				type: STRING,
				name: "question",
				description: "For example: what does Celestia's ultimate do?",
				required: true,
				max_length: MAX_PROMPT_LENGTH,
			},
		],
	},
	{
		type: 1,
		name: COMMAND.card,
		description: "Show a Strinova character's card: role, weapon and skills, from the wiki.",
		options: [
			{
				type: STRING,
				name: "character",
				description: "Start typing a name",
				required: true,
				autocomplete: true,
				max_length: 50,
			},
		],
	},
	{
		type: 1,
		name: COMMAND.player,
		description: "Your Strinova player card: IGN, rank, SP and mains, for everyone here to see.",
		options: [
			{
				type: SUB_COMMAND,
				name: PLAYER.set,
				description: "Create or update your card. Only the fields you fill change; type - to clear one.",
				options: [
					{ type: STRING, name: "ign", description: "Your in-game name", required: false, max_length: 32 },
					{ type: STRING, name: "rank", description: "Your current rank, e.g. Quark II", required: false, autocomplete: true, max_length: 30 },
					{ type: INTEGER, name: "sp", description: "Strinovium Points in that rank", required: false, min_value: 0, max_value: 99999 },
					{ type: STRING, name: "main", description: "Your main character", required: false, autocomplete: true, max_length: 40 },
					{ type: STRING, name: "main2", description: "Second main", required: false, autocomplete: true, max_length: 40 },
					{ type: STRING, name: "main3", description: "Third main", required: false, autocomplete: true, max_length: 40 },
					{ type: STRING, name: "art", description: "Character pictured on your card (default: your first main)", required: false, autocomplete: true, max_length: 40 },
					{ type: STRING, name: "uid", description: "Your in-game UID, so friends can add you", required: false, max_length: 24 },
					{ type: STRING, name: "region", description: "Your server or region", required: false, max_length: 20 },
					{ type: STRING, name: "note", description: "A short line about you as a player", required: false, max_length: 150 },
				],
			},
			{
				type: SUB_COMMAND,
				name: PLAYER.show,
				description: "Post someone's player card here (yours by default).",
				options: [{ type: USER, name: "user", description: "Leave empty for yourself", required: false }],
			},
			{ type: SUB_COMMAND, name: PLAYER.leaderboard, description: "The server's top players by rank." },
			{ type: SUB_COMMAND, name: PLAYER.clear, description: "Delete your player card." },
		],
	},
	// Right-click a message > Apps > Ask Celestia: she replies to that message.
	{ type: 3, name: COMMAND.askAboutMessage },
	// Right-click a message > Apps > Translate to English: she replies with the translation.
	{ type: 3, name: COMMAND.translateMessage },
	{
		type: 1,
		name: COMMAND.lore,
		description: "What Celestia knows about people here. Notes are shown only to you.",
		options: [
			{
				type: SUB_COMMAND,
				name: LORE.me,
				description: "Tell Celestia about yourself (replaces your note).",
				options: [noteOption("About you, max 300 characters")],
			},
			{
				type: SUB_COMMAND,
				name: LORE.set,
				description: "Set someone's note (Manage Server only).",
				options: [
					{ type: USER, name: "user", description: "Who the note is about", required: true },
					noteOption("About them, max 300 characters"),
				],
			},
			{
				type: SUB_COMMAND,
				name: LORE.show,
				description: "Show what Celestia knows about someone, or about the server.",
				options: [{ type: USER, name: "user", description: "Leave empty for the server and yourself", required: false }],
			},
			{
				type: SUB_COMMAND,
				name: LORE.forget,
				description: "Delete your note, or someone's (Manage Server only).",
				options: [{ type: USER, name: "user", description: "Leave empty for yourself", required: false }],
			},
			{
				type: SUB_COMMAND,
				name: LORE.serverAdd,
				description: "Add a server-wide note (Manage Server only).",
				options: [noteOption("Something about the server, max 300 characters")],
			},
			{
				type: SUB_COMMAND,
				name: LORE.serverRemove,
				description: "Remove a server-wide note by its number (Manage Server only).",
				options: [{ type: INTEGER, name: "number", description: "From /lore show", required: true, min_value: 1 }],
			},
		],
	},
];
