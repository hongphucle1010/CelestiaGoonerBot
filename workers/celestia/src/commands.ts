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
