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
import { TournamentClient } from '../index';
import { isTournamentOrganizer } from '../services/StaffService';
import { fetchStations, ALL_ARENAS, isUSEast } from '../services/OrionDriftApi';
import * as ChallongeApi from '../services/ChallongeApi';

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
            .setCustomId('t_station')
            .setPlaceholder('Choose a station...')
            .addOptions(options)
    );

    await interaction.editReply({
        embeds: [new EmbedBuilder().setTitle('🎯 Select Station').setDescription(`${label}\n\nWhich station is this tournament for?`).setColor('#5865F2')],
        components: [row],
    });

    try {
        const select = await interaction.channel!.awaitMessageComponent({
            componentType: ComponentType.StringSelect,
            filter: (i: StringSelectMenuInteraction) => i.customId === 't_station' && i.user.id === interaction.user.id,
            time: 60_000,
        }) as StringSelectMenuInteraction;

        await select.deferUpdate();
        return strikeStations.find(s => s.stationId === select.values[0])!;
    } catch {
        await interaction.editReply({ components: [] });
        return null;
    }
}

async function pickArenas(interaction: ChatInputCommandInteraction, label: string): Promise<{ arenaKeys: string[]; select: StringSelectMenuInteraction } | null> {
    const options = ALL_ARENAS.map(a => ({
        label: a.display,
        description: a.group,
        value: a.key,
    }));

    const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId('t_arenas')
            .setPlaceholder('Select arenas...')
            .setMinValues(1)
            .setMaxValues(ALL_ARENAS.length)
            .addOptions(options)
    );

    await interaction.editReply({
        embeds: [new EmbedBuilder().setTitle('🎯 Select Arenas').setDescription(`${label}\n\nWhich arenas are being used?`).setColor('#5865F2')],
        components: [row],
    });

    try {
        const select = await interaction.channel!.awaitMessageComponent({
            componentType: ComponentType.StringSelect,
            filter: (i: StringSelectMenuInteraction) => i.customId === 't_arenas' && i.user.id === interaction.user.id,
            time: 60_000,
        }) as StringSelectMenuInteraction;

        return { arenaKeys: select.values, select };
    } catch {
        await interaction.editReply({ components: [] });
        return null;
    }
}

function parseTeamsInput(raw: string): { teamName: string; player1Meta: string; player2Meta: string }[] {
    const lines = raw.split('\n').map(l => l.trim()).filter(l => l.length > 0);
    const teams: { teamName: string; player1Meta: string; player2Meta: string }[] = [];

    for (const line of lines) {
        const parts = line.split('|').map(p => p.trim());
        if (parts.length < 3) continue;
        if (parts[0].toLowerCase() === 'team name') continue;
        teams.push({ teamName: parts[0], player1Meta: parts[1], player2Meta: parts[2] });
    }

    return teams;
}

// ── Subcommand Handlers ──────────────────────────────────────

