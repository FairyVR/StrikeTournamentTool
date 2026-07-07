import {
    SlashCommandBuilder,
    ChatInputCommandInteraction,
    EmbedBuilder,
    ActionRowBuilder,
    StringSelectMenuBuilder,
    StringSelectMenuInteraction,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    ComponentType,
} from 'discord.js';
import { isStaff } from '../services/StaffService';
import { fetchStations, clearWhitelist, ALL_ARENAS, STRIKE_FIELDHOUSE_ARENAS, STRIKE_LE_ARENAS, DRIFTBALL_3V3_ARENAS, DRIFTBALL_4V4_ARENAS, Z_DRIFT_ARENAS, DRIFTBLITZ_ARENAS, isUSEast, isTournamentFleetStation } from '../services/OrionDriftApi';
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

function parseArenaKeys(raw: string): string[] {
    return raw
        .split(/[\n,]+/)
        .map(s => s.trim())
        .filter(s => s.length > 0);
}

function getCategoryArenaKeys(category: string): string[] {
    switch (category) {
        case 'all-known':
            return ALL_ARENAS.map(a => a.key);
        case 'all-strike':
            return [...STRIKE_FIELDHOUSE_ARENAS, ...STRIKE_LE_ARENAS].map(a => a.key);
        case 'all-fieldhouse':
            return STRIKE_FIELDHOUSE_ARENAS.map(a => a.key);
        case 'all-strike-le':
            return STRIKE_LE_ARENAS.map(a => a.key);
        case 'all-driftball-3v3':
            return DRIFTBALL_3V3_ARENAS.map(a => a.key);
        case 'all-driftball-4v4':
            return DRIFTBALL_4V4_ARENAS.map(a => a.key);
        case 'all-z-drift':
            return Z_DRIFT_ARENAS.map(a => a.key);
        case 'all-driftblitz':
            return DRIFTBLITZ_ARENAS.map(a => a.key);
        default:
            return [];
    }
}

async function pickArenas(interaction: ChatInputCommandInteraction, label: string): Promise<string[] | null> {
    const options = [
        { label: 'All Strike arenas', description: 'Fieldhouse + Strike LE', value: 'all-strike', emoji: '⚡' },
        { label: 'Strike Fieldhouse', description: 'Fieldhouse Strike arenas', value: 'all-fieldhouse', emoji: '🏟️' },
        { label: 'Strike LE', description: 'Strike LE ranked arenas', value: 'all-strike-le', emoji: '🎯' },
        { label: 'Driftball 3v3', description: '3v3 Driftball arenas', value: 'all-driftball-3v3', emoji: '🏀' },
        { label: 'Driftball 4v4', description: '4v4 Driftball arenas', value: 'all-driftball-4v4', emoji: '🏀' },
        { label: 'Z Drift', description: 'Z Drift arenas', value: 'all-z-drift', emoji: '🌀' },
        { label: 'Driftblitz', description: 'Driftblitz arenas', value: 'all-driftblitz', emoji: '⚡' },
        { label: 'Select all available arenas', description: 'Choose every known arena in the list', value: 'all-known', emoji: '🌍' },
        { label: 'Enter custom arena keys', description: 'Type any arena keys supported by the station config', value: 'custom', emoji: '✍️' },
    ];

    const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId('clear_arena_select')
            .setPlaceholder('Choose an arena category...')
            .setMinValues(1)
            .setMaxValues(Math.min(25, options.length))
            .addOptions(options)
    );

    const embed = new EmbedBuilder()
        .setTitle('🗑️ Select Arenas to Clear')
        .setDescription(`${label}\n\nPick a category such as Strike, Driftball, Z Drift, or Driftblitz, or enter specific arena keys manually.`)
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

        const selectedValues = select.values;
        const categoryArenaKeys = selectedValues.flatMap(getCategoryArenaKeys);

        if (selectedValues.includes('custom')) {
            await select.deferUpdate();

            const modal = new ModalBuilder()
                .setCustomId('clear_arena_keys_modal')
                .setTitle('Arena Keys')
                .addComponents(
                    new ActionRowBuilder<TextInputBuilder>().addComponents(
                        new TextInputBuilder()
                            .setCustomId('arena_keys')
                            .setLabel('Arena keys (comma or newline separated)')
                            .setStyle(TextInputStyle.Paragraph)
                            .setPlaceholder('fieldhouse_03, driftplexsoccerwestback')
                            .setRequired(true)
                            .setMaxLength(2000)
                    )
                );

            await select.showModal(modal);

            const modalSubmit = await interaction.awaitModalSubmit({
                filter: (i) => i.customId === 'clear_arena_keys_modal' && i.user.id === interaction.user.id,
                time: 120_000,
            });

            const raw = modalSubmit.fields.getTextInputValue('arena_keys');
            const arenaKeys = parseArenaKeys(raw);
            await modalSubmit.deferUpdate();

            const combinedArenaKeys = [...new Set([...categoryArenaKeys, ...arenaKeys])];
            return combinedArenaKeys.length > 0 ? combinedArenaKeys : null;
        }

        await select.deferUpdate();
        return categoryArenaKeys.length > 0 ? [...new Set(categoryArenaKeys)] : null;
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
