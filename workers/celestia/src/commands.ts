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
} as const;

export const MAX_PROMPT_LENGTH = 1500;

const STRING = 3;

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
	// Right-click a message > Apps > Ask Celestia: she replies to that message.
	{ type: 3, name: COMMAND.askAboutMessage },
];
