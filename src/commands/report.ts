import {
    SlashCommandBuilder,
    ChatInputCommandInteraction,
    EmbedBuilder,
} from 'discord.js';
import { TournamentClient } from '../index';

export const data = new SlashCommandBuilder()
    .setName('report')
    .setDescription('Report the result of a tournament match')
    .addStringOption(option =>
        option.setName('score')
            .setDescription('Score (e.g. "3-2")')
            .setRequired(true)
    )
    .addStringOption(option =>
        option.setName('challenge-id')
            .setDescription('Challenge ID from the challenge message')
            .setRequired(false)
    );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const client = interaction.client as TournamentClient;
    const score = interaction.options.getString('score', true);
    const challengeId = interaction.options.getString('challenge-id');

    const challenges = client.tournament.getActiveChallengesForUser(interaction.user.id);
    const challenge = challengeId
        ? client.tournament.getChallenge(challengeId)
        : challenges.find(c => c.status === 'accepted' || c.status === 'playing');

    if (!challenge) {
        await interaction.reply({
            content: '❌ No active match found. Use `/challenge` to start one, or provide a challenge ID.',
            ephemeral: true,
        });
        return;
    }

    if (challenge.challengerId !== interaction.user.id && challenge.opponentId !== interaction.user.id) {
        await interaction.reply({ content: '❌ You are not part of this match.', ephemeral: true });
        return;
    }

    client.tournament.completeChallenge(challenge.id, score);

    const embed = new EmbedBuilder()
        .setTitle('📊 Match Result Reported')
        .setColor('#9b59b6')
        .addFields(
            { name: 'Challenger', value: `<@${challenge.challengerId}>`, inline: true },
            { name: 'Opponent', value: `<@${challenge.opponentId}>`, inline: true },
            { name: 'Score', value: score, inline: true },
            { name: 'Status', value: '✅ Complete', inline: true },
        )
        .setTimestamp();

    await interaction.reply({ embeds: [embed] });
}
