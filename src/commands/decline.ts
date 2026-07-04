import {
    SlashCommandBuilder,
    ChatInputCommandInteraction,
    EmbedBuilder,
} from 'discord.js';
import { TournamentClient } from '../index';

export const data = new SlashCommandBuilder()
    .setName('decline')
    .setDescription('Decline a tournament challenge');

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const client = interaction.client as TournamentClient;
    const challenge = client.tournament.getPendingChallengeForUser(interaction.user.id);

    if (!challenge) {
        await interaction.reply({ content: '❌ You have no pending challenges to decline.', ephemeral: true });
        return;
    }

    client.tournament.updateChallengeStatus(challenge.id, 'declined');

    const embed = new EmbedBuilder()
        .setTitle('🚫 Challenge Declined')
        .setColor('#e74c3c')
        .addFields(
            { name: 'Challenger', value: `<@${challenge.challengerId}>`, inline: true },
            { name: 'Opponent', value: `<@${challenge.opponentId}>`, inline: true },
        )
        .setTimestamp();

    await interaction.reply({ embeds: [embed] });
}
