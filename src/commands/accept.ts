import {
    SlashCommandBuilder,
    ChatInputCommandInteraction,
    EmbedBuilder,
} from 'discord.js';
import { TournamentClient } from '../index';

export const data = new SlashCommandBuilder()
    .setName('accept')
    .setDescription('Accept a tournament challenge');

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const client = interaction.client as TournamentClient;
    const challenge = client.tournament.getPendingChallengeForUser(interaction.user.id);

    if (!challenge) {
        await interaction.reply({ content: '❌ You have no pending challenges.', ephemeral: true });
        return;
    }

    client.tournament.updateChallengeStatus(challenge.id, 'accepted');

    const embed = new EmbedBuilder()
        .setTitle('✅ Challenge Accepted')
        .setColor('#00ff00')
        .addFields(
            { name: 'Challenger', value: `<@${challenge.challengerId}>`, inline: true },
            { name: 'Opponent', value: `<@${challenge.opponentId}>`, inline: true },
            { name: 'Station', value: `\`${challenge.stationName}\``, inline: true },
            { name: 'Arena', value: `Farthest Back Left (0800_full_4)`, inline: true },
            { name: 'Status', value: '✅ Accepted — Go play!', inline: false },
        )
        .setDescription(`Both players have been whitelisted on the tournament arenas. Good luck!`)
        .setTimestamp();

    await interaction.reply({ embeds: [embed] });
}
