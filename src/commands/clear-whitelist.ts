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
import { fetchStations, clearWhitelist, ALL_ARENAS, isUSEast, isTournamentFleetStation } from '../services/OrionDriftApi';
import { TournamentClient } from '../index';

async function pickStation(interaction: ChatInputCommandInteraction): Promise<{ stationId: string; stationName: string } | null> {
    const stations = await fetchStations();
    const strikeStations = stations.filter(isTournamentFleetStation).filter(isUSEast);

    if (strikeStations.length === 0) {
        await interaction.editReply('❌ No online US East stations found for the configured tournament fleet.');
        return null;
    }

    const options = strikeStations.slice(0, 25).map(s => ({
        label: s.stationName,
        description: `${s.region} • ${s.playerCount} players`,
        value: s.stationId,
    }));

    const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId('clear_station_select')
            .setPlaceholder('Choose a station...')
            .addOptions(options)
    );

    const embed = new EmbedBuilder()
        .setTitle('🗑️ Select Station to Clear')
        .setDescription('Choose which station to remove whitelists from.')
        .setColor('#e74c3c')
        .setTimestamp();

    await interaction.editReply({ embeds: [embed], components: [row] });

    try {
        const select = await interaction.channel!.awaitMessageComponent({
            componentType: ComponentType.StringSelect,
            filter: (i: StringSelectMenuInteraction) =>
                i.customId === 'clear_station_select' && i.user.id === interaction.user.id,
            time: 60_000,
        }) as StringSelectMenuInteraction;

        await select.deferUpdate();
        const picked = strikeStations.find(s => s.stationId === select.values[0])!;
        return { stationId: picked.stationId, stationName: picked.stationName };
    } catch {
        await interaction.editReply({ components: [] });
        return null;
    }
}

async function pickArenas(interaction: ChatInputCommandInteraction, label: string): Promise<string[] | null> {
    const options = ALL_ARENAS.map(a => ({
        label: a.display,
        description: a.group,
        value: a.key,
    }));

    const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId('clear_arena_select')
            .setPlaceholder('Select arenas to clear...')
            .setMinValues(1)
            .setMaxValues(ALL_ARENAS.length)
            .addOptions(options)
    );

    const embed = new EmbedBuilder()
        .setTitle('🗑️ Select Arenas to Clear')
        .setDescription(`${label}\n\nChoose which arenas to clear (select multiple, or choose them all).`)
        .setColor('#e74c3c')
        .setFooter({ text: `${ALL_ARENAS.length} arenas available` })
        .setTimestamp();

    await interaction.editReply({ embeds: [embed], components: [row] });

    try {
        const select = await interaction.channel!.awaitMessageComponent({
            componentType: ComponentType.StringSelect,
            filter: (i: StringSelectMenuInteraction) =>
                i.customId === 'clear_arena_select' && i.user.id === interaction.user.id,
            time: 60_000,
        }) as StringSelectMenuInteraction;

        await select.deferUpdate();
        return select.values;
    } catch {
        await interaction.editReply({ components: [] });
        return null;
    }
}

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

    const station = await pickStation(interaction);
    if (!station) return;

    const arenaKeys = await pickArenas(interaction, `Station: **${station.stationName}**`);
    if (!arenaKeys) return;

    await interaction.editReply({
        embeds: [
            new EmbedBuilder()
                .setTitle('⏳ Clearing...')
                .setDescription(`Removing whitelists from **${station.stationName}** (${arenaKeys.length} arenas)...`)
                .setColor('#FFA500'),
        ],
        components: [],
    });

    const results = await clearWhitelist(station.stationId, station.stationName, arenaKeys);

    client.tournament.removeWhitelist(station.stationId);

    const successCount = results.filter(r => r.success).length;
    const failCount = results.filter(r => !r.success).length;

    const resultEmbed = new EmbedBuilder()
        .setTitle(successCount === results.length ? '✅ Whitelists Cleared' : '⚠️ Partial Clear')
        .setColor(successCount === results.length ? '#00ff00' : '#ff9900')
        .addFields(
            { name: 'Station', value: `\`${station.stationName}\``, inline: true },
            { name: 'Arenas Cleared', value: `${successCount}/${arenaKeys.length}`, inline: true },
            ...(failCount > 0 ? [{ name: 'Failed', value: `${failCount}`, inline: true }] : []),
        )
        .setTimestamp();

    await interaction.editReply({ embeds: [resultEmbed], components: [] });
}
