import {
    SlashCommandBuilder,
    ChatInputCommandInteraction,
    EmbedBuilder,
} from 'discord.js';
import { isStaff } from '../services/StaffService';
import { TournamentClient } from '../index';
import { removeAttendeeRole } from '../utils/attendeeRole';

export const data = new SlashCommandBuilder()
    .setName('remove-team')
    .setDescription('[Staff] Manually remove a team from a tournament')
    .addIntegerOption(opt =>
        opt.setName('tournament_id')
            .setDescription('The ID of the tournament')
            .setRequired(true)
    )
    .addStringOption(opt =>
        opt.setName('team')
            .setDescription('The team name or ID to remove')
            .setRequired(true)
    );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const client = interaction.client as TournamentClient;
    const member = interaction.guild?.members.cache.get(interaction.user.id);

    const authorized = await isStaff(interaction.user.id, member);
    if (!authorized) {
        await interaction.reply({ content: '❌ You do not have permission to use this command.', ephemeral: true });
        return;
    }

    await interaction.deferReply({ ephemeral: true });

    const tournamentId = interaction.options.getInteger('tournament_id', true);
    const teamInput = interaction.options.getString('team', true);

    const tournament = client.database.getTournament(tournamentId);
    if (!tournament) {
        await interaction.editReply('❌ Tournament not found.');
        return;
    }

    const teams = client.database.getTeamsByTournament(tournamentId);
    let targetTeam = null;

    const teamIdNum = parseInt(teamInput, 10);
    if (!isNaN(teamIdNum)) {
        targetTeam = teams.find(t => t.id === teamIdNum);
    }

    if (!targetTeam) {
        const lowerInput = teamInput.toLowerCase();
        targetTeam = teams.find(t => t.team_name.toLowerCase().includes(lowerInput));
    }

    if (!targetTeam) {
        await interaction.editReply(`❌ Could not find a team matching "${teamInput}" in tournament **${tournament.name}**.`);
        return;
    }

    try {
        // Remove the team from the database
        client.database.deleteTeam(targetTeam.id);

        // Remove attendee roles
        await removeAttendeeRole(client, targetTeam.player1_discord_id);
        if (targetTeam.player2_discord_id) {
            await removeAttendeeRole(client, targetTeam.player2_discord_id);
        }

        // Notify players via DM
        const message = `⚠️ You and your team **${targetTeam.team_name}** have been removed from the tournament **${tournament.name}** by staff.`;
        
        const notifyUser = async (discordId: string) => {
            try {
                const user = await client.users.fetch(discordId);
                await user.send(message);
            } catch {
                // Ignore if DMs are closed
            }
        };

        await notifyUser(targetTeam.player1_discord_id);
        if (targetTeam.player2_discord_id) {
            await notifyUser(targetTeam.player2_discord_id);
        }

        // Update embeds if needed
        if (tournament.status === 'registration') {
            await client.engine.updateRegistrationEmbed(tournament.id);
        } else if (tournament.status === 'check-in') {
            await client.engine.updateCheckInEmbed(tournament.id);
        }

        const embed = new EmbedBuilder()
            .setTitle('✅ Team Removed')
            .setColor('#E74C3C')
            .addFields(
                { name: 'Tournament', value: tournament.name, inline: true },
                { name: 'Team', value: targetTeam.team_name, inline: true },
                { name: 'Removed By', value: `<@${interaction.user.id}>`, inline: true },
            )
            .setTimestamp();

        await interaction.editReply({ embeds: [embed] });
    } catch (err: any) {
        await interaction.editReply(`❌ Failed to remove team: ${err.message}`);
    }
}
