import { LORE, MAX_LORE_NOTE_LENGTH } from "./commands";
import { CallbackType, canManageServer, displayName, EPHEMERAL, NO_MENTIONS, type Interaction, type InteractionOption } from "./discord";
import type { LoreStore } from "./lore";

/**
 * /lore: members tell Celestia about themselves; Manage Server can also write about others
 * and add server-wide notes. All answers are ephemeral (only the caller sees them).
 */

const TEXT = {
	guildOnly: "Lore only works inside a server.",
	noPermission: "Only members with **Manage Server** can do that. You can still use `/lore me`.",
	empty: "The note is empty.",
	saved: (name: string) => `Saved. Celestia now knows this about **${name}**.`,
	forgotten: (name: string) => `Deleted the note about **${name}**.`,
	nothingToForget: (name: string) => `There was no note about **${name}**.`,
	serverFull: "This server already has the maximum number of server notes. Remove one first.",
	serverAdded: (id: number) => `Added server note #${id}.`,
	serverRemoved: (id: number) => `Removed server note #${id}.`,
	serverMissing: (id: number) => `There is no server note #${id}.`,
	failed: "Ara... I couldn't reach my notes. Try again in a sec.",
};

function reply(content: string): Response {
	return Response.json({
		type: CallbackType.MESSAGE,
		data: { content, flags: EPHEMERAL, allowed_mentions: NO_MENTIONS },
	});
}

function option(options: InteractionOption[] | undefined, name: string): unknown {
	return options?.find((o) => o.name === name)?.value;
}

function clean(note: unknown): string {
	if (typeof note !== "string") return "";
	return Array.from(note.replace(/\s+/g, " ").trim()).slice(0, MAX_LORE_NOTE_LENGTH).join("");
}

/** Who the `user` option names, with their server nickname when Discord resolved it. */
function target(interaction: Interaction, userId: string): { id: string; name: string } {
	const user = interaction.data?.resolved?.users?.[userId];
	const nick = interaction.data?.resolved?.members?.[userId]?.nick;
	return { id: userId, name: user ? displayName(user, nick) : `<@${userId}>` };
}

export async function handleLore(interaction: Interaction, lore: LoreStore, now: number): Promise<Response> {
	const guildId = interaction.guild_id;
	const member = interaction.member;
	if (!guildId || !member) return reply(TEXT.guildOnly);

	const sub = interaction.data?.options?.[0];
	const options = sub?.options;
	const self = { id: member.user.id, name: displayName(member.user, member.nick) };
	const manager = canManageServer(member.permissions);
	const userOption = option(options, "user");
	const other = typeof userOption === "string" ? target(interaction, userOption) : null;

	try {
		switch (sub?.name) {
			case LORE.me: {
				const note = clean(option(options, "note"));
				if (!note) return reply(TEXT.empty);
				await lore.setMemberNote(guildId, self.id, self.name, note, self.id, now);
				return reply(TEXT.saved(self.name));
			}

			case LORE.set: {
				if (!other) return reply(TEXT.empty);
				if (other.id !== self.id && !manager) return reply(TEXT.noPermission);
				const note = clean(option(options, "note"));
				if (!note) return reply(TEXT.empty);
				await lore.setMemberNote(guildId, other.id, other.name, note, self.id, now);
				return reply(TEXT.saved(other.name));
			}

			case LORE.show: {
				if (other) {
					const [note] = await lore.memberNotes(guildId, [other.id]);
					return reply(note ? `**${other.name}**: ${note.note}` : `No note about **${other.name}** yet.`);
				}
				const [[mine], serverNotes] = await Promise.all([
					lore.memberNotes(guildId, [self.id]),
					lore.serverNotes(guildId),
				]);
				const lines = [
					"**Server notes**",
					...(serverNotes.length ? serverNotes.map((n) => `#${n.id}: ${n.note}`) : ["(none yet)"]),
					"",
					"**About you**",
					mine ? mine.note : "(nothing yet: use `/lore me`)",
				];
				return reply(lines.join("\n"));
			}

			case LORE.forget: {
				const who = other ?? self;
				if (who.id !== self.id && !manager) return reply(TEXT.noPermission);
				const deleted = await lore.deleteMemberNote(guildId, who.id);
				return reply(deleted ? TEXT.forgotten(who.name) : TEXT.nothingToForget(who.name));
			}

			case LORE.serverAdd: {
				if (!manager) return reply(TEXT.noPermission);
				const note = clean(option(options, "note"));
				if (!note) return reply(TEXT.empty);
				const id = await lore.addServerNote(guildId, note, self.id, now);
				return reply(id === null ? TEXT.serverFull : TEXT.serverAdded(id));
			}

			case LORE.serverRemove: {
				if (!manager) return reply(TEXT.noPermission);
				const id = Number(option(options, "number"));
				if (!Number.isInteger(id) || id < 1) return reply(TEXT.serverMissing(id));
				const removed = await lore.deleteServerNote(guildId, id);
				return reply(removed ? TEXT.serverRemoved(id) : TEXT.serverMissing(id));
			}

			default:
				return reply("Nani? Unknown /lore option.");
		}
	} catch (error) {
		console.error("/lore failed:", (error as Error).message);
		return reply(TEXT.failed);
	}
}
