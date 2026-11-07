/**
 * Decides which model tier answers a message: "chat" (everyday banter, the cheap model with
 * thinking off) or "smart" (Strinova facts and questions that need thought, the stronger
 * model with thinking on). Clear cases are settled by rules; the rest by a tiny call to the
 * cheap model, with a keyword fallback when that call fails.
 */
import { ENDPOINT, type ReplyMode, type ReplyTarget, type Tier } from "./deepseek";

/** Messages this short without a question mark are banter ("lol", "gn Celestia"). */
const SHORT_MESSAGE = 25;
const CLASSIFY_TIMEOUT_MS = 3_000;
const MAX_CLASSIFY_CHARS = 600;

export const CLASSIFIER_PROMPT = [
	"You route messages sent to a playful Discord chatbot in a server about Strinova, an anime tactical shooter.",
	"Reply with exactly one word: SMART or CHAT.",
	"SMART: the message asks for information or real thinking: facts about Strinova (characters, skills, weapons, maps, modes, numbers, patches, strategy, tier lists),",
	"or any question that needs an explanation, reasoning, a comparison, a calculation, advice, a translation or code.",
	"CHAT: everything else: greetings, banter, jokes, teasing, reactions, flirting, roleplay, casual opinions, small talk.",
	"Messages may be in English or Vietnamese.",
].join("\n");

/** The tier when rules alone can tell, otherwise null (ask the classifier). */
export function ruleTier(mode: ReplyMode, message: string): Tier | null {
	if (mode === "wiki") return "smart";
	if (mode === "styleRewrite") return "chat";
	const text = message.trim();
	if (text.length < SHORT_MESSAGE && !text.includes("?")) return "chat";
	return null;
}

const QUESTION =
	/\?|\b(why|how|explain|compare|difference|versus|vs|which|should|calculate|recommend|what)\b|giải thích|tại sao|vì sao|thế nào|làm sao|so sánh|khác nhau|bao nhiêu|là gì|có nên|cách nào/i;

/** Used when the classifier cannot be reached: questions about the game or long questions. */
export function fallbackTier(message: string, gameExcerpts: boolean): Tier {
	return QUESTION.test(message) && (gameExcerpts || message.trim().length >= 60) ? "smart" : "chat";
}

export function parseLabel(text: string): Tier | null {
	const word = text.trim().toUpperCase();
	if (word.startsWith("SMART")) return "smart";
	if (word.startsWith("CHAT")) return "chat";
	return null;
}

export interface ClassifyInput {
	message: string;
	replyTo?: ReplyTarget;
}

/** Asks the cheap model for the tier; null when the call fails or the answer is unclear. */
export async function classifyTier(
	input: ClassifyInput,
	options: { apiKey: string; model: string; fetchFn?: typeof fetch },
): Promise<Tier | null> {
	const fetchFn = options.fetchFn ?? fetch;
	const content = [
		...(input.replyTo ? [`(It replies to: ${input.replyTo.content.slice(0, 200)})`] : []),
		`Message: ${input.message.slice(0, MAX_CLASSIFY_CHARS)}`,
	].join("\n");
	try {
		const response = await fetchFn(ENDPOINT, {
			method: "POST",
			headers: { Authorization: `Bearer ${options.apiKey}`, "Content-Type": "application/json" },
			body: JSON.stringify({
				model: options.model,
				messages: [
					{ role: "system", content: CLASSIFIER_PROMPT },
					{ role: "user", content },
				],
				thinking: { type: "disabled" },
				temperature: 0,
				max_tokens: 3,
				stream: false,
			}),
			signal: AbortSignal.timeout(CLASSIFY_TIMEOUT_MS),
		});
		if (!response.ok) return null;
		const data = (await response.json()) as { choices?: { message?: { content?: unknown } }[] };
		const label = data.choices?.[0]?.message?.content;
		return typeof label === "string" ? parseLabel(label) : null;
	} catch {
		return null;
	}
}
