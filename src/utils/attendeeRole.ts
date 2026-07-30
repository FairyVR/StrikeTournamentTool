import { Client } from 'discord.js';

/**
 * Best-effort attendee role management. Mirrors the notifyUser pattern —
 * missing config or a Discord API failure (e.g. bot role below the attendee
 * role in the hierarchy) is logged and swallowed, never surfaced to the player.
 */
async function setAttendeeRole(client: Client, discordId: string, action: 'add' | 'remove'): Promise<void> {
    const guildId = process.env.GUILD_ID;
    const roleId = process.env.TOURNAMENT_ATTENDEE_ROLE_ID;
    if (!guildId || !roleId) return;

    try {
        const guild = await client.guilds.fetch(guildId);
        const member = await guild.members.fetch(discordId);
        if (action === 'add') {
            await member.roles.add(roleId);
        } else {
            await member.roles.remove(roleId);
        }
    } catch (err) {
        console.error(`[AttendeeRole] Failed to ${action} attendee role for ${discordId}:`, err);
    }
}

export function addAttendeeRole(client: Client, discordId: string): Promise<void> {
    return setAttendeeRole(client, discordId, 'add');
}

export function removeAttendeeRole(client: Client, discordId: string): Promise<void> {
    return setAttendeeRole(client, discordId, 'remove');
}
