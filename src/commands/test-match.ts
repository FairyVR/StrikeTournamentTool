import {
    SlashCommandBuilder,
    ChatInputCommandInteraction,
    EmbedBuilder,
    TextChannel,
} from 'discord.js';
import { isStaff } from '../services/StaffService';
import { TournamentClient } from '../index';
import { pickFleetAndStation } from '../utils/station-picker';
import { pickArenas } from '../utils/arena-picker';

export const data = new SlashCommandBuilder()
    .setName('test-match')
    .setDescription('[Dev] Spin up a disposable 2v2 test match to verify whitelisting and score detection')
    .addUserOption(opt => opt.setName('team1_player1').setDescription('Team 1, player 1').setRequired(true))
    .addUserOption(opt => opt.setName('team1_player2').setDescription('Team 1, player 2').setRequired(true))
    .addUserOption(opt => opt.setName('team2_player1').setDescription('Team 2, player 1').setRequired(true))
    .addUserOption(opt => opt.setName('team2_player2').setDescription('Team 2, player 2').setRequired(true))
    .addStringOption(opt => opt.setName('team1_name').setDescription('Team 1 name').setRequired(true))
    .addStringOption(opt => opt.setName('team2_name').setDescription('Team 2 name').setRequired(true))
    .addIntegerOption(opt =>
        opt.setName('best_of')
            .setDescription('Best of N rounds for the test match (default: 1)')
            .addChoices(
                { name: 'Best of 1', value: 1 },
                { name: 'Best of 3', value: 3 },
                { name: 'Best of 5', value: 5 },
            )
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

    const playerIds = [
        interaction.options.getUser('team1_player1', true).id,
        interaction.options.getUser('team1_player2', true).id,
        interaction.options.getUser('team2_player1', true).id,
        interaction.options.getUser('team2_player2', true).id,
    ];
    const team1Name = interaction.options.getString('team1_name', true);
    const team2Name = interaction.options.getString('team2_name', true);
    const bestOf = interaction.options.getInteger('best_of') ?? 1;

    if (new Set(playerIds).size !== 4) {
        await interaction.editReply('❌ All four players must be different Discord users.');
        return;
    }

    const missing = playerIds.filter(id => !client.database.getPlayer(id));
    if (missing.length > 0) {
        await interaction.editReply(
            `❌ These players haven't run \`/set-name\` yet, so they have no whitelistable Meta username: ${missing.map(id => `<@${id}>`).join(', ')}`
        );
        return;
    }

    await interaction.editReply('⏳ Creating disposable test tournament on Challonge...');

    const tournament = await client.engine.createTournament(
        `TEST MATCH ${new Date().toISOString()}`,
        bestOf,
        interaction.user.id,
    );

    const team1 = client.database.createTeam(tournament.id, team1Name, playerIds[0]);
    client.database.joinTeam(team1.id, playerIds[1]);
    const team2 = client.database.createTeam(tournament.id, team2Name, playerIds[2]);
    client.database.joinTeam(team2.id, playerIds[3]);

    const station = await pickFleetAndStation(interaction, {
        title: '🧪 Select Test Station',
        description: `Pick the fleet and station for the test match (${team1Name} vs ${team2Name}).`,
    });
    if (!station) {
        await client.engine.cancelTournament(tournament.id);
        return;
    }

    const arenaKeys = await pickArenas(interaction, {
        customId: 'test_match_arena_select',
        title: '🧪 Select Arena',
        description: `Pick a single arena for the test match on **${station.stationName}**.`,
    });
    if (!arenaKeys) {
        await client.engine.cancelTournament(tournament.id);
        return;
    }

    await interaction.editReply('⏳ Whitelisting arena and starting score polling...');

    const resultsChannel = interaction.channel as TextChannel;

    try {
        await client.engine.startTournament(tournament.id, station.stationId, station.stationName, arenaKeys, resultsChannel);

        if (!client.poller.isRunning()) {
            client.poller.start();
        }

        const embed = new EmbedBuilder()
            .setTitle('🧪 Test Match Started')
            .setColor('#00FF7F')
            .setDescription(
                `**${team1Name}** vs **${team2Name}** (Bo${bestOf}, first to ${Math.ceil(bestOf / 2)}) on **${station.stationName}**\n\n` +
                `All four players were DMed their arena. Play it out — score detection runs the same as a real tournament.\n\n` +
                `⚠️ **This created tournament ID \`${tournament.id}\`.** While it's active, other \`/tournament\` and \`/bracket\` ` +
                `commands run *without* a \`tournament\` ID will default to it instead of the live event. Pass ` +
                `\`tournament:${tournament.id}\` explicitly for this test, and run \`/tournament cancel tournament:${tournament.id}\` ` +
                `when you're done testing.`
            )
            .setTimestamp();

        await interaction.editReply({ embeds: [embed], components: [] });
    } catch (err: any) {
        await interaction.editReply(`❌ Failed to start test match: ${err.message}`);
    }
}
