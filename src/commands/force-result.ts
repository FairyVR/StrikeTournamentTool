import {
    SlashCommandBuilder,
    ChatInputCommandInteraction,
    EmbedBuilder,
} from 'discord.js';
import { isStaff } from '../services/StaffService';
import { TournamentClient } from '../index';

export const data = new SlashCommandBuilder()
    .setName('force-result')
    .setDescription('[Staff] Manually set a match result (works on completed matches too)')
    .addIntegerOption(opt =>
        opt.setName('match_id')
            .setDescription('The match ID to set or override')
            .setRequired(true)
    )
    .addStringOption(opt =>
        opt.setName('winner')
            .setDescription('Winning team name (or team ID)')
            .setRequired(true)
    )
    .addStringOption(opt =>
        opt.setName('score')
            .setDescription('Score (e.g. "2-1")')
            .setRequired(false)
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

    const matchId = interaction.options.getInteger('match_id', true);
    const winnerInput = interaction.options.getString('winner', true);
    const score = interaction.options.getString('score') ?? undefined;

    const match = client.database.getMatch(matchId);
    if (!match) {
        await interaction.editReply('❌ Match not found.');
        return;
    }

    const isOverride = match.status === 'completed';

    // Resolve winner team
    const team1 = match.team1_id ? client.database.getTeam(match.team1_id) : null;
    const team2 = match.team2_id ? client.database.getTeam(match.team2_id) : null;

    let winnerTeamId: number | null = null;

    // Try matching by ID first
    const winnerIdNum = parseInt(winnerInput);
    if (!isNaN(winnerIdNum) && (match.team1_id === winnerIdNum || match.team2_id === winnerIdNum)) {
        winnerTeamId = winnerIdNum;
    }

    // Try matching by name
    if (!winnerTeamId) {
        const lowerInput = winnerInput.toLowerCase();
        if (team1 && team1.team_name.toLowerCase().includes(lowerInput)) {
            winnerTeamId = team1.id;
        } else if (team2 && team2.team_name.toLowerCase().includes(lowerInput)) {
            winnerTeamId = team2.id;
        }
    }

    if (!winnerTeamId) {
        await interaction.editReply(
            `❌ Could not resolve winner.\n\n` +
            `Match #${matchId}: **${team1?.team_name ?? 'TBD'}** vs **${team2?.team_name ?? 'TBD'}**\n` +
            `Provide the team name or ID.`
        );
        return;
    }

    try {
        await client.engine.forceResult(matchId, winnerTeamId, score);

        // Overriding the match that ended the bracket puts the tournament back
        // to 'active' — polling has to come back with it.
        const tournament = client.database.getTournament(match.tournament_id);
        if (tournament?.status === 'active' && !client.poller.isRunning()) {
            client.poller.start();
        }

        const winnerTeam = client.database.getTeam(winnerTeamId)!;
        const loserTeam = winnerTeamId === match.team1_id ? team2 : team1;

        const embed = new EmbedBuilder()
            .setTitle(isOverride ? '♻️ Completed Result Overridden' : '✅ Result Forced')
            .setColor('#FFA500')
            .addFields(
                { name: 'Match', value: `#${matchId}`, inline: true },
                { name: 'Winner', value: `**${winnerTeam.team_name}**`, inline: true },
                { name: 'Loser', value: loserTeam?.team_name ?? 'Unknown', inline: true },
                { name: 'Score', value: client.database.getMatch(matchId)?.scores_csv ?? score ?? '—', inline: true },
                { name: 'Forced By', value: `<@${interaction.user.id}>`, inline: true },
            )
            .setTimestamp();

        if (isOverride) {
            embed.setDescription(
                'This match was already completed. The bracket was reopened on Challonge and any match ' +
                'the old result had advanced was rolled back — those get re-assigned to arenas automatically.'
            );
        }

        await interaction.editReply({ embeds: [embed] });
    } catch (err: any) {
        await interaction.editReply(`❌ Failed to force result: ${err.message}`);
    }
}
