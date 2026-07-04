import {
    SlashCommandBuilder,
    ChatInputCommandInteraction,
    EmbedBuilder,
} from 'discord.js';
import { TournamentClient } from '../index';

export const data = new SlashCommandBuilder()
    .setName('challenge')
    .setDescription('Challenge a tournament player to a match')
    .addUserOption(option =>
        option.setName('opponent')
            .setDescription('The player to challenge')
            .setRequired(true)
    );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const client = interaction.client as TournamentClient;
    const challenger = interaction.user;
    const opponent = interaction.options.getUser('opponent', true);

    if (opponent.id === challenger.id) {
        await interaction.reply({ content: '❌ You cannot challenge yourself.', ephemeral: true });
        return;
    }

    if (opponent.bot) {
        await interaction.reply({ content: '❌ You cannot challenge a bot.', ephemeral: true });
        return;
    }

    const activeChallenges = client.tournament.getActiveChallengesForUser(challenger.id);
    if (activeChallenges.length >= 3) {
        await interaction.reply({ content: '❌ You already have 3 active challenges. Complete or cancel them first.', ephemeral: true });
        return;
    }

    const whitelistedStations = client.tournament.getWhitelistedStations();
    if (whitelistedStations.length === 0) {
        await interaction.reply({ content: '❌ No tournament whitelists are active. A staff member needs to run /whitelist first.', ephemeral: true });
        return;
    }

    const station = whitelistedStations[0];
    const arenaKey = '0800_full_4';

    const challenge = client.tournament.createChallenge(challenger.id, opponent.id, station.stationName, arenaKey);

    const embed = new EmbedBuilder()
        .setTitle('⚔️ Tournament Challenge')
        .setColor('#5865F2')
        .addFields(
            { name: 'Challenger', value: `<@${challenger.id}>`, inline: true },
            { name: 'Opponent', value: `<@${opponent.id}>`, inline: true },
            { name: 'Station', value: `\`${station.stationName}\``, inline: true },
            { name: 'Arena', value: `Farthest Back Left (0800_full_4)`, inline: true },
            { name: 'Status', value: '⏳ Pending', inline: true },
            { name: 'Challenge ID', value: `\`${challenge.id}\``, inline: false },
        )
        .setDescription(`${opponent} has been challenged! Use \`/accept\` to accept or \`/decline\` to decline.`)
        .setTimestamp();

    await interaction.reply({ embeds: [embed] });
}
