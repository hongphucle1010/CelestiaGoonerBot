/** Bindings, variables and secrets the Worker reads; see `wrangler.jsonc` and `.dev.vars.example`. */
export interface CelestiaEnv {
	/** D1 database: conversation history and the daily usage counter. */
	DB: D1Database;
	DISCORD_APPLICATION_ID: string;
	/** Hex Ed25519 public key used to verify that requests come from Discord. */
	DISCORD_PUBLIC_KEY: string;
	/** Used only to post messages as the bot (/celestiacall, Ask Celestia). */
	DISCORD_BOT_TOKEN: string;
	DEEPSEEK_API_KEY: string;
	DEEPSEEK_MODEL: string;
	/** Maximum DeepSeek calls per UTC day, as a decimal string. */
	DAILY_AI_LIMIT: string;
	/** Model for game facts and questions that need thought; empty turns the smart tier off. */
	SMART_MODEL?: string;
	/** Thinking effort for the smart model: "low", "high", "max", or anything else for off. */
	SMART_REASONING?: string;
	/** Maximum smart replies per UTC day (part of DAILY_AI_LIMIT); after that, chat answers. */
	SMART_DAILY_LIMIT?: string;
	/** Cloudflare Browser Run, for Facebook post previews (src/browser.ts). */
	BROWSER: Fetcher;
	/** Facebook post previews per UTC day (each one opens a browser for about 5 s). */
	PREVIEW_DAILY_LIMIT?: string;
	/** Uninvited looks at the chat per UTC day (each one DeepSeek call); 0 turns chiming in off. */
	SPONTANEOUS_DAILY_LIMIT?: string;
	/** Uninvited replies actually posted per UTC day. */
	SPONTANEOUS_REPLY_LIMIT?: string;
	/** Shared secret the Gateway process (bots/celestia-gateway) sends to POST /relay. */
	RELAY_TOKEN?: string;
}
