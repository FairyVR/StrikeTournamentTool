import {
    SlashCommandBuilder,
    ChatInputCommandInteraction,
    EmbedBuilder,
} from 'discord.js';
import { TournamentClient } from '../index';

export const data = new SlashCommandBuilder()
    .setName('tournament-status')
    .setDescription('Show current tournament whitelist and challenge status');

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const client = interaction.client as TournamentClient;

    const whitelistedStations = client.tournament.getWhitelistedStations();
    const allChallenges = [...client.tournament.challenges.values()];
    const activeChallenges = allChallenges.filter(c => ['pending', 'accepted', 'playing'].includes(c.status));

    const embed = new EmbedBuilder()
        .setTitle('🏆 Tournament Status')
        .setColor('#5865F2')
        .addFields(
            {
                name: '🖥️ Whitelisted Stations',
                value: whitelistedStations.length > 0
                    ? whitelistedStations.map(s => `\`${s.stationName}\` (${s.playerNames.length} players)`).join('\n')
                    : 'None',
                inline: false,
            },
            {
                name: '⚔️ Active Challenges',
                value: activeChallenges.length > 0
                    ? activeChallenges.map(c =>
                        `<@${c.challengerId}> vs <@${c.opponentId}> — ${c.status}`
                    ).join('\n')
                    : 'None',
                inline: false,
            },
            {
                name: '📊 Completed Matches',
                value: allChallenges.filter(c => c.status === 'completed').length > 0
                    ? allChallenges.filter(c => c.status === 'completed').map(c =>
                        `<@${c.challengerId}> vs <@${c.opponentId}> — ${c.results}`
                    ).join('\n')
                    : 'None',
                inline: false,
            },
        )
        .setTimestamp();

    await interaction.reply({ embeds: [embed] });
}
