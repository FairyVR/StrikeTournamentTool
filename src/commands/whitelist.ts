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
import { fetchStations, fetchRoles, fetchUsersByRole, setWhitelist, ALL_ARENAS, isUSEast, TeamOption } from '../services/OrionDriftApi';
import { TournamentClient } from '../index';

async function pickRole(interaction: ChatInputCommandInteraction, fleetId: string): Promise<{ roleId: string; roleName: string } | null> {
    const roles = await fetchRoles(fleetId);
    if (roles.length === 0) {
        await interaction.editReply('❌ No roles found on this fleet.');
        return null;
    }

    const options = roles.slice(0, 25).map(r => ({
        label: r.roleName,
        description: `${r.userCount} player(s)`,
        value: r.roleId,
    }));

    const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId('role_select')
            .setPlaceholder('Choose a dashboard role...')
            .addOptions(options)
    );

    const embed = new EmbedBuilder()
        .setTitle('🎯 Select Dashboard Role')
        .setDescription('Choose which Orion Drift dashboard role to whitelist.')
        .setColor('#5865F2')
        .setFooter({ text: `${roles.length} roles available` })
        .setTimestamp();

    await interaction.editReply({ embeds: [embed], components: [row] });

    try {
        const select = await interaction.channel!.awaitMessageComponent({
            componentType: ComponentType.StringSelect,
            filter: (i: StringSelectMenuInteraction) =>
                i.customId === 'role_select' && i.user.id === interaction.user.id,
            time: 60_000,
        }) as StringSelectMenuInteraction;

        await select.deferUpdate();
        const picked = roles.find(r => r.roleId === select.values[0])!;
        return { roleId: picked.roleId, roleName: picked.roleName };
    } catch {
        await interaction.editReply({ components: [] });
        return null;
    }
}

async function pickStation(interaction: ChatInputCommandInteraction, label: string): Promise<{ stationId: string; stationName: string } | null> {
    const stations = await fetchStations();
    const strikeStations = stations.filter(s => s.fleetName === 'Strike').filter(isUSEast);

    if (strikeStations.length === 0) {
        await interaction.editReply('❌ No online US East Strike stations found.');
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
        .setDescription(`${label}\n\nNow choose a station to whitelist on all 4 ranked arenas.`)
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

async function pickArenas(interaction: ChatInputCommandInteraction, label: string): Promise<string[] | null> {
    const options = ALL_ARENAS.map(a => ({
        label: a.display,
        description: a.group,
        value: a.key,
    }));

    const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId('arena_select')
            .setPlaceholder('Select arenas...')
            .setMinValues(1)
            .setMaxValues(ALL_ARENAS.length)
            .addOptions(options)
    );

    const embed = new EmbedBuilder()
        .setTitle('🎯 Select Arenas')
        .setDescription(`${label}\n\nChoose which arenas to whitelist (select multiple, or choose them all).`)
        .setColor('#5865F2')
        .setFooter({ text: `${ALL_ARENAS.length} arenas available` })
        .setTimestamp();

    await interaction.editReply({ embeds: [embed], components: [row] });

    try {
        const select = await interaction.channel!.awaitMessageComponent({
            componentType: ComponentType.StringSelect,
            filter: (i: StringSelectMenuInteraction) =>
                i.customId === 'arena_select' && i.user.id === interaction.user.id,
            time: 60_000,
        }) as StringSelectMenuInteraction;

        await select.deferUpdate();
        return select.values;
    } catch {
        await interaction.editReply({ components: [] });
        return null;
    }
}

async function pickTeam(interaction: ChatInputCommandInteraction, label: string): Promise<TeamOption | null> {
    const options = [
        { label: 'Red Team', description: 'Assign to Red (team0)', value: 'team0', emoji: '🔴' },
        { label: 'Blue Team', description: 'Assign to Blue (team1)', value: 'team1', emoji: '🔵' },
        { label: 'Both Teams', description: 'Assign to both teams', value: 'both', emoji: '🟣' },
    ];

    const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId('team_select')
            .setPlaceholder('Choose a team...')
            .addOptions(options)
    );

    const embed = new EmbedBuilder()
        .setTitle('🎯 Select Team')
        .setDescription(`${label}\n\nWhich team should these players be whitelisted for?`)
        .setColor('#5865F2');

    await interaction.editReply({ embeds: [embed], components: [row] });

    try {
        const select = await interaction.channel!.awaitMessageComponent({
            componentType: ComponentType.StringSelect,
            filter: (i: StringSelectMenuInteraction) =>
                i.customId === 'team_select' && i.user.id === interaction.user.id,
            time: 60_000,
        }) as StringSelectMenuInteraction;

        await select.deferUpdate();
        return select.values[0] as TeamOption;
    } catch {
        await interaction.editReply({ components: [] });
        return null;
    }
}

