import { GuildMember } from 'discord.js';

export const STAFF_ROLE_IDS = [
    '1480264449481904128',
    '1517783482288443494',
];

export async function isStaff(userId: string, member?: GuildMember): Promise<boolean> {
    const adminIds = (process.env.ADMIN_IDS || '')
        .split(',')
        .map(id => id.trim())
        .filter(id => id.length > 0);

    if (adminIds.includes(userId)) return true;

    if (member) {
        for (const roleId of STAFF_ROLE_IDS) {
            if (member.roles.cache.has(roleId)) return true;
        }
    }

    return false;
}
