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
import { fetchStations, fetchRoles, fetchUsersByRole, setWhitelist, ALL_ARENAS, STRIKE_FIELDHOUSE_ARENAS, STRIKE_LE_ARENAS, DRIFTBALL_3V3_ARENAS, DRIFTBALL_4V4_ARENAS, Z_DRIFT_ARENAS, DRIFTBLITZ_ARENAS, isUSEast, isTournamentFleetStation } from '../services/OrionDriftApi';
import { TournamentClient } from '../index';

async function pickTeamMode(interaction: ChatInputCommandInteraction): Promise<'same' | 'different' | null> {
    const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId('team_mode_select')
            .setPlaceholder('How should the whitelist be applied?')
            .addOptions([
                { label: 'Use different Red and Blue players', description: 'Pick separate players for each team', value: 'different', emoji: '⚔️' },
                { label: 'Apply the same players to both teams', description: 'Use one shared whitelist list for Red and Blue', value: 'same', emoji: '🔁' },
            ])
    );

    await interaction.editReply({
        embeds: [
            new EmbedBuilder()
                .setTitle('🎯 Whitelist Mode')
                .setDescription('Choose whether Red and Blue should use different player lists, or the same shared list.')
                .setColor('#5865F2'),
        ],
        components: [row],
    });

    try {
        const select = await interaction.channel!.awaitMessageComponent({
            componentType: ComponentType.StringSelect,
            filter: (i: StringSelectMenuInteraction) => i.customId === 'team_mode_select' && i.user.id === interaction.user.id,
            time: 60_000,
        }) as StringSelectMenuInteraction;

        await select.deferUpdate();
        return select.values[0] === 'same' ? 'same' : 'different';
    } catch {
        await interaction.editReply({ components: [] });
        return null;
    }
}