async function handleCreate(interaction: ChatInputCommandInteraction, client: TournamentClient): Promise<void> {
    const manager = client.tournamentManager;
    if (manager.isActive()) {
        await interaction.editReply('❌ A tournament is already active. Finalize or cancel it first.');
        return;
    }

    const name = interaction.options.getString('name', true).trim();
    if (name.length > 60) {
        await interaction.editReply('❌ Tournament name must be 60 characters or fewer.');
        return;
    }

    const station = await pickStation(interaction, `Tournament: **${name}**`);
    if (!station) return;

    const arenaResult = await pickArenas(interaction, `Tournament: **${name}**\nStation: **${station.stationName}**`);
    if (!arenaResult) return;

    const { arenaKeys, select: arenaSelect } = arenaResult;

    const teamsModal = new ModalBuilder()
        .setCustomId('t_create_teams')
        .setTitle('Enter Teams')
        .addComponents(
            new ActionRowBuilder<TextInputBuilder>().addComponents(
                new TextInputBuilder()
                    .setCustomId('teams_data')
                    .setLabel('Team Name | Player1 | Player2 (one per line)')
                    .setStyle(TextInputStyle.Paragraph)
                    .setPlaceholder('Alpha Squad | meta_user1 | meta_user2\nBeta Force | meta_user3 | meta_user4')
                    .setRequired(true)
                    .setMaxLength(2000)
            )
        );

    await arenaSelect.showModal(teamsModal);

    const modalSubmit = await interaction.awaitModalSubmit({
        filter: i => i.customId === 't_create_teams' && i.user.id === interaction.user.id,
        time: 120_000,
    });

    const rawTeams = modalSubmit.fields.getTextInputValue('teams_data');
    const teams = parseTeamsInput(rawTeams);

    if (teams.length === 0) {
        await modalSubmit.reply({ content: '❌ No valid teams found. Use format: `Team Name | Player1Meta | Player2Meta`', ephemeral: true });
        return;
    }

    if (teams.length < 2) {
        await modalSubmit.reply({ content: '❌ Need at least 2 teams for a tournament.', ephemeral: true });
        return;
    }

    await modalSubmit.deferUpdate();

    await interaction.editReply({
        embeds: [new EmbedBuilder().setTitle('⏳ Creating Tournament...').setDescription(`Creating Challonge tournament with ${teams.length} teams...`).setColor('#FFA500')],
        components: [],
    });

    try {
        const result = await manager.create(name, station.stationId, station.stationName, arenaKeys, teams);

        const teamList = result.teams.map((t, i) => `**${i + 1}.** ${t.teamName} — ${t.player1Meta} & ${t.player2Meta}`);

        const embed = new EmbedBuilder()
            .setTitle('✅ Tournament Created')
            .setColor('#00ff00')
            .addFields(
                { name: 'Tournament', value: `[${result.teams.length} teams](${result.bracketUrl})`, inline: true },
                { name: 'Station', value: `\`${station.stationName}\``, inline: true },
                { name: 'Arenas', value: `${arenaKeys.length} selected`, inline: true },
                { name: 'Teams', value: teamList.join('\n') || '(none)' },
            )
            .setTimestamp();

        await interaction.editReply({ embeds: [embed], components: [] });
    } catch (err: any) {
        await interaction.editReply(`❌ Failed to create tournament: ${err.message}`);
    }
}

async function handleStart(interaction: ChatInputCommandInteraction, client: TournamentClient): Promise<void> {
    const manager = client.tournamentManager;
    const active = manager.getActive();

    if (!active) {
        await interaction.editReply('❌ No active tournament to start.');
        return;
    }

    if (active.state !== 'created') {
        await interaction.editReply(`❌ Tournament is already **${active.state}**. Can only start from "created" state.`);
        return;
    }

    try {
        await manager.start();
        const embed = new EmbedBuilder()
            .setTitle('🎮 Tournament Started!')
            .setDescription(`The bracket is now live!\n[Bracket](${active.bracketUrl})`)
            .setColor('#5865F2')
            .setTimestamp();

        await interaction.editReply({ embeds: [embed], components: [] });
    } catch (err: any) {
        await interaction.editReply(`❌ Failed to start tournament: ${err.message}`);
    }
}

async function handleFinalize(interaction: ChatInputCommandInteraction, client: TournamentClient): Promise<void> {
    const manager = client.tournamentManager;
    const active = manager.getActive();

    if (!active) {
        await interaction.editReply('❌ No active tournament to finalize.');
        return;
    }

    if (active.state !== 'started') {
        await interaction.editReply(`❌ Tournament must be "started" before finalizing (current: ${active.state}).`);
        return;
    }

    try {
        await manager.finalize();
        const embed = new EmbedBuilder()
            .setTitle('🏆 Tournament Finalized!')
            .setDescription(`The tournament has been finalized.\n[Bracket](${active.bracketUrl})`)
            .setColor('#FFD700')
            .setTimestamp();

        await interaction.editReply({ embeds: [embed], components: [] });
    } catch (err: any) {
        await interaction.editReply(`❌ Failed to finalize tournament: ${err.message}`);
    }
}

async function handleCancel(interaction: ChatInputCommandInteraction, client: TournamentClient): Promise<void> {
    const manager = client.tournamentManager;
    const active = manager.getActive();

    if (!active) {
        await interaction.editReply('❌ No active tournament to cancel.');
        return;
    }

    try {
        await manager.cancel();
        await interaction.editReply({
            embeds: [new EmbedBuilder().setTitle('🚫 Tournament Cancelled').setDescription('The tournament has been reset and state cleared.').setColor('#e74c3c')],
            components: [],
        });
    } catch (err: any) {
        await interaction.editReply(`❌ Failed to cancel tournament: ${err.message}`);
    }
}

