import {
    ChatInputCommandInteraction,
    ActionRowBuilder,
    StringSelectMenuBuilder,
    StringSelectMenuInteraction,
    ComponentType,
    EmbedBuilder,
} from 'discord.js';
import {
    ALL_ARENAS,
    STRIKE_FIELDHOUSE_ARENAS,
    STRIKE_LE_ARENAS,
    DRIFTBALL_3V3_ARENAS,
    DRIFTBALL_4V4_ARENAS,
    Z_DRIFT_ARENAS,
    DRIFTBLITZ_ARENAS,
} from '../services/OrionDriftApi';

export interface ArenaGroup {
    label: string;
    arenas: { key: string; display: string; group: string }[];
}

export const ARENA_GROUPS: ArenaGroup[] = [
    { label: 'Strike Fieldhouse', arenas: STRIKE_FIELDHOUSE_ARENAS },
    { label: 'Strike LE', arenas: STRIKE_LE_ARENAS },
    { label: 'Driftball 3v3', arenas: DRIFTBALL_3V3_ARENAS },
    { label: 'Driftball 4v4', arenas: DRIFTBALL_4V4_ARENAS },
    { label: 'Z Drift', arenas: Z_DRIFT_ARENAS },
    { label: 'Driftblitz', arenas: DRIFTBLITZ_ARENAS },
];

export async function pickArenas(
    interaction: ChatInputCommandInteraction,
    options?: {
        customId?: string;
        title?: string;
        description?: string;
        filterGroups?: string[];
        maxValues?: number;
    },
): Promise<string[] | null> {
    const {
        customId = 'arena_select',
        title = '🏟️ Select Arenas',
        description = 'Choose which arenas to use.',
        filterGroups,
        maxValues,
    } = options ?? {};

    let arenas = ALL_ARENAS;
    if (filterGroups && filterGroups.length > 0) {
        arenas = arenas.filter(a => filterGroups.includes(a.group));
    }

    if (arenas.length === 0) {
        await interaction.editReply('❌ No arenas available for selection.');
        return null;
    }

    const selectOptions = arenas.slice(0, 25).map(a => ({
        label: a.display,
        description: a.group,
        value: a.key,
    }));

    const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId(customId)
            .setPlaceholder('Select arenas...')
            .setMinValues(1)
            .setMaxValues(maxValues ?? selectOptions.length)
            .addOptions(selectOptions),
    );

    const embed = new EmbedBuilder()
        .setTitle(title)
        .setDescription(description)
        .setColor('#5865F2')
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
        return select.values;
    } catch {
        await interaction.editReply({ components: [] });
        return null;
    }
}
