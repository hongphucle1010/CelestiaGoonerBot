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
	/** Shared secret the Gateway process (bots/celestia-gateway) sends to POST /relay. */
	RELAY_TOKEN?: string;
	/** Optional server-specific persona notes, kept out of the repo. */
	CELESTIA_SERVER_CONTEXT?: string;
}
