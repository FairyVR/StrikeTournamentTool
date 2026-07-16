import {
    SlashCommandBuilder,
    ChatInputCommandInteraction,
    EmbedBuilder,
} from 'discord.js';
import { TournamentClient } from '../index';
import { buildBracketSummaryEmbed } from '../utils/embeds';

export const data = new SlashCommandBuilder()
    .setName('bracket')
    .setDescription('View the current tournament bracket')
    .addIntegerOption(option =>
        option
            .setName('tournament')
            .setDescription('Tournament ID (optional — defaults to active tournament)')
            .setRequired(false)
    );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const client = interaction.client as TournamentClient;

    await interaction.deferReply({ ephemeral: true });

    const tournamentId = interaction.options.getInteger('tournament');

    let tournament;
    if (tournamentId) {
        tournament = client.database.getTournament(tournamentId);
    } else {
        tournament = client.database.getActiveTournament();
    }

    if (!tournament) {
        await interaction.editReply('❌ No active tournament found.');
        return;
    }

    const matches = client.database.getMatchesByTournament(tournament.id);
    const teams = client.database.getTeamsByTournament(tournament.id);

    // Build team map
    const teamMap = new Map<number, typeof teams[0]>();
    for (const team of teams) teamMap.set(team.id, team);

    if (matches.length === 0 && tournament.challonge_url) {
        const embed = new EmbedBuilder()
            .setTitle(`📊 ${tournament.name}`)
            .setColor('#5865F2')
            .setDescription(
                `The bracket hasn't started yet.\n\n` +
                (tournament.challonge_url ? `[🔗 View on Challonge](${tournament.challonge_url})` : '')
            )
            .addFields(
                { name: 'Status', value: tournament.status.toUpperCase(), inline: true },
                { name: 'Teams', value: `${teams.length}`, inline: true },
            )
            .setTimestamp();

        await interaction.editReply({ embeds: [embed] });
        return;
    }

    const embed = buildBracketSummaryEmbed(tournament, matches, teamMap);
    await interaction.editReply({ embeds: [embed] });
}