async function handleReport(interaction: ChatInputCommandInteraction, client: TournamentClient): Promise<void> {
    const manager = client.tournamentManager;
    const active = manager.getActive();

    if (!active || active.state !== 'started') {
        await interaction.editReply('❌ No active/started tournament. Start one first with `/tournament start`.');
        return;
    }

    let matches: ChallongeApi.ChallongeMatch[];
    try {
        matches = await ChallongeApi.listMatches(active.challongeId, 'open');
    } catch (err: any) {
        await interaction.editReply(`❌ Failed to fetch matches: ${err.message}`);
        return;
    }

    const openMatches = matches.filter(m => m.player1Id && m.player2Id);
    if (openMatches.length === 0) {
        await interaction.editReply('❌ No open matches to report.');
        return;
    }

    const matchOptions = openMatches.map(m => ({
        label: `Round ${m.round}: ${manager.getTeamName(m.player1Id!)} vs ${manager.getTeamName(m.player2Id!)}`,
        description: `Match ${m.identifier}`,
        value: m.id,
    }));

    const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId('t_report_match')
            .setPlaceholder('Select a match...')
            .addOptions(matchOptions)
    );

    await interaction.editReply({
        embeds: [new EmbedBuilder().setTitle('🎯 Select Match').setDescription('Choose an open match to report.').setColor('#5865F2')],
        components: [row],
    });

    let select: StringSelectMenuInteraction;
    try {
        select = await interaction.channel!.awaitMessageComponent({
            componentType: ComponentType.StringSelect,
            filter: (i: StringSelectMenuInteraction) => i.customId === 't_report_match' && i.user.id === interaction.user.id,
            time: 60_000,
        }) as StringSelectMenuInteraction;
    } catch {
        await interaction.editReply({ components: [] });
        return;
    }

    const matchId = select.values[0];
    const match = openMatches.find(m => m.id === matchId)!;
    const team1Name = manager.getTeamName(match.player1Id!);
    const team2Name = manager.getTeamName(match.player2Id!);

    const reportModal = new ModalBuilder()
        .setCustomId(`t_report_score_${matchId}`)
        .setTitle(`Report: ${team1Name} vs ${team2Name}`)
        .addComponents(
            new ActionRowBuilder<TextInputBuilder>().addComponents(
                new TextInputBuilder()
                    .setCustomId('winner_name')
                    .setLabel('Winning team name')
                    .setStyle(TextInputStyle.Short)
                    .setPlaceholder(`"${team1Name}" or "${team2Name}"`)
                    .setRequired(true)
                    .setMaxLength(100)
            ),
            new ActionRowBuilder<TextInputBuilder>().addComponents(
                new TextInputBuilder()
                    .setCustomId('scores')
                    .setLabel('Scores (e.g. 2-0 or 2-1)')
                    .setStyle(TextInputStyle.Short)
                    .setPlaceholder('2-0')
                    .setRequired(true)
                    .setMaxLength(10)
            ),
        );

    await select.showModal(reportModal);

    let modalSubmit;
    try {
        modalSubmit = await interaction.awaitModalSubmit({
            filter: i => i.customId === `t_report_score_${matchId}` && i.user.id === interaction.user.id,
            time: 120_000,
        });
    } catch {
        await interaction.editReply({ components: [] });
        return;
    }

    const winnerName = modalSubmit.fields.getTextInputValue('winner_name').trim();
    const scores = modalSubmit.fields.getTextInputValue('scores').trim();

    const winnerTeam = active.teams.find(t => t.teamName.toLowerCase() === winnerName.toLowerCase());
    if (!winnerTeam || !winnerTeam.challongeParticipantId) {
        await modalSubmit.reply({ content: `❌ Could not find team "${winnerName}". Must be exactly "${team1Name}" or "${team2Name}".`, ephemeral: true });
        return;
    }

    if (!/^\d+-\d+$/.test(scores)) {
        await modalSubmit.reply({ content: '❌ Invalid score format. Use e.g. `2-0` or `2-1`.', ephemeral: true });
        return;
    }

    await modalSubmit.deferUpdate();

    try {
        await ChallongeApi.reportScore(active.challongeId, matchId, winnerTeam.challongeParticipantId, scores);
        await interaction.editReply({
            embeds: [
                new EmbedBuilder()
                    .setTitle('✅ Score Reported')
                    .setDescription(`**${winnerTeam.teamName}** won **${scores}** (Round ${match.round})\n[Bracket](${active.bracketUrl})`)
                    .setColor('#00ff00'),
            ],
            components: [],
        });
    } catch (err: any) {
        await interaction.editReply(`❌ Failed to report score: ${err.message}`);
    }
}

