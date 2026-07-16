import {
    SlashCommandBuilder,
    ChatInputCommandInteraction,
    EmbedBuilder,
} from 'discord.js';
import { TournamentClient } from '../index';

export const data = new SlashCommandBuilder()
    .setName('set-name')
    .setDescription('Link your Meta (Orion Drift) username for tournament whitelists')
    .addStringOption(option =>
        option
            .setName('username')
            .setDescription('Your in-game Meta username (exactly as it appears)')
            .setRequired(true)
    );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const client = interaction.client as TournamentClient;
    const username = interaction.options.getString('username', true).trim();

    if (username.length === 0 || username.length > 50) {
        await interaction.reply({ content: '❌ Username must be between 1 and 50 characters.', ephemeral: true });
        return;
    }

    // Disallow commas since they're used as separators in the whitelist API
    if (username.includes(',')) {
        await interaction.reply({ content: '❌ Username cannot contain commas.', ephemeral: true });
        return;
    }

    const player = client.database.setPlayer(interaction.user.id, username);

    const embed = new EmbedBuilder()
        .setTitle('✅ Meta Name Set')
        .setColor('#00FF7F')
        .setDescription(`Your Meta username has been linked.`)
        .addFields(
            { name: 'Discord', value: `<@${interaction.user.id}>`, inline: true },
            { name: 'Meta Username', value: `\`${player.meta_username}\``, inline: true },
        )
        .setFooter({ text: 'You can now register for tournaments!' })
        .setTimestamp();

    await interaction.reply({ embeds: [embed], ephemeral: true });
}