async function pickTeamPlayers(
    interaction: ChatInputCommandInteraction,
    fleetId: string,
    teamLabel: string,
): Promise<{ players: string[]; label: string } | null> {
    const sourceOptions = [
        { label: 'Enter manually', description: `Type comma-separated names for ${teamLabel}`, value: 'manual', emoji: '📝' },
        { label: 'Pick from dashboard role', description: `Select a role for ${teamLabel}`, value: 'role', emoji: '🎯' },
        { label: `No ${teamLabel}`, description: `Skip — no players for ${teamLabel}`, value: 'skip', emoji: '⏭️' },
    ];

    const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId(`source_${teamLabel}`)
            .setPlaceholder(`How to pick ${teamLabel} players?`)
            .addOptions(sourceOptions)
    );

    await interaction.editReply({
        embeds: [
            new EmbedBuilder()
                .setTitle(`🎯 ${teamLabel} Team Players`)
                .setDescription(`How would you like to select players for the **${teamLabel}** team?`)
                .setColor('#5865F2'),
        ],
        components: [row],
    });

    try {
        const select = await interaction.channel!.awaitMessageComponent({
            componentType: ComponentType.StringSelect,
            filter: (i: StringSelectMenuInteraction) =>
                i.customId === `source_${teamLabel}` && i.user.id === interaction.user.id,
            time: 60_000,
        }) as StringSelectMenuInteraction;

        const choice = select.values[0];

        if (choice === 'skip') {
            await select.deferUpdate();
            return { players: [], label: `No ${teamLabel}` };
        }

        if (choice === 'manual') {
            const modal = new ModalBuilder()
                .setCustomId(`modal_${teamLabel}`)
                .setTitle(`${teamLabel} Team Players`)
                .addComponents(
                    new ActionRowBuilder<TextInputBuilder>().addComponents(
                        new TextInputBuilder()
                            .setCustomId('player_names')
                            .setLabel('Comma-separated player names')
                            .setStyle(TextInputStyle.Paragraph)
                            .setPlaceholder('Player1, Player2, Player3')
                            .setValue('All,Tournament,Players,Whitelisted!, , , , , , , , , , , , , , ,(Begin entering player names here)')
                            .setRequired(true)
                            .setMaxLength(1000)
                    )
                );

            await select.showModal(modal);

            const modalSubmit = await interaction.awaitModalSubmit({
                filter: (i) => i.customId === `modal_${teamLabel}` && i.user.id === interaction.user.id,
                time: 120_000,
            });

            const raw = modalSubmit.fields.getTextInputValue('player_names');
            const players = raw.split(',').map(s => s.trim()).filter(s => s.length > 0);
            await modalSubmit.deferUpdate();

            return { players, label: `Manual: **${players.length} players**` };
        }

        if (choice === 'role') {
            await select.deferUpdate();

            const roles = await fetchRoles(fleetId);
            if (roles.length === 0) {
                await interaction.editReply({ content: '❌ No roles found on this fleet.', embeds: [], components: [] });
                return { players: [], label: 'No players' };
            }

            const roleOptions = roles.slice(0, 25).map(r => ({
                label: r.roleName,
                description: `${r.userCount} player(s)`,
                value: r.roleId,
            }));

            const roleRow = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
                new StringSelectMenuBuilder()
                    .setCustomId(`role_${teamLabel}`)
                    .setPlaceholder(`Choose a role for ${teamLabel}...`)
                    .addOptions(roleOptions)
            );

            await interaction.editReply({
                embeds: [
                    new EmbedBuilder()
                        .setTitle(`🎯 Select Role for ${teamLabel}`)
                        .setDescription(`Choose which dashboard role to use for the **${teamLabel}** team.`)
                        .setColor('#5865F2'),
                ],
                components: [roleRow],
            });

            const roleSelect = await interaction.channel!.awaitMessageComponent({
                componentType: ComponentType.StringSelect,
                filter: (i: StringSelectMenuInteraction) =>
                    i.customId === `role_${teamLabel}` && i.user.id === interaction.user.id,
                time: 60_000,
            }) as StringSelectMenuInteraction;

            await roleSelect.deferUpdate();
            const pickedRoleId = roleSelect.values[0];
            const matched = roles.find(r => r.roleId === pickedRoleId)!;

            let players: string[];
            if (matched.users.length > 0) {
                players = matched.users.map(u => u.username);
            } else {
                const users = await fetchUsersByRole(fleetId, pickedRoleId);
                players = users.map(u => u.username);
            }

            return { players, label: `Role: **${matched.roleName}** (${players.length} players)` };
        }

        return null;
    } catch {
        await interaction.editReply({ components: [] });
        return null;
    }
}

