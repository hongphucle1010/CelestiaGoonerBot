export interface Config {
	botToken: string;
	relayUrl: string;
	relayToken: string;
}

/** Reads settings from the environment (`.env` locally, container secrets on Azure). */
export function loadConfig(env: Record<string, string | undefined>): Config {
	const problems: string[] = [];
	const botToken = env.DISCORD_BOT_TOKEN?.trim() ?? "";
	const relayUrl = env.CELESTIA_RELAY_URL?.trim() ?? "";
	const relayToken = env.CELESTIA_RELAY_TOKEN?.trim() ?? "";

	if (!botToken) problems.push("DISCORD_BOT_TOKEN is empty");
	if (!/^https:\/\/\S+\/relay$/.test(relayUrl)) problems.push("CELESTIA_RELAY_URL must be the Worker's https://…/relay URL");
	if (relayToken.length < 32) problems.push("CELESTIA_RELAY_TOKEN must be set (at least 32 characters)");

	if (problems.length) throw new Error(`Invalid configuration:\n- ${problems.join("\n- ")}`);
	return { botToken, relayUrl, relayToken };
}
