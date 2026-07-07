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
import { fetchStations, verifyWhitelist, isUSEast, isTournamentFleetStation } from '../services/OrionDriftApi';

export const data = new SlashCommandBuilder()
    .setName('verify')
    .setDescription('Check the current whitelist config on a station');

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const member = interaction.guild?.members.cache.get(interaction.user.id);

    const authorized = await isStaff(interaction.user.id, member);
    if (!authorized) {
        await interaction.reply({ content: '❌ You do not have permission to use this command.', ephemeral: true });
        return;
    }

    await interaction.deferReply({ ephemeral: true });

    const stations = await fetchStations();
    const strikeStations = stations.filter(isTournamentFleetStation).filter(isUSEast);

    if (strikeStations.length === 0) {
        await interaction.editReply('❌ No online US East stations found for the configured tournament fleet.');
        return;
    }

    const options = strikeStations.slice(0, 25).map(s => ({
        label: s.stationName,
        description: `${s.region} • ${s.playerCount} players`,
        value: s.stationId,
    }));

    const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId('verify_station_select')
            .setPlaceholder('Choose a station...')
            .addOptions(options)
    );

    const embed = new EmbedBuilder()
        .setTitle('🔍 Verify Whitelist')
        .setDescription('Select a station to read its current whitelist configuration.')
        .setColor('#5865F2')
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
                    .setTitle('⏳ Fetching Config...')
                    .setDescription(`Reading whitelist config from **${chosenStation.stationName}**...`)
                    .setColor('#FFA500'),
            ],
            components: [],
        });

        const arenas = await verifyWhitelist(chosenId, chosenStation.stationName);

        const resultEmbed = new EmbedBuilder()
            .setTitle(`🔍 ${chosenStation.stationName}`)
            .setColor('#5865F2')
            .setTimestamp();

        for (const arena of arenas) {
            const redList = arena.team0Players.length > 0
                ? arena.team0Players.join(', ')
                : '(empty)';
            const blueList = arena.team1Players.length > 0
                ? arena.team1Players.join(', ')
                : '(empty)';

            resultEmbed.addFields({
                name: `${arena.whitelistEnabled ? '✅' : '❌'} ${arena.displayName} (${arena.arenaKey})`,
                value: `Whitelist: **${arena.whitelistEnabled ? 'Enabled' : 'Disabled'}**\n🔴 Red: \`${redList}\`\n🔵 Blue: \`${blueList}\``,
                inline: false,
            });
        }

        await interaction.editReply({ embeds: [resultEmbed], components: [] });
    } catch {
        await interaction.editReply({ components: [] });
    }
}
