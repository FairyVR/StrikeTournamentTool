import {
    SlashCommandBuilder,
    ChatInputCommandInteraction,
    EmbedBuilder,
    ActionRowBuilder,
    StringSelectMenuBuilder,
    StringSelectMenuInteraction,
    ComponentType,
    Role,
} from 'discord.js';
import { isStaff } from '../services/StaffService';
import { fetchStations, setWhitelist } from '../services/OrionDriftApi';
import { TournamentClient } from '../index';

export const data = new SlashCommandBuilder()
    .setName('whitelist')
    .setDescription('Whitelist all members of a role on tournament arenas')
    .addRoleOption(option =>
        option.setName('role')
            .setDescription('The tournament player role')
            .setRequired(true)
    );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const client = interaction.client as TournamentClient;
    const member = interaction.guild?.members.cache.get(interaction.user.id);

    const authorized = await isStaff(interaction.user.id, member);
    if (!authorized) {
        await interaction.reply({ content: '❌ You do not have permission to use this command.', ephemeral: true });
        return;
    }

    const role = interaction.options.getRole('role', true) as Role;
    const guild = interaction.guild;
    if (!guild) {
        await interaction.reply({ content: '❌ This command can only be used in a server.', ephemeral: true });
        return;
    }

    await interaction.deferReply({ ephemeral: true });

    const membersWithRole = await guild.members.fetch();
    const players = membersWithRole
        .filter(m => m.roles.cache.has(role.id))
        .map(m => m.displayName)
        .filter(Boolean);

    if (players.length === 0) {
        await interaction.editReply('❌ No members found with that role.');
        return;
    }

    if (players.length > 50) {
        await interaction.editReply(`❌ Too many players (${players.length}). Max 50 allowed for arena whitelists.`);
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
        .setDescription(`Role: **${role.name}** (${players.length} players)\n\nSelect a station to whitelist all players on all 4 ranked arenas.`)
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
                    .setDescription(`Setting whitelist on **${chosenStation.stationName}** for ${players.length} players...`)
                    .setColor('#FFA500'),
            ],
            components: [],
        });

        const playerNames = players.map(name => name.replace(/,/g, ''));
        const results = await setWhitelist(chosenId, chosenStation.stationName, playerNames);

        const successCount = results.filter(r => r.success).length;
        const failCount = results.filter(r => !r.success).length;

        client.tournament.setWhitelisted(chosenId, chosenStation.stationName, playerNames);

        const resultEmbed = new EmbedBuilder()
            .setTitle(successCount === results.length ? '✅ Whitelist Applied' : '⚠️ Whitelist Partial')
            .setColor(successCount === results.length ? '#00ff00' : '#ff9900')
            .addFields(
                { name: 'Station', value: `\`${chosenStation.stationName}\``, inline: true },
                { name: 'Players Whitelisted', value: `${players.length}`, inline: true },
                { name: 'Role', value: `${role.name}`, inline: true },
                { name: 'Arenas Updated', value: `${successCount}/4`, inline: true },
                ...(failCount > 0 ? [{ name: 'Failed', value: `${failCount}`, inline: true }] : []),
            )
            .setTimestamp();

        await interaction.editReply({ embeds: [resultEmbed], components: [] });
    } catch {
        await interaction.editReply({ components: [] });
    }
}