async function pickStation(interaction: ChatInputCommandInteraction, label: string): Promise<{ stationId: string; stationName: string } | null> {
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
            .setCustomId('station_select')
            .setPlaceholder('Choose a station...')
            .addOptions(options)
    );

    const embed = new EmbedBuilder()
        .setTitle('🎯 Select Station')
        .setDescription(`${label}\n\nNow choose a station.`)
        .setColor('#5865F2')
        .setFooter({ text: `${strikeStations.length} US East stations online` })
        .setTimestamp();

    await interaction.editReply({ embeds: [embed], components: [row] });

    try {
        const select = await interaction.channel!.awaitMessageComponent({
            componentType: ComponentType.StringSelect,
            filter: (i: StringSelectMenuInteraction) =>
                i.customId === 'station_select' && i.user.id === interaction.user.id,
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
            .setCustomId('arena_select')
            .setPlaceholder('Choose an arena category...')
            .setMinValues(1)
            .setMaxValues(Math.min(25, options.length))
            .addOptions(options)
    );

    const embed = new EmbedBuilder()
        .setTitle('🎯 Select Arenas')
        .setDescription(`${label}\n\nPick a category such as Strike, Driftball, Z Drift, or Driftblitz, or enter specific arena keys manually.`)
        .setColor('#5865F2')
        .setFooter({ text: `${ALL_ARENAS.length} known arenas available` })
        .setTimestamp();

    await interaction.editReply({ embeds: [embed], components: [row] });

    try {
        const select = await interaction.channel!.awaitMessageComponent({
            componentType: ComponentType.StringSelect,
            filter: (i: StringSelectMenuInteraction) =>
                i.customId === 'arena_select' && i.user.id === interaction.user.id,
            time: 60_000,
        }) as StringSelectMenuInteraction;

        const selectedValues = select.values;
        const categoryArenaKeys = selectedValues.flatMap(getCategoryArenaKeys);

        if (selectedValues.includes('custom')) {
            await select.deferUpdate();

            const modal = new ModalBuilder()
                .setCustomId('arena_keys_modal')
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
                filter: (i) => i.customId === 'arena_keys_modal' && i.user.id === interaction.user.id,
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
    .setName('whitelist')
    .setDescription('Whitelist tournament players on arenas');

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const client = interaction.client as TournamentClient;
    const member = interaction.guild?.members.cache.get(interaction.user.id);

    const authorized = await isStaff(interaction.user.id, member);
    if (!authorized) {
        await interaction.reply({ content: '❌ You do not have permission to use this command.', ephemeral: true });
        return;
    }

    await interaction.deferReply({ ephemeral: true });

    const fleetId = process.env.TOURNAMENT_FLEET_ID;
    if (!fleetId) {
        await interaction.editReply('❌ TOURNAMENT_FLEET_ID must be set in .env to fetch dashboard roles.');
        return;
    }

    const teamMode = await pickTeamMode(interaction);
    if (teamMode === null) return;

    const red = await pickTeamPlayers(interaction, fleetId, 'Red');
    if (red === null) return;

    const blue = teamMode === 'same'
        ? { players: red.players, label: `Same as Red (${red.players.length} players)` }
        : await pickTeamPlayers(interaction, fleetId, 'Blue');
    if (blue === null) return;

    if (red.players.length === 0 && blue.players.length === 0) {
        await interaction.editReply('❌ You must provide players for at least one team.');
        return;
    }

    if (red.players.length > 50 || blue.players.length > 50) {
        await interaction.editReply('❌ Max 50 players per team.');
        return;
    }

    const teamSummary = [];
    if (red.players.length > 0) teamSummary.push(`🔴 Red: ${red.label}`);
    if (blue.players.length > 0) teamSummary.push(`🔵 Blue: ${blue.label}`);

    const station = await pickStation(interaction, teamSummary.join('\n'));
    if (!station) return;

    const arenaKeys = await pickArenas(interaction, [...teamSummary, `Station: **${station.stationName}**`].join('\n'));
    if (!arenaKeys) return;

    await interaction.editReply({
        embeds: [
            new EmbedBuilder()
                .setTitle('⏳ Whitelisting...')
                .setDescription(`Setting whitelist on **${station.stationName}** (${arenaKeys.length} arenas)...`)
                .setColor('#FFA500'),
        ],
        components: [],
    });

    const results = await setWhitelist(station.stationId, station.stationName, red.players, blue.players, arenaKeys);

    client.tournament.whitelists.set(station.stationId, {
        stationId: station.stationId,
        stationName: station.stationName,
        redPlayers: red.players,
        bluePlayers: blue.players,
        whitelistedAt: Date.now(),
    });

    const successCount = results.filter(r => r.success).length;
    const failCount = results.filter(r => !r.success).length;

    const resultEmbed = new EmbedBuilder()
        .setTitle(successCount === results.length ? '✅ Whitelist Applied' : '⚠️ Whitelist Partial')
        .setColor(successCount === results.length ? '#00ff00' : '#ff9900')
        .addFields(
            { name: 'Station', value: `\`${station.stationName}\``, inline: true },
            { name: 'Teams', value: teamSummary.join('\n') || '(none)', inline: true },
            { name: 'Arenas', value: `${successCount}/${arenaKeys.length}`, inline: true },
            ...(failCount > 0 ? [{ name: 'Failed', value: `${failCount}`, inline: true }] : []),
        )
        .setTimestamp();

    await interaction.editReply({ embeds: [resultEmbed], components: [] });
}
