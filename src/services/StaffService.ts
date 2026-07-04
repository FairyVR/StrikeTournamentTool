import { GuildMember } from 'discord.js';

export const TOURNAMENT_STAFF_ROLE_ID = process.env.TOURNAMENT_STAFF_ROLE_ID || '';
export const TOURNAMENT_ADMIN_ROLE_ID = process.env.TOURNAMENT_ADMIN_ROLE_ID || '';

export async function isStaff(userId: string, member?: GuildMember): Promise<boolean> {
    const adminIds = (process.env.ADMIN_IDS || '')
        .split(',')
        .map(id => id.trim())
        .filter(id => id.length > 0);

    if (adminIds.includes(userId)) return true;

    if (member && TOURNAMENT_STAFF_ROLE_ID) {
        if (member.roles.cache.has(TOURNAMENT_STAFF_ROLE_ID)) return true;
    }

    return isAdmin(userId, member);
}

export async function isAdmin(userId: string, member?: GuildMember): Promise<boolean> {
    const adminIds = (process.env.ADMIN_IDS || '')
        .split(',')
        .map(id => id.trim())
        .filter(id => id.length > 0);

    if (adminIds.includes(userId)) return true;

    if (member && TOURNAMENT_ADMIN_ROLE_ID) {
        if (member.roles.cache.has(TOURNAMENT_ADMIN_ROLE_ID)) return true;
    }

    return false;
}
