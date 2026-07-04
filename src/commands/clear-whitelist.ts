import {
    SlashCommandBuilder,
    ChatInputCommandInteraction,
    EmbedBuilder,
    ActionRowBuilder,
    StringSelectMenuBuilder,
    StringSelectMenuInteraction,
    ComponentType,
} from 'discord.js';
import { isStaff } from '../services/StaffService';
import { fetchStations, clearWhitelist } from '../services/OrionDriftApi';
import { TournamentClient } from '../index';

export const data = new SlashCommandBuilder()
    .setName('clear-whitelist')
    .setDescription('Clear tournament whitelists from a station');

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const client = interaction.client as TournamentClient;
    const member = interaction.guild?.members.cache.get(interaction.user.id);

    const authorized = await isStaff(interaction.user.id, member);
    if (!authorized) {
        await interaction.reply({ content: '❌ You do not have permission to use this command.', ephemeral: true });
        return;
    }

    await interaction.deferReply({ ephemeral: true });

    const stations = await fetchStations();
    const strikeStations = stations.filter(s => s.fleetName === 'Strike');

    if (strikeStations.length === 0) {
        await interaction.editReply('❌ No online Strike stations found.');
        return;
    }

    const options = strikeStations.slice(0, 25).map(s => ({
        label: s.stationName,
        description: `${s.region} • ${s.playerCount} players`,
        value: s.stationId,
    }));

    const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId('clear_whitelist_select')
            .setPlaceholder('Choose a station to clear...')
            .addOptions(options)
    );

    const embed = new EmbedBuilder()
        .setTitle('🗑️ Clear Tournament Whitelist')
        .setDescription('Select a station to remove all tournament whitelists from all 4 ranked arenas.')
        .setColor('#e74c3c')
        .setTimestamp();

    const reply = await interaction.editReply({ embeds: [embed], components: [row] });

    try {
        const selectInteraction = await reply.awaitMessageComponent({
            componentType: ComponentType.StringSelect,
            filter: (i: StringSelectMenuInteraction) => i.user.id === interaction.user.id,
            time: 60_000,
        }) as StringSelectMenuInteraction;

        const chosenId = selectInteraction.values[0];
        const chosenStation = strikeStations.find(s => s.stationId === chosenId)!;

        await selectInteraction.update({
            embeds: [
                new EmbedBuilder()
                    .setTitle('⏳ Clearing...')
                    .setDescription(`Removing whitelists from **${chosenStation.stationName}**...`)
                    .setColor('#FFA500'),
            ],
            components: [],
        });

        const results = await clearWhitelist(chosenId, chosenStation.stationName);

        client.tournament.removeWhitelist(chosenId);

        const successCount = results.filter(r => r.success).length;
        const failCount = results.filter(r => !r.success).length;

        const resultEmbed = new EmbedBuilder()
            .setTitle(successCount === results.length ? '✅ Whitelists Cleared' : '⚠️ Partial Clear')
            .setColor(successCount === results.length ? '#00ff00' : '#ff9900')
            .addFields(
                { name: 'Station', value: `\`${chosenStation.stationName}\``, inline: true },
                { name: 'Arenas Cleared', value: `${successCount}/4`, inline: true },
                ...(failCount > 0 ? [{ name: 'Failed', value: `${failCount}`, inline: true }] : []),
            )
            .setTimestamp();

        await interaction.editReply({ embeds: [resultEmbed], components: [] });
    } catch {
        await interaction.editReply({ components: [] });
    }
}
