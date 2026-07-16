import {
    ChatInputCommandInteraction,
    EmbedBuilder,
    ActionRowBuilder,
    StringSelectMenuBuilder,
    StringSelectMenuInteraction,
    ComponentType,
} from 'discord.js';
import {
    fetchStations,
    fetchFleets,
    findConfiguredFleet,
    isUSEast,
    isTournamentFleetStation,
    StationInfo,
} from '../services/OrionDriftApi';

export async function pickStation(
    interaction: ChatInputCommandInteraction,
    options?: {
        customId?: string;
        title?: string;
        description?: string;
        color?: string;
        filterFn?: (s: StationInfo) => boolean;
    },
): Promise<{ stationId: string; stationName: string } | null> {
    const {
        customId = 'station_select',
        title = '🎯 Select Station',
        description = 'Choose a station.',
        color = '#5865F2',
        filterFn,
    } = options ?? {};

    const stations = await fetchStations();
    const filtered = filterFn
        ? stations.filter(filterFn)
        : stations.filter(isTournamentFleetStation).filter(isUSEast);

    if (filtered.length === 0) {
        await interaction.editReply('❌ No online US East stations found for the configured tournament fleet.');
        return null;
    }

    const selectOptions = filtered.slice(0, 25).map(s => ({
        label: s.stationName,
        description: `${s.region} • ${s.playerCount} players`,
        value: s.stationId,
    }));

    const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId(customId)
            .setPlaceholder('Choose a station...')
            .addOptions(selectOptions),
    );

    const embed = new EmbedBuilder()
        .setTitle(title)
        .setDescription(description)
        .setColor(color as any)
        .setFooter({ text: `${filtered.length} stations online` })
        .setTimestamp();

    await interaction.editReply({ embeds: [embed], components: [row] });

    try {
        const select = await interaction.channel!.awaitMessageComponent({
            componentType: ComponentType.StringSelect,
            filter: (i: StringSelectMenuInteraction) =>
                i.customId === customId && i.user.id === interaction.user.id,
            time: 60_000,
        }) as StringSelectMenuInteraction;

        await select.deferUpdate();
        const picked = filtered.find(s => s.stationId === select.values[0])!;
        return { stationId: picked.stationId, stationName: picked.stationName };
    } catch {
        await interaction.editReply({ components: [] });
        return null;
    }
}

/**
 * Two-step picker: choose a fleet, then a station within it.
 * The configured tournament fleet is listed first, marked with a star.
 */
export async function pickFleetAndStation(
    interaction: ChatInputCommandInteraction,
    options?: {
        title?: string;
        description?: string;
    },
): Promise<{ stationId: string; stationName: string; fleetName: string } | null> {
    const { title = '🎯 Select Station', description = 'Choose a fleet, then a station.' } = options ?? {};

    const fleets = await fetchFleets();
    if (fleets.length === 0) {
        await interaction.editReply('❌ No online stations found — the API returned no fleets.');
        return null;
    }

    const configured = findConfiguredFleet(fleets);
    const ordered = configured
        ? [configured, ...fleets.filter(f => f !== configured)]
        : fleets;

    // ── Step 1: fleet ──
    const fleetOptions = ordered.slice(0, 25).map(f => ({
        label: `${f === configured ? '⭐ ' : ''}${f.fleetName}`.slice(0, 100),
        description: `${f.stations.length} station(s) online`,
        value: f.fleetId || f.fleetName,
    }));

    const fleetRow = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId('fleet_select')
            .setPlaceholder('Choose a fleet...')
            .addOptions(fleetOptions),
    );

    await interaction.editReply({
        embeds: [
            new EmbedBuilder()
                .setTitle(title)
                .setDescription(`${description}\n\n**Step 1/2:** Pick a fleet.${configured ? ' ⭐ = configured tournament fleet.' : ''}`)
                .setColor('#5865F2')
                .setFooter({ text: `${fleets.length} fleets visible` })
                .setTimestamp(),
        ],
        components: [fleetRow],
    });

    let fleet;
    try {
        const select = await interaction.channel!.awaitMessageComponent({
            componentType: ComponentType.StringSelect,
            filter: (i: StringSelectMenuInteraction) =>
                i.customId === 'fleet_select' && i.user.id === interaction.user.id,
            time: 60_000,
        }) as StringSelectMenuInteraction;

        await select.deferUpdate();
        fleet = ordered.find(f => (f.fleetId || f.fleetName) === select.values[0])!;
    } catch {
        await interaction.editReply({ components: [] });
        return null;
    }

    // ── Step 2: station within the fleet ──
    const stations = [...fleet.stations].sort((a, b) => b.playerCount - a.playerCount);
    const stationOptions = stations.slice(0, 25).map(s => ({
        label: s.stationName.slice(0, 100),
        description: `${s.region} • ${s.playerCount} players`,
        value: s.stationId,
    }));

    const stationRow = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId('fleet_station_select')
            .setPlaceholder('Choose a station...')
            .addOptions(stationOptions),
    );

    await interaction.editReply({
        embeds: [
            new EmbedBuilder()
                .setTitle(title)
                .setDescription(`**Step 2/2:** Pick a station in **${fleet.fleetName}**.`)
                .setColor('#5865F2')
                .setFooter({ text: `${stations.length} stations online in this fleet` })
                .setTimestamp(),
        ],
        components: [stationRow],
    });

    try {
        const select = await interaction.channel!.awaitMessageComponent({
            componentType: ComponentType.StringSelect,
            filter: (i: StringSelectMenuInteraction) =>
                i.customId === 'fleet_station_select' && i.user.id === interaction.user.id,
            time: 60_000,
        }) as StringSelectMenuInteraction;

        await select.deferUpdate();
        const picked = stations.find(s => s.stationId === select.values[0])!;
        return { stationId: picked.stationId, stationName: picked.stationName, fleetName: fleet.fleetName };
    } catch {
        await interaction.editReply({ components: [] });
        return null;
    }
}
