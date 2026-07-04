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
import { fetchStations, setWhitelist, fetchUsersByRole } from '../services/OrionDriftApi';
import { TournamentClient } from '../index';

export const data = new SlashCommandBuilder()
    .setName('whitelist')
    .setDescription('Whitelist tournament players on arenas')
    .addStringOption(option =>
        option.setName('players')
            .setDescription('Comma-separated player names (leave empty to use the configured tournament role)')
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
        const roleId = process.env.TOURNAMENT_ROLE_ID;

        if (!fleetId || !roleId) {
            await interaction.editReply('❌ TOURNAMENT_FLEET_ID and TOURNAMENT_ROLE_ID must be set in .env to fetch players by role. Alternatively, provide player names directly with `/whitelist players:name1,name2`.');
            return;
        }

        try {
            const users = await fetchUsersByRole(fleetId, roleId);
            playerNames = users.map(u => u.username);
            sourceLabel = `Tournament Role: **${playerNames.length} players**`;

            if (playerNames.length === 0) {
                await interaction.editReply('❌ No players found with the configured tournament role on the Orion Drift dashboard.');
                return;
            }
        } catch (err: any) {
            await interaction.editReply(`❌ Failed to fetch players from Orion Drift: ${err?.message ?? err}`);
            return;
        }
    }

    if (playerNames.length > 50) {
        await interaction.editReply(`❌ Too many players (${playerNames.length}). Max 50 allowed.`);
        return;
    }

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
            .setCustomId('whitelist_station_select')
            .setPlaceholder('Choose a station...')
            .addOptions(options)
    );

    const embed = new EmbedBuilder()
        .setTitle('🎯 Whitelist Tournament Players')
        .setDescription(`${sourceLabel}\n\nSelect a station to whitelist on all 4 ranked arenas.`)
        .setColor('#5865F2')
        .setFooter({ text: `${strikeStations.length} Strike stations online` })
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
                    .setTitle('⏳ Whitelisting...')
                    .setDescription(`Setting whitelist on **${chosenStation.stationName}** for ${playerNames.length} players...`)
                    .setColor('#FFA500'),
            ],
            components: [],
        });

        const results = await setWhitelist(chosenId, chosenStation.stationName, playerNames);

        client.tournament.whitelists.set(chosenId, {
            stationId: chosenId,
            stationName: chosenStation.stationName,
            playerNames,
            whitelistedAt: Date.now(),
        });

        const successCount = results.filter(r => r.success).length;
        const failCount = results.filter(r => !r.success).length;

        const resultEmbed = new EmbedBuilder()
            .setTitle(successCount === results.length ? '✅ Whitelist Applied' : '⚠️ Whitelist Partial')
            .setColor(successCount === results.length ? '#00ff00' : '#ff9900')
            .addFields(
                { name: 'Station', value: `\`${chosenStation.stationName}\``, inline: true },
                { name: 'Players', value: `${playerNames.length}`, inline: true },
                { name: 'Arenas', value: `${successCount}/4`, inline: true },
                ...(failCount > 0 ? [{ name: 'Failed', value: `${failCount}`, inline: true }] : []),
            )
            .setTimestamp();

        await interaction.editReply({ embeds: [resultEmbed], components: [] });
    } catch {
        await interaction.editReply({ components: [] });
    }
}