async function handleParticipants(interaction: ChatInputCommandInteraction, client: TournamentClient): Promise<void> {
    const manager = client.tournamentManager;
    const active = manager.getActive();

    if (!active) {
        await interaction.editReply('❌ No active tournament.');
        return;
    }

    const teamLines = active.teams.map((t, i) => {
        const seed = i + 1;
        return `**${seed}.** ${t.teamName} — \`${t.player1Meta}\` & \`${t.player2Meta}\``;
    });

    const embed = new EmbedBuilder()
        .setTitle(`📋 Participants (${active.teams.length} teams)`)
        .setDescription(teamLines.join('\n'))
        .addFields(
            { name: 'Tournament', value: `[Bracket](${active.bracketUrl})`, inline: true },
            { name: 'Station', value: `\`${active.stationName}\``, inline: true },
            { name: 'State', value: `**${active.state}**`, inline: true },
        )
        .setColor('#5865F2')
        .setTimestamp();

    await interaction.editReply({ embeds: [embed], components: [] });
}

async function handleBracket(interaction: ChatInputCommandInteraction, client: TournamentClient): Promise<void> {
    const manager = client.tournamentManager;
    const active = manager.getActive();

    if (!active) {
        await interaction.editReply('❌ No active tournament.');
        return;
    }

    await interaction.editReply({
        embeds: [
            new EmbedBuilder()
                .setTitle('🔗 Tournament Bracket')
                .setDescription(`[**${active.bracketUrl}**](${active.bracketUrl})`)
                .setColor('#5865F2'),
        ],
        components: [],
    });
}

// ── Command Definition ───────────────────────────────────────

const SUBCOMMANDS_REQUIRING_AUTH = ['create', 'start', 'finalize', 'cancel', 'report', 'participants'];

export const data = new SlashCommandBuilder()
    .setName('tournament')
    .setDescription('Tournament management commands')
    .addSubcommand(sub => sub
        .setName('create')
        .setDescription('Create a new Challonge tournament')
        .addStringOption(opt => opt
            .setName('name')
            .setDescription('Tournament name')
            .setRequired(true)
            .setMaxLength(60)))
    .addSubcommand(sub => sub
        .setName('start')
        .setDescription('Start the tournament bracket'))
    .addSubcommand(sub => sub
        .setName('finalize')
        .setDescription('Finalize the tournament'))
    .addSubcommand(sub => sub
        .setName('cancel')
        .setDescription('Cancel the tournament'))
    .addSubcommand(sub => sub
        .setName('report')
        .setDescription('Report a match score'))
    .addSubcommand(sub => sub
        .setName('participants')
        .setDescription('List tournament participants'))
    .addSubcommand(sub => sub
        .setName('bracket')
        .setDescription('Show the bracket URL'));

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const client = interaction.client as TournamentClient;
    const subcommand = interaction.options.getSubcommand();

    if (SUBCOMMANDS_REQUIRING_AUTH.includes(subcommand)) {
        const member = interaction.guild?.members.cache.get(interaction.user.id);
        const authorized = await isTournamentOrganizer(interaction.user.id, member);
        if (!authorized) {
            await interaction.reply({ content: '❌ You do not have permission to use this command.', ephemeral: true });
            return;
        }
    }

    await interaction.deferReply({ ephemeral: subcommand === 'bracket' });

    try {
        switch (subcommand) {
            case 'create':
                await handleCreate(interaction, client);
                break;
            case 'start':
                await handleStart(interaction, client);
                break;
            case 'finalize':
                await handleFinalize(interaction, client);
                break;
            case 'cancel':
                await handleCancel(interaction, client);
                break;
            case 'report':
                await handleReport(interaction, client);
                break;
            case 'participants':
                await handleParticipants(interaction, client);
                break;
            case 'bracket':
                await handleBracket(interaction, client);
                break;
        }
    } catch (err: any) {
        console.error(`[Tournament] Error in /tournament ${subcommand}:`, err);
        try {
            await interaction.editReply(`❌ An unexpected error occurred: ${err.message}`);
        } catch { }
    }
}
