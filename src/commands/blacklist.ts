import {
    SlashCommandBuilder,
    ChatInputCommandInteraction,
    EmbedBuilder,
} from 'discord.js';
import { isStaff } from '../services/StaffService';
import { TournamentClient } from '../index';
import { removeAttendeeRole } from '../utils/attendeeRole';

export const data = new SlashCommandBuilder()
    .setName('blacklist')
    .setDescription('[Staff] Ban players from joining any tournament')
    .addSubcommand(sub =>
        sub.setName('add')
            .setDescription('[Staff] Block a player from all tournaments')
            .addUserOption(opt => opt.setName('user').setDescription('Player to blacklist').setRequired(true))
            .addStringOption(opt => opt.setName('reason').setDescription('Why (shown to the player)').setRequired(false))
    )
    .addSubcommand(sub =>
        sub.setName('remove')
            .setDescription('[Staff] Let a player sign up again')
            .addUserOption(opt => opt.setName('user').setDescription('Player to unblacklist').setRequired(true))
    )
    .addSubcommand(sub =>
        sub.setName('list')
            .setDescription('[Staff] Show every blacklisted player')
    );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const client = interaction.client as TournamentClient;
    const member = interaction.guild?.members.cache.get(interaction.user.id);

    if (!(await isStaff(interaction.user.id, member))) {
        await interaction.reply({ content: '❌ You do not have permission to use this command.', ephemeral: true });
        return;
    }

    await interaction.deferReply({ ephemeral: true });

    switch (interaction.options.getSubcommand()) {
        case 'add': return handleAdd(interaction, client);
        case 'remove': return handleRemove(interaction, client);
        case 'list': return handleList(interaction, client);
    }
}

async function handleAdd(interaction: ChatInputCommandInteraction, client: TournamentClient): Promise<void> {
    const user = interaction.options.getUser('user', true);
    const reason = interaction.options.getString('reason');

    if (user.bot) {
        await interaction.editReply('❌ Bots can\'t sign up anyway.');
        return;
    }

    client.database.addToBlacklist(user.id, reason, interaction.user.id);

    // A blacklist that leaves the player in the current bracket is useless on
    // event day — pull them out of whatever team they're on.
    let removalNote = '';
    const tournament = client.database.getActiveTournament();
    const team = tournament ? client.database.getTeamByPlayer(tournament.id, user.id) : undefined;
    if (tournament && team) {
        const result = client.database.leaveTeam(team.id, user.id);
        await removeAttendeeRole(client, user.id);
        removalNote =
            `\n\n🚪 Removed from team **${team.team_name}** in **${tournament.name}**` +
            (result.remainingPartnerId ? ` — <@${result.remainingPartnerId}> is now without a partner.` : '.');

        if (result.remainingPartnerId) {
            await notifyUser(
                client,
                result.remainingPartnerId,
                `⚠️ Your teammate was removed from **${tournament.name}** by staff, so **${team.team_name}** ` +
                `is looking for a partner again.`,
            );
        }
        await client.engine.updateRegistrationEmbed(tournament.id);
    }

    await notifyUser(
        client,
        user.id,
        `🚫 You have been blacklisted from Strike tournaments${reason ? `:\n> ${reason}` : '.'}\n` +
        `You won't be able to sign up until staff lift it.`,
    );

    await interaction.editReply({
        embeds: [
            new EmbedBuilder()
                .setTitle('🚫 Player Blacklisted')
                .setColor('#E74C3C')
                .setDescription(`<@${user.id}> can no longer join any tournament.${removalNote}`)
                .addFields(
                    { name: 'Reason', value: reason ?? '_none given_', inline: true },
                    { name: 'By', value: `<@${interaction.user.id}>`, inline: true },
                )
                .setTimestamp(),
        ],
    });
}

async function handleRemove(interaction: ChatInputCommandInteraction, client: TournamentClient): Promise<void> {
    const user = interaction.options.getUser('user', true);

    if (!client.database.removeFromBlacklist(user.id)) {
        await interaction.editReply(`❌ <@${user.id}> isn't blacklisted.`);
        return;
    }

    await notifyUser(client, user.id, '✅ Your Strike tournament blacklist has been lifted — you can sign up again.');

    await interaction.editReply({
        embeds: [
            new EmbedBuilder()
                .setTitle('✅ Blacklist Lifted')
                .setColor('#00FF7F')
                .setDescription(`<@${user.id}> can sign up for tournaments again.`)
                .addFields({ name: 'By', value: `<@${interaction.user.id}>`, inline: true })
                .setTimestamp(),
        ],
    });
}

async function handleList(interaction: ChatInputCommandInteraction, client: TournamentClient): Promise<void> {
    const entries = client.database.getBlacklist();

    if (entries.length === 0) {
        await interaction.editReply('✅ Nobody is blacklisted.');
        return;
    }

    const lines = entries.slice(0, 25).map(e => {
        const meta = client.database.getPlayer(e.discord_id)?.meta_username;
        return `• <@${e.discord_id}>${meta ? ` (${meta})` : ''} — ${e.reason ?? '_no reason_'} · by <@${e.added_by}>`;
    });

    await interaction.editReply({
        embeds: [
            new EmbedBuilder()
                .setTitle('🚫 Blacklisted Players')
                .setColor('#E74C3C')
                .setDescription(lines.join('\n'))
                .setFooter({ text: `${entries.length} total${entries.length > 25 ? ' (showing 25)' : ''}` })
                .setTimestamp(),
        ],
    });
}

async function notifyUser(client: TournamentClient, discordId: string, message: string): Promise<void> {
    try {
        const user = await client.users.fetch(discordId);
        await user.send(message);
    } catch {
        // DMs closed — nothing else we can do here
    }
}
