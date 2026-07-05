import { GuildMember } from 'discord.js';

const STAFF_ROLE_IDS = [
    '1480264449481904128',
    '1517783482288443494',
];

function isAdmin(userId: string): boolean {
    const adminIds = (process.env.ADMIN_IDS || '')
        .split(',')
        .map(id => id.trim())
        .filter(id => id.length > 0);
    return adminIds.includes(userId);
}

function hasStaffRole(member: GuildMember): boolean {
    for (const roleId of STAFF_ROLE_IDS) {
        if (member.roles.cache.has(roleId)) return true;
    }
    return false;
}

export async function isStaff(userId: string, member?: GuildMember): Promise<boolean> {
    if (isAdmin(userId)) return true;
    if (member) return hasStaffRole(member);
    return false;
}

export async function isTournamentOrganizer(userId: string, member?: GuildMember): Promise<boolean> {
    if (isAdmin(userId)) return true;

    if (member) {
        if (hasStaffRole(member)) return true;
        const orgRoleId = process.env.TOURNAMENT_ORGANIZER_ROLE_ID;
        if (orgRoleId && member.roles.cache.has(orgRoleId)) return true;
    }

    return false;
}