export const data = new SlashCommandBuilder()
    .setName('whitelist')
    .setDescription('Whitelist tournament players on arenas')
    .addStringOption(option =>
        option.setName('players')
            .setDescription('Comma-separated player names (skip to pick a role from the dashboard)')
            .setRequired(false)
    );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const client = interaction.client as TournamentClient;
    const member = interaction.guild?.members.cache.get(interaction.user.id);

    const authorized = await isStaff(interaction.user.id, member);
    if (!authorized) {
        await interaction.reply({ content: '❌ You do not have permission to use this command.', ephemeral: true });
        return;
    }

    await interaction.deferReply({ ephemeral: true });

    let playerNames: string[] = [];
    let sourceLabel = '';

    const playersStr = interaction.options.getString('players', false);

    if (playersStr) {
        playerNames = playersStr
            .split(',')
            .map(s => s.trim())
            .filter(s => s.length > 0)
            .map(n => n.replace(/,/g, ''));
        sourceLabel = `Manual: **${playerNames.length} players**`;

        if (playerNames.length === 0) {
            await interaction.editReply('❌ No valid player names provided.');
            return;
        }
    } else {
        const fleetId = process.env.TOURNAMENT_FLEET_ID;
        if (!fleetId) {
            await interaction.editReply('❌ TOURNAMENT_FLEET_ID must be set in .env to fetch dashboard roles.');
            return;
        }

        const picked = await pickRole(interaction, fleetId);
        if (!picked) return;

        const roles = await fetchRoles(fleetId);
        const matched = roles.find(r => r.roleId === picked.roleId);

        if (matched && matched.users.length > 0) {
            playerNames = matched.users.map(u => u.username);
        } else {
            const users = await fetchUsersByRole(fleetId, picked.roleId);
            playerNames = users.map(u => u.username);
        }

        sourceLabel = `Role: **${picked.roleName}** (${playerNames.length} players)`;

        if (playerNames.length === 0) {
            await interaction.editReply(`❌ No players found with the role "${picked.roleName}".`);
            return;
        }
    }

    if (playerNames.length > 50) {
        await interaction.editReply(`❌ Too many players (${playerNames.length}). Max 50 allowed.`);
        return;
    }

    const team = await pickTeam(interaction, sourceLabel);
    if (!team) return;

    const teamLabel = team === 'team0' ? 'Red' : team === 'team1' ? 'Blue' : 'Both';

    const station = await pickStation(interaction, `${sourceLabel}\nTeam: **${teamLabel}**`);
    if (!station) return;

    const arenaKeys = await pickArenas(interaction, `${sourceLabel}\nTeam: **${teamLabel}**\nStation: **${station.stationName}**`);
    if (!arenaKeys) return;

    await interaction.editReply({
        embeds: [
            new EmbedBuilder()
                .setTitle('⏳ Whitelisting...')
                .setDescription(`Setting ${teamLabel} whitelist on **${station.stationName}** (${arenaKeys.length} arenas) for ${playerNames.length} players...`)
                .setColor('#FFA500'),
        ],
        components: [],
    });

    const results = await setWhitelist(station.stationId, station.stationName, playerNames, arenaKeys, team);

    client.tournament.whitelists.set(station.stationId, {
        stationId: station.stationId,
        stationName: station.stationName,
        playerNames,
        whitelistedAt: Date.now(),
        team,
    });

    const successCount = results.filter(r => r.success).length;
    const failCount = results.filter(r => !r.success).length;

    const resultEmbed = new EmbedBuilder()
        .setTitle(successCount === results.length ? '✅ Whitelist Applied' : '⚠️ Whitelist Partial')
        .setColor(successCount === results.length ? '#00ff00' : '#ff9900')
        .addFields(
            { name: 'Station', value: `\`${station.stationName}\``, inline: true },
            { name: 'Team', value: teamLabel === 'Both' ? '🟣 Both' : `${teamLabel === 'Red' ? '🔴' : '🔵'} ${teamLabel}`, inline: true },
            { name: 'Arenas', value: `${successCount}/${arenaKeys.length}`, inline: true },
            { name: 'Source', value: sourceLabel, inline: true },
            ...(failCount > 0 ? [{ name: 'Failed', value: `${failCount}`, inline: true }] : []),
        )
        .setTimestamp();

    await interaction.editReply({ embeds: [resultEmbed], components: [] });
}
