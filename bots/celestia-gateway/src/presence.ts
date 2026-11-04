/**
 * Who is around right now, turned into the plain data the Worker's /relay accepts.
 * Pure functions over simple shapes, so main.ts maps discord.js objects into these and the
 * logic stays testable.
 */

export const MAX_ONLINE = 20;
export const MAX_ROLES = 5;
export const MAX_MENTIONED = 5;

export type Status = "online" | "idle" | "dnd" | "offline" | "invisible";

export interface MemberInfo {
	id: string;
	name: string;
	bot: boolean;
	/** Role names, highest first, without @everyone. */
	roles: string[];
	status?: Status;
	/** What they are playing, streaming or competing in. */
	activity?: string;
}

export interface PersonPayload {
	id: string;
	name: string;
	relation: "caller" | "mentioned" | "replied-to";
	roles?: string[];
	status?: "online" | "idle" | "dnd";
	activity?: string;
}

export interface OnlinePayload {
	name: string;
	status: "online" | "idle" | "dnd";
	activity?: string;
}

function visibleStatus(status?: Status): "online" | "idle" | "dnd" | undefined {
	return status === "online" || status === "idle" || status === "dnd" ? status : undefined;
}

function toPerson(member: MemberInfo, relation: PersonPayload["relation"]): PersonPayload {
	return {
		id: member.id,
		name: member.name,
		relation,
		roles: member.roles.length ? member.roles.slice(0, MAX_ROLES) : undefined,
		status: visibleStatus(member.status),
		activity: member.activity,
	};
}

/** The caller, people mentioned, and the replied-to author; never bots, never twice. */
export function peopleInvolved(
	caller: MemberInfo,
	mentioned: readonly MemberInfo[],
	repliedTo: MemberInfo | null,
): PersonPayload[] {
	const people = [toPerson(caller, "caller")];
	const seen = new Set([caller.id]);
	const add = (member: MemberInfo, relation: PersonPayload["relation"]) => {
		if (member.bot || seen.has(member.id)) return;
		seen.add(member.id);
		people.push(toPerson(member, relation));
	};
	if (repliedTo) add(repliedTo, "replied-to");
	for (const member of mentioned.slice(0, MAX_MENTIONED)) add(member, "mentioned");
	return people;
}

/** Humans who are online, idle or busy; people with an activity first, at most MAX_ONLINE. */
export function onlineNow(members: readonly MemberInfo[]): OnlinePayload[] {
	return members
		.filter((m) => !m.bot && visibleStatus(m.status))
		.sort((a, b) => Number(Boolean(b.activity)) - Number(Boolean(a.activity)) || a.name.localeCompare(b.name))
		.slice(0, MAX_ONLINE)
		.map((m) => ({ name: m.name, status: visibleStatus(m.status)!, activity: m.activity }));
}
