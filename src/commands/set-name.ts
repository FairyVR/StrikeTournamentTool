import {
    SlashCommandBuilder,
    ChatInputCommandInteraction,
    EmbedBuilder,
} from 'discord.js';
import { TournamentClient } from '../index';
import { arenaDisplayName } from '../services/OrionDriftApi';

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
    const rawInput = interaction.options.getString('username', true).trim();
    // Meta usernames can't contain spaces — convert to underscores so the
    // saved name matches the real in-game handle
    const username = rawInput.replace(/\s+/g, '_');

    if (username.length === 0 || username.length > 50) {
        await interaction.reply({ content: '❌ Username must be between 1 and 50 characters.', ephemeral: true });
        return;
    }

    // Disallow commas since they're used as separators in the whitelist API
    if (username.includes(',')) {
        await interaction.reply({ content: '❌ Username cannot contain commas.', ephemeral: true });
        return;
    }

    await interaction.deferReply({ ephemeral: true });

    const previousName = client.database.getPlayer(interaction.user.id)?.meta_username;
    const player = client.database.setPlayer(interaction.user.id, username);

    // If they're mid-match, push the corrected name to the arena whitelist
    const rewhitelistedArena = previousName !== username
        ? await client.engine.rewhitelistPlayerMatch(interaction.user.id)
        : null;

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

    if (username !== rawInput) {
        embed.addFields({
            name: '⚠️ Spaces converted',
            value: `Meta usernames can't contain spaces, so it was saved as \`${username}\`. If that's not your exact in-game name, run \`/set-name\` again.`,
        });
    }
    if (rewhitelistedArena) {
        embed.addFields({
            name: '🔄 Match whitelist updated',
            value: `Your active match's arena (**${arenaDisplayName(rewhitelistedArena)}**) was re-whitelisted with your new name.`,
        });
    }

    await interaction.editReply({ embeds: [embed] });
}
