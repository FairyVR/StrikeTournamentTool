import {
    SlashCommandBuilder,
    ChatInputCommandInteraction,
    EmbedBuilder,
} from 'discord.js';
import { isStaff } from '../services/StaffService';
import { TournamentClient } from '../index';

export const data = new SlashCommandBuilder()
    .setName('list-names')
    .setDescription('[Staff] List all registered Meta usernames (comma-separated)')
    .addIntegerOption(option =>
        option
            .setName('tournament')
            .setDescription('Tournament ID (optional — if omitted, lists all registered players)')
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

    const tournamentId = interaction.options.getInteger('tournament');

    let metaNames: string[];

    if (tournamentId) {
        const tournament = client.database.getTournament(tournamentId);
        if (!tournament) {
            await interaction.editReply('❌ Tournament not found.');
            return;
        }

        const teams = client.database.getTeamsByTournament(tournamentId);
        const playerIds = new Set<string>();
        for (const team of teams) {
            playerIds.add(team.player1_discord_id);
            if (team.player2_discord_id) playerIds.add(team.player2_discord_id);
        }

        metaNames = [];
        for (const id of playerIds) {
            const player = client.database.getPlayer(id);
            if (player) metaNames.push(player.meta_username);
        }
    } else {
        const allPlayers = client.database.getAllPlayers();
        metaNames = allPlayers.map(p => p.meta_username);
    }

    if (metaNames.length === 0) {
        await interaction.editReply('No registered players found.');
        return;
    }

    const csvList = metaNames.join(',');

    const embed = new EmbedBuilder()
        .setTitle(tournamentId ? `📋 Tournament #${tournamentId} Players` : '📋 All Registered Players')
        .setColor('#5865F2')
        .addFields(
            { name: `Players (${metaNames.length})`, value: `\`\`\`\n${csvList}\n\`\`\`` },
        )
        .setTimestamp();

    await interaction.editReply({ embeds: [embed] });
}
