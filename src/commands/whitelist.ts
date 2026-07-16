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

async function pickRole(
    interaction: ChatInputCommandInteraction,
    fleetId: string,
): Promise<{ players: string[]; label: string } | null> {
    const roles = await fetchRoles(fleetId);
    if (roles.length === 0) {
        await interaction.editReply({ content: '❌ No roles found on this fleet.', embeds: [], components: [] });
        return null;
    }

    const roleOptions = roles.slice(0, 25).map(r => ({
        label: r.roleName,
        description: `${r.userCount} player(s)`,
        value: r.roleId,
    }));

    const roleRow = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId(`whitelist_role`)
            .setPlaceholder(`Choose a role to whitelist...`)
            .addOptions(roleOptions)
    );

    await interaction.editReply({
        embeds: [
            new EmbedBuilder()
                .setTitle(`🎯 Select Whitelist Role`)
                .setDescription(`Choose which dashboard role to whitelist on both teams.`)
                .setColor('#5865F2'),
        ],
        components: [roleRow],
    });

    try {
        const roleSelect = await interaction.channel!.awaitMessageComponent({
            componentType: ComponentType.StringSelect,
            filter: (i: StringSelectMenuInteraction) =>
                i.customId === `whitelist_role` && i.user.id === interaction.user.id,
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

    const roleData = await pickRole(interaction, fleetId);
    if (roleData === null) return;

    if (roleData.players.length === 0) {
        await interaction.editReply('❌ You must provide a role with at least one player.');
        return;
    }

    if (roleData.players.length > 50) {
        await interaction.editReply('❌ Max 50 players allowed.');
        return;
    }

    const station = await pickStation(interaction, `Selected: ${roleData.label}`);
    if (!station) return;

    const arenaKeys = [...STRIKE_FIELDHOUSE_ARENAS, ...STRIKE_LE_ARENAS].map(a => a.key);

    await interaction.editReply({
        embeds: [
            new EmbedBuilder()
                .setTitle('⏳ Whitelisting...')
                .setDescription(`Setting whitelist on **${station.stationName}** (${arenaKeys.length} arenas) for ${roleData.label}...`)
                .setColor('#FFA500'),
        ],
        components: [],
    });

    const results = await setWhitelist(station.stationId, station.stationName, roleData.players, roleData.players, arenaKeys);

    client.tournament.whitelists.set(station.stationId, {
        stationId: station.stationId,
        stationName: station.stationName,
        redPlayers: roleData.players,
        bluePlayers: roleData.players,
        whitelistedAt: Date.now(),
    });

    const successCount = results.filter(r => r.success).length;
    const failCount = results.filter(r => !r.success).length;

    const resultEmbed = new EmbedBuilder()
        .setTitle(successCount === results.length ? '✅ Whitelist Applied' : '⚠️ Whitelist Partial')
        .setColor(successCount === results.length ? '#00ff00' : '#ff9900')
        .addFields(
            { name: 'Station', value: `\`${station.stationName}\``, inline: true },
            { name: 'Role', value: roleData.label, inline: true },
            { name: 'Arenas', value: `${successCount}/${arenaKeys.length} (All Strike)`, inline: true },
            ...(failCount > 0 ? [{ name: 'Failed', value: `${failCount}`, inline: true }] : []),
        )
        .setTimestamp();

    await interaction.editReply({ embeds: [resultEmbed], components: [] });
}
