import {
    SlashCommandBuilder,
    ChatInputCommandInteraction,
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ButtonInteraction,
    ComponentType,
} from 'discord.js';
import { isStaff } from '../services/StaffService';
import { clearAllWhitelists } from '../services/OrionDriftApi';
import { TournamentClient } from '../index';

export const data = new SlashCommandBuilder()
    .setName('clear-all')
    .setDescription('[DANGER] Clear tournament whitelists from ALL Strike stations');

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const client = interaction.client as TournamentClient;
    const member = interaction.guild?.members.cache.get(interaction.user.id);

    const authorized = await isStaff(interaction.user.id, member);
    if (!authorized) {
        await interaction.reply({ content: '❌ You do not have permission to use this command.', ephemeral: true });
        return;
    }

    await interaction.deferReply({ ephemeral: true });

    const confirmRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
            .setCustomId('confirm_clear_all')
            .setLabel('Yes, clear all stations')
            .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
            .setCustomId('cancel_clear_all')
            .setLabel('Cancel')
            .setStyle(ButtonStyle.Secondary),
    );

    const warningEmbed = new EmbedBuilder()
        .setTitle('⚠️ Clear ALL Stations?')
        .setDescription('This will remove tournament whitelists from **every** online Strike station. This cannot be undone.')
        .setColor('#e74c3c')
        .setTimestamp();

    const reply = await interaction.editReply({ embeds: [warningEmbed], components: [confirmRow] });

    try {
        const buttonInteraction = await reply.awaitMessageComponent({
            componentType: ComponentType.Button,
            filter: (i: ButtonInteraction) => i.user.id === interaction.user.id,
            time: 30_000,
        }) as ButtonInteraction;

        if (buttonInteraction.customId === 'cancel_clear_all') {
            await buttonInteraction.update({
                embeds: [new EmbedBuilder().setTitle('Cancelled').setColor('#95a5a6').setDescription('Clear all was cancelled.')],
                components: [],
            });
            return;
        }

        await buttonInteraction.update({
            embeds: [
                new EmbedBuilder()
                    .setTitle('⏳ Clearing All Stations...')
                    .setDescription('Removing whitelists from all Strike stations. This may take a moment...')
                    .setColor('#FFA500'),
            ],
            components: [],
        });

        const allResults = await clearAllWhitelists();

        client.tournament.clearAllWhitelists();

        let totalCleared = 0;
        let totalFailed = 0;
        const stationLines: string[] = [];

        for (const { stationName, results } of allResults) {
            const cleared = results.filter(r => r.success).length;
            const failed = results.filter(r => !r.success).length;
            totalCleared += cleared;
            totalFailed += failed;
            const icon = failed === 0 ? '✅' : '⚠️';
            stationLines.push(`${icon} ${stationName} — ${cleared}/4 cleared`);
        }

        const summaryEmbed = new EmbedBuilder()
            .setTitle(totalFailed === 0 ? '✅ All Stations Cleared' : '⚠️ Partial Clear Complete')
            .setColor(totalFailed === 0 ? '#00ff00' : '#ff9900')
            .setDescription(stationLines.join('\n'))
            .addFields(
                { name: 'Total Arenas Cleared', value: `${totalCleared}`, inline: true },
                ...(totalFailed > 0 ? [{ name: 'Failed', value: `${totalFailed}`, inline: true }] : []),
            )
            .setTimestamp();

        await interaction.editReply({ embeds: [summaryEmbed], components: [] });
    } catch {
        await interaction.editReply({ components: [] });
    }
}
