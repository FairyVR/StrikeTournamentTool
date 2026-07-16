import {
    SlashCommandBuilder,
    ChatInputCommandInteraction,
    EmbedBuilder,
} from 'discord.js';
import { TournamentClient } from '../index';
import { ALL_ARENAS } from '../services/OrionDriftApi';

const ARENA_DISPLAY: Record<string, string> = {};
for (const a of ALL_ARENAS) ARENA_DISPLAY[a.key] = a.display;

export const data = new SlashCommandBuilder()
    .setName('my-matches')
    .setDescription('View your upcoming and past matches');

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const client = interaction.client as TournamentClient;

    await interaction.deferReply({ ephemeral: true });

    const player = client.database.getPlayer(interaction.user.id);
    if (!player) {
        await interaction.editReply('❌ You haven\'t set your Meta name yet. Use `/set-name` first.');
        return;
    }

    const matches = client.database.getMatchesByPlayer(interaction.user.id);

    if (matches.length === 0) {
        await interaction.editReply('No matches found. Sign up for a tournament to get started!');
        return;
    }

    const embed = new EmbedBuilder()
        .setTitle(`⚔️ Your Matches — ${player.meta_username}`)
        .setColor('#5865F2')
        .setTimestamp();

    // Group by tournament
    const byTournament = new Map<number, typeof matches>();
    for (const m of matches) {
        const arr = byTournament.get(m.tournament_id) || [];
        arr.push(m);
        byTournament.set(m.tournament_id, arr);
    }

    for (const [tournamentId, tournamentMatches] of byTournament) {
        const tournament = client.database.getTournament(tournamentId);
        if (!tournament) continue;

        const lines = tournamentMatches.slice(0, 10).map(m => {
            const team1 = m.team1_id ? client.database.getTeam(m.team1_id) : null;
            const team2 = m.team2_id ? client.database.getTeam(m.team2_id) : null;

            const opponent = team1 && client.database.getTeamByPlayer(tournamentId, interaction.user.id)?.id === team1.id
                ? team2?.team_name ?? 'TBD'
                : team1?.team_name ?? 'TBD';

            const statusIcon = m.status === 'completed' ? '✅' : m.status === 'active' ? '🔴' : '⏳';
            const arena = m.arena_key ? (ARENA_DISPLAY[m.arena_key] ?? m.arena_key) : '';
            const score = m.scores_csv ? ` — ${m.scores_csv}` : '';

            const result = m.winner_team_id
                ? (client.database.getTeamByPlayer(tournamentId, interaction.user.id)?.id === m.winner_team_id ? '**W**' : '**L**')
                : '';

            return `${statusIcon} vs **${opponent}** ${result}${score}${arena ? ` • ${arena}` : ''}`;
        });

        embed.addFields({
            name: `🏆 ${tournament.name}`,
            value: lines.join('\n') || 'No matches yet',
            inline: false,
        });
    }

    await interaction.editReply({ embeds: [embed] });
}
