/** The small part of the Discord API this Worker uses (API v10). */

const DISCORD_API = "https://discord.com/api/v10";
const USER_AGENT = "DiscordBot (https://github.com/hongphucle1010/LuckyPear04_SuperApp, 0.1.0)";

export const MAX_CONTENT_LENGTH = 2000;
export const EPHEMERAL = 1 << 6;

export const InteractionType = { PING: 1, APPLICATION_COMMAND: 2 } as const;
export const CallbackType = { PONG: 1, MESSAGE: 4, DEFERRED_MESSAGE: 5 } as const;
export const CommandType = { CHAT_INPUT: 1, MESSAGE: 3 } as const;

/** Never let generated text ping anyone, including the author of a replied-to message. */
export const NO_MENTIONS = { parse: [] as string[], replied_user: false };

export interface DiscordUser {
	id: string;
	username: string;
	global_name?: string | null;
}

export interface ResolvedMessage {
	id: string;
	channel_id: string;
	content: string;
	author: DiscordUser;
}

export interface Interaction {
	id: string;
	type: number;
	token: string;
	application_id: string;
	guild_id?: string;
	channel_id?: string;
	member?: { nick?: string | null; user: DiscordUser };
	user?: DiscordUser;
	data?: {
		name: string;
		type: number;
		target_id?: string;
		options?: { name: string; type: number; value: unknown }[];
		resolved?: { messages?: Record<string, ResolvedMessage> };
	};
}

export function displayName(user: DiscordUser, nick?: string | null): string {
	return nick || user.global_name || user.username;
}

export function truncate(text: string, limit = MAX_CONTENT_LENGTH): string {
	const chars = Array.from(text);
	return chars.length <= limit ? text : chars.slice(0, limit - 1).join("") + "…";
}

/** Thin REST client; `fetchFn` is injectable for tests. Throws on any non-2xx response. */
export class DiscordRest {
	constructor(
		private readonly applicationId: string,
		private readonly botToken: string,
		private readonly fetchFn: typeof fetch,
	) {}

	/** Replaces the deferred "thinking…" response. Webhook endpoints are authorised by the token in the URL. */
	editOriginal(interactionToken: string, content: string): Promise<void> {
		return this.call("PATCH", this.originalPath(interactionToken), {
			content: truncate(content),
			allowed_mentions: NO_MENTIONS,
		});
	}

	deleteOriginal(interactionToken: string): Promise<void> {
		return this.call("DELETE", this.originalPath(interactionToken));
	}

	/** Posts as the bot, optionally as a reply. Needs the bot's Send Messages permission. */
	createMessage(channelId: string, content: string, replyToMessageId?: string): Promise<void> {
		return this.call(
			"POST",
			`/channels/${encodeURIComponent(channelId)}/messages`,
			{
				content: truncate(content),
				allowed_mentions: NO_MENTIONS,
				...(replyToMessageId
					? { message_reference: { message_id: replyToMessageId, fail_if_not_exists: false } }
					: {}),
			},
			true,
		);
	}

	private originalPath(interactionToken: string): string {
		return `/webhooks/${encodeURIComponent(this.applicationId)}/${encodeURIComponent(interactionToken)}/messages/@original`;
	}

	private async call(method: string, path: string, body?: unknown, asBot = false): Promise<void> {
		const headers: Record<string, string> = { "User-Agent": USER_AGENT };
		if (body !== undefined) headers["Content-Type"] = "application/json";
		if (asBot) headers.Authorization = `Bot ${this.botToken}`;
		// Call through a local: `this.fetchFn(...)` would pass this object as `this`, and the
		// Workers runtime rejects that with "Illegal invocation".
		const fetchFn = this.fetchFn;
		const response = await fetchFn(`${DISCORD_API}${path}`, {
			method,
			headers,
			body: body === undefined ? undefined : JSON.stringify(body),
		});
		if (!response.ok) throw new Error(`Discord ${method} ${path.split("/")[1]} failed: HTTP ${response.status}`);
	}
}
