import type { Turn } from "./deepseek";

export const MAX_TURNS_PER_CALLER = 30;
export const HISTORY_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

/** Where conversation history and the daily usage counter live. */
export interface Store {
	recentTurns(scopeId: string, userId: string): Promise<Turn[]>;
	appendTurns(scopeId: string, userId: string, turns: readonly Turn[], now: number): Promise<void>;
	/** Counts one AI call for `day`; false when the daily limit is already reached. */
	takeDailyCall(day: string, limit: number): Promise<boolean>;
}

/**
 * D1 implementation. Each caller keeps at most MAX_TURNS_PER_CALLER turns, and nothing older
 * than HISTORY_RETENTION_MS: history is short-term context, not an archive.
 */
export class D1Store implements Store {
	constructor(private readonly db: D1Database) {}

	async recentTurns(scopeId: string, userId: string): Promise<Turn[]> {
		const { results } = await this.db
			.prepare(
				`SELECT role, content FROM (
					SELECT id, role, content FROM history WHERE scope_id = ? AND user_id = ? ORDER BY id DESC LIMIT ?
				) ORDER BY id ASC`,
			)
			.bind(scopeId, userId, MAX_TURNS_PER_CALLER)
			.all<Turn>();
		return results;
	}

	async appendTurns(scopeId: string, userId: string, turns: readonly Turn[], now: number): Promise<void> {
		const insert = this.db.prepare(
			"INSERT INTO history (scope_id, user_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)",
		);
		await this.db.batch([
			...turns.map((turn) => insert.bind(scopeId, userId, turn.role, turn.content, now)),
			this.db
				.prepare(
					`DELETE FROM history WHERE scope_id = ?1 AND user_id = ?2 AND id NOT IN (
						SELECT id FROM history WHERE scope_id = ?1 AND user_id = ?2 ORDER BY id DESC LIMIT ?3
					)`,
				)
				.bind(scopeId, userId, MAX_TURNS_PER_CALLER),
			this.db.prepare("DELETE FROM history WHERE created_at < ?").bind(now - HISTORY_RETENTION_MS),
		]);
	}

	async takeDailyCall(day: string, limit: number): Promise<boolean> {
		// One atomic statement: the update is skipped (and nothing returned) once the limit is hit.
		const row = await this.db
			.prepare(
				`INSERT INTO ai_usage (day, calls) VALUES (?1, 1)
				ON CONFLICT (day) DO UPDATE SET calls = calls + 1 WHERE calls < ?2
				RETURNING calls`,
			)
			.bind(day, limit)
			.first<{ calls: number }>();
		return row !== null && row.calls <= limit;
	}
}
