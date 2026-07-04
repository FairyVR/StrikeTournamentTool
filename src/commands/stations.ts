import {
    SlashCommandBuilder,
    ChatInputCommandInteraction,
    EmbedBuilder,
} from 'discord.js';
import { fetchStations } from '../services/OrionDriftApi';

export const data = new SlashCommandBuilder()
    .setName('stations')
    .setDescription('List online Strike stations');

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply({ ephemeral: true });

    try {
        const stations = await fetchStations();
        const strikeStations = stations.filter(s => s.fleetName === 'Strike');

        if (strikeStations.length === 0) {
            await interaction.editReply('❌ No online Strike stations found.');
            return;
        }

        const stationList = strikeStations.map(s =>
            `**${s.stationName}** — ${s.region} — ${s.playerCount} players`
        ).join('\n');

        const embed = new EmbedBuilder()
            .setTitle('🖥️ Strike Stations')
            .setDescription(stationList)
            .setColor('#5865F2')
            .setFooter({ text: `${strikeStations.length} stations online` })
            .setTimestamp();

        await interaction.editReply({ embeds: [embed] });
    } catch (err: any) {
        await interaction.editReply(`❌ Failed to fetch stations: ${err?.message ?? err}`);
    }
}
