import {
    ChatInputCommandInteraction,
    EmbedBuilder,
    ActionRowBuilder,
    StringSelectMenuBuilder,
    StringSelectMenuInteraction,
    ComponentType,
} from 'discord.js';
import { fetchStations, isUSEast, isTournamentFleetStation, StationInfo } from '../services/OrionDriftApi';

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
