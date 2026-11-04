/** Lore storage: per-member notes and server-wide notes, kept in D1 (migration 0002). */

export const MAX_NOTE_LENGTH = 300;
export const MAX_SERVER_NOTES = 20;
/** At most this many people's notes go into one prompt. */
export const MAX_PEOPLE = 10;

export interface MemberNote {
	userId: string;
	displayName: string;
	note: string;
	/** True when the person wrote it about themselves (/lore me), not someone else (/lore set). */
	selfWritten: boolean;
}

export interface ServerNote {
	id: number;
	note: string;
}

export interface LoreStore {
	memberNotes(guildId: string, userIds: readonly string[]): Promise<MemberNote[]>;
	setMemberNote(guildId: string, userId: string, displayName: string, note: string, by: string, now: number): Promise<void>;
	/** True when there was a note to delete. */
	deleteMemberNote(guildId: string, userId: string): Promise<boolean>;
	serverNotes(guildId: string): Promise<ServerNote[]>;
	/** The new note's id, or null when the server already has MAX_SERVER_NOTES. */
	addServerNote(guildId: string, note: string, by: string, now: number): Promise<number | null>;
	deleteServerNote(guildId: string, id: number): Promise<boolean>;
}

export class D1LoreStore implements LoreStore {
	private readonly db: D1Database;

	constructor(db: D1Database) {
		this.db = db;
	}

	async memberNotes(guildId: string, userIds: readonly string[]): Promise<MemberNote[]> {
		const ids = [...new Set(userIds)].slice(0, MAX_PEOPLE);
		if (ids.length === 0) return [];
		const { results } = await this.db
			.prepare(
				`SELECT user_id AS userId, display_name AS displayName, note, updated_by = user_id AS selfWritten
				FROM lore_member
				WHERE guild_id = ? AND user_id IN (${ids.map(() => "?").join(", ")})`,
			)
			.bind(guildId, ...ids)
			.all<Omit<MemberNote, "selfWritten"> & { selfWritten: number }>();
		// SQLite returns the comparison as 0/1.
		return results.map((row) => ({ ...row, selfWritten: row.selfWritten === 1 }));
	}

	async setMemberNote(guildId: string, userId: string, displayName: string, note: string, by: string, now: number) {
		await this.db
			.prepare(
				`INSERT INTO lore_member (guild_id, user_id, display_name, note, updated_by, updated_at)
				VALUES (?1, ?2, ?3, ?4, ?5, ?6)
				ON CONFLICT (guild_id, user_id) DO UPDATE SET
					display_name = ?3, note = ?4, updated_by = ?5, updated_at = ?6`,
			)
			.bind(guildId, userId, displayName, note, by, now)
			.run();
	}

	async deleteMemberNote(guildId: string, userId: string): Promise<boolean> {
		const result = await this.db
			.prepare("DELETE FROM lore_member WHERE guild_id = ? AND user_id = ?")
			.bind(guildId, userId)
			.run();
		return result.meta.changes > 0;
	}

	async serverNotes(guildId: string): Promise<ServerNote[]> {
		const { results } = await this.db
			.prepare("SELECT id, note FROM lore_server WHERE guild_id = ? ORDER BY id LIMIT ?")
			.bind(guildId, MAX_SERVER_NOTES)
			.all<ServerNote>();
		return results;
	}

	async addServerNote(guildId: string, note: string, by: string, now: number): Promise<number | null> {
		// Insert only while under the cap, in one statement.
		const row = await this.db
			.prepare(
				`INSERT INTO lore_server (guild_id, note, created_by, created_at)
				SELECT ?1, ?2, ?3, ?4 WHERE (SELECT COUNT(*) FROM lore_server WHERE guild_id = ?1) < ?5
				RETURNING id`,
			)
			.bind(guildId, note, by, now, MAX_SERVER_NOTES)
			.first<{ id: number }>();
		return row?.id ?? null;
	}

	async deleteServerNote(guildId: string, id: number): Promise<boolean> {
		const result = await this.db
			.prepare("DELETE FROM lore_server WHERE guild_id = ? AND id = ?")
			.bind(guildId, id)
			.run();
		return result.meta.changes > 0;
	}
}
