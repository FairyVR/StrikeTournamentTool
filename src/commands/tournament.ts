import {
    SlashCommandBuilder,
    ChatInputCommandInteraction,
    EmbedBuilder,
    TextChannel,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ButtonInteraction,
    ComponentType,
} from 'discord.js';
import { isStaff } from '../services/StaffService';
import { TeamRow } from '../services/Database';
import { TournamentClient } from '../index';
import { pickFleetAndStation } from '../utils/station-picker';
import { buildTournamentStatusEmbed } from '../utils/embeds';
import { fetchFleets, findConfiguredFleet, STRIKE_LE_ARENAS } from '../services/OrionDriftApi';

export const data = new SlashCommandBuilder()
    .setName('tournament')
    .setDescription('Manage tournaments (staff only)')
    .addSubcommand(sub =>
        sub.setName('create')
            .setDescription('Create a new tournament')
            .addStringOption(opt => opt.setName('name').setDescription('Tournament name').setRequired(true))
            .addIntegerOption(opt =>
                opt.setName('best_of')
                    .setDescription('Best of N per match (default: 3)')
                    .addChoices(
                        { name: 'Best of 1', value: 1 },
                        { name: 'Best of 3', value: 3 },
                        { name: 'Best of 5', value: 5 },
                    )
                    .setRequired(false)
            )
    )
    .addSubcommand(sub =>
        sub.setName('open')
            .setDescription('Open tournament registration in this channel')
            .addIntegerOption(opt => opt.setName('tournament').setDescription('Tournament ID').setRequired(false))
    )
    .addSubcommand(sub =>
        sub.setName('close')
            .setDescription('Close tournament registration')
            .addIntegerOption(opt => opt.setName('tournament').setDescription('Tournament ID').setRequired(false))
    )
    .addSubcommand(sub =>
        sub.setName('checkin')
            .setDescription('Open the pre-start check-in window in this channel')
            .addIntegerOption(opt => opt.setName('tournament').setDescription('Tournament ID').setRequired(false))
            .addStringOption(opt => opt.setName('team').setDescription('Check this team in manually (staff override)').setRequired(false))
    )
    .addSubcommand(sub =>
        sub.setName('start')
            .setDescription('Start the tournament (generates bracket, assigns arenas)')
            .addIntegerOption(opt => opt.setName('tournament').setDescription('Tournament ID').setRequired(false))
    )
    .addSubcommand(sub =>
        sub.setName('pause')
            .setDescription('Pause the tournament (stops score polling)')
            .addIntegerOption(opt => opt.setName('tournament').setDescription('Tournament ID').setRequired(false))
    )
    .addSubcommand(sub =>
        sub.setName('resume')
            .setDescription('Resume a paused tournament')
            .addIntegerOption(opt => opt.setName('tournament').setDescription('Tournament ID').setRequired(false))
    )
    .addSubcommand(sub =>
        sub.setName('cancel')
            .setDescription('Cancel the tournament')
            .addIntegerOption(opt => opt.setName('tournament').setDescription('Tournament ID').setRequired(false))
    )
    .addSubcommand(sub =>
        sub.setName('status')
            .setDescription('View tournament status')
            .addIntegerOption(opt => opt.setName('tournament').setDescription('Tournament ID').setRequired(false))
    )
    .addSubcommand(sub =>
        sub.setName('list')
            .setDescription('List all tournaments')
    )
    .addSubcommand(sub =>
        sub.setName('fleet-info')
            .setDescription('Show the configured tournament fleet and its stations')
    )
    .addSubcommand(sub =>
        sub.setName('cleanup')
            .setDescription('Delete the bot\'s match messages from a finished tournament\'s channel')
            .addIntegerOption(opt => opt.setName('tournament').setDescription('Tournament ID').setRequired(false))
    );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const client = interaction.client as TournamentClient;
    const member = interaction.guild?.members.cache.get(interaction.user.id);

    const authorized = await isStaff(interaction.user.id, member);
    if (!authorized) {
        await interaction.reply({ content: '❌ You do not have permission to use this command.', ephemeral: true });
        return;
    }

    const subcommand = interaction.options.getSubcommand();

    switch (subcommand) {
        case 'create': return handleCreate(interaction, client);
        case 'open': return handleOpen(interaction, client);
        case 'close': return handleClose(interaction, client);
        case 'checkin': return handleCheckIn(interaction, client);
        case 'start': return handleStart(interaction, client);
        case 'pause': return handlePause(interaction, client);
        case 'resume': return handleResume(interaction, client);
        case 'cancel': return handleCancel(interaction, client);
        case 'status': return handleStatus(interaction, client);
        case 'list': return handleList(interaction, client);
        case 'fleet-info': return handleFleetInfo(interaction);
        case 'cleanup': return handleCleanup(interaction, client);
    }
}

// ── /tournament create ─────────────────────────────────────────────────

async function handleCreate(interaction: ChatInputCommandInteraction, client: TournamentClient): Promise<void> {
    const name = interaction.options.getString('name', true);
    const bestOf = interaction.options.getInteger('best_of') ?? 3;

    await interaction.deferReply({ ephemeral: true });

    try {
        const tournament = await client.engine.createTournament(name, bestOf, interaction.user.id);

        const embed = new EmbedBuilder()
            .setTitle('✅ Tournament Created')
            .setColor('#00FF7F')
            .addFields(
                { name: 'Name', value: tournament.name, inline: true },
                { name: 'Format', value: `Double Elimination • 2v2 • Bo${tournament.best_of}`, inline: true },
                { name: 'ID', value: `${tournament.id}`, inline: true },
            )
            .setDescription(
                tournament.challonge_url
                    ? `[🔗 Challonge Bracket](${tournament.challonge_url})`
                    : 'Challonge bracket created.'
            )
            .setFooter({ text: 'Use /tournament open to start registration' })
            .setTimestamp();

        await interaction.editReply({ embeds: [embed] });
    } catch (err: any) {
        await interaction.editReply(`❌ Failed to create tournament: ${err.message}`);
    }
}

// ── /tournament open ───────────────────────────────────────────────────

async function handleOpen(interaction: ChatInputCommandInteraction, client: TournamentClient): Promise<void> {
    await interaction.deferReply({ ephemeral: true });

    const tournament = await resolveTournament(interaction, client);
    if (!tournament) return;

    if (tournament.status !== 'draft' && tournament.status !== 'registration' && tournament.status !== 'closed') {
        await interaction.editReply(`❌ Tournament "${tournament.name}" is in **${tournament.status}** state and cannot open registration.`);
        return;
    }

    const channel = interaction.channel as TextChannel;
    if (!channel) {
        await interaction.editReply('❌ This command must be used in a text channel.');
        return;
    }

    try {
        await client.engine.openRegistration(tournament.id, channel);
        await interaction.editReply(`✅ Registration opened for **${tournament.name}** in <#${channel.id}>.`);
    } catch (err: any) {
        await interaction.editReply(`❌ Failed to open registration: ${err.message}`);
    }
}

// ── /tournament close ──────────────────────────────────────────────────

async function handleClose(interaction: ChatInputCommandInteraction, client: TournamentClient): Promise<void> {
    await interaction.deferReply({ ephemeral: true });

    const tournament = await resolveTournament(interaction, client);
    if (!tournament) return;

    if (tournament.status !== 'registration') {
        await interaction.editReply(`❌ Tournament is not in registration phase (current: ${tournament.status}).`);
        return;
    }

    await client.engine.closeRegistration(tournament.id);

    const fullTeams = client.database.getFullTeams(tournament.id);

    await interaction.editReply(
        `✅ Registration closed for **${tournament.name}**.\n` +
        `**${fullTeams.length}** complete teams ready.\n\n` +
        `Use \`/tournament checkin\` about 15 minutes before you start the bracket.`
    );
}

// ── /tournament checkin ────────────────────────────────────────────────

async function handleCheckIn(interaction: ChatInputCommandInteraction, client: TournamentClient): Promise<void> {
    await interaction.deferReply({ ephemeral: true });

    const tournament = await resolveTournament(interaction, client);
    if (!tournament) return;

    const teamName = interaction.options.getString('team');

    // Staff override: check a team in on its behalf. Without this, a player
    // with broken DMs/Discord has no way back into a bracket that auto-drops
    // no-shows.
    if (teamName) {
        if (tournament.status !== 'checkin') {
            await interaction.editReply(`❌ Check-in isn't open (current: ${tournament.status}).`);
            return;
        }

        const target = client.database.getTeamsByTournament(tournament.id)
            .find(t => t.team_name.toLowerCase() === teamName.toLowerCase());
        if (!target) {
            await interaction.editReply(`❌ No team named **${teamName}** in **${tournament.name}**.`);
            return;
        }
        if (!target.player2_discord_id) {
            await interaction.editReply(`❌ **${target.team_name}** has no partner, so it can't be checked in.`);
            return;
        }

        const changed = client.database.checkInTeam(target.id);
        await client.engine.updateCheckInEmbed(tournament.id);
        await interaction.editReply(
            changed
                ? `✅ Checked in **${target.team_name}** manually.`
                : `ℹ️ **${target.team_name}** was already checked in.`
        );
        return;
    }

    if (tournament.status !== 'registration' && tournament.status !== 'closed') {
        await interaction.editReply(
            `❌ Can't open check-in from **${tournament.status}**. ` +
            `Run this after \`/tournament open\`, before \`/tournament start\`.`
        );
        return;
    }

    const fullTeams = client.database.getFullTeams(tournament.id);
    if (fullTeams.length < 2) {
        await interaction.editReply(`❌ Need at least 2 full teams to check in. Currently: ${fullTeams.length}.`);
        return;
    }

    await client.engine.openCheckIn(tournament.id, interaction.channel as TextChannel);

    await interaction.editReply(
        `📣 Check-in is open for **${tournament.name}** — **${fullTeams.length}** teams pinged.\n` +
        `Either teammate can click the button. Teams that haven't checked in when you run ` +
        `\`/tournament start\` are removed from the bracket.\n\n` +
        `Override for anyone having Discord trouble: \`/tournament checkin team:<name>\`.`
    );
}

// ── /tournament start ──────────────────────────────────────────────────

async function handleStart(interaction: ChatInputCommandInteraction, client: TournamentClient): Promise<void> {
    await interaction.deferReply({ ephemeral: true });

    const tournament = await resolveTournament(interaction, client);
    if (!tournament) return;

    if (tournament.status !== 'registration' && tournament.status !== 'draft'
        && tournament.status !== 'closed' && tournament.status !== 'checkin') {
        await interaction.editReply(`❌ Tournament is in **${tournament.status}** state and cannot be started.`);
        return;
    }

    // Drop no-shows before counting — fullTeams below seeds the bracket.
    // Deletion is irreversible, so verify the survivors can field a bracket
    // *before* culling; otherwise a mistimed /start wipes the event.
    let dropped: TeamRow[] = [];
    if (tournament.status === 'checkin') {
        const checkedIn = client.database.getCheckedInTeams(tournament.id);
        if (checkedIn.length < 2) {
            await interaction.editReply(
                `❌ Only **${checkedIn.length}** team(s) have checked in — need at least 2. ` +
                `Nothing was removed. Give them longer, or use \`/tournament checkin team:<name>\` to check someone in manually.`
            );
            return;
        }
        dropped = await client.engine.closeCheckIn(tournament.id);
    }

    const fullTeams = client.database.getFullTeams(tournament.id);
    if (fullTeams.length < 2) {
        await interaction.editReply(`❌ Need at least 2 full teams to start. Currently: ${fullTeams.length}.`);
        return;
    }

    // Close registration first
    await client.engine.closeRegistration(tournament.id);

    // Pick fleet, then station
    const station = await pickFleetAndStation(interaction, {
        title: '🏟️ Select Tournament Station',
        description: `Pick the fleet and station for **${tournament.name}** (${fullTeams.length} teams).`,
    });
    if (!station) return;

    // All Strike LE arenas — the only ones our tournaments use, so no
    // picker; every arena is available for simultaneous matches
    const arenaKeys = STRIKE_LE_ARENAS.map(a => a.key);

    // Show loading
    await interaction.editReply({
        embeds: [
            new EmbedBuilder()
                .setTitle('⏳ Starting Tournament...')
                .setDescription(
                    `Setting up **${tournament.name}** on **${station.stationName}** with ${arenaKeys.length} arena(s)...\n\n` +
                    `• Adding ${fullTeams.length} teams to Challonge\n` +
                    `• Generating bracket\n` +
                    `• Assigning first-round matches\n` +
                    `• Whitelisting arenas`
                )
                .setColor('#FFA500'),
        ],
        components: [],
    });

    const resultsChannel = interaction.channel as TextChannel;

    try {
        await client.engine.startTournament(
            tournament.id,
            station.stationId,
            station.stationName,
            arenaKeys,
            resultsChannel,
        );

        // Start score polling
        if (!client.poller.isRunning()) {
            client.poller.start();
        }

        const updatedTournament = client.database.getTournament(tournament.id)!;
        const activeMatches = client.database.getActiveMatches(tournament.id);

        const embed = new EmbedBuilder()
            .setTitle('🚀 Tournament Started!')
            .setColor('#00FF7F')
            .addFields(
                { name: 'Name', value: updatedTournament.name, inline: true },
                { name: 'Teams', value: `${fullTeams.length}`, inline: true },
                { name: 'Station', value: station.stationName, inline: true },
                { name: 'Arenas', value: `${arenaKeys.length}`, inline: true },
                { name: 'Active Matches', value: `${activeMatches.length}`, inline: true },
                { name: 'Format', value: `Double Elimination • Bo${updatedTournament.best_of}`, inline: true },
            )
            .setDescription(
                (updatedTournament.challonge_url
                    ? `[🔗 View Bracket on Challonge](${updatedTournament.challonge_url})\n`
                    : '') +
                (dropped.length > 0
                    ? `\n⚠️ Dropped for not checking in: ${dropped.map(t => `**${t.team_name}**`).join(', ')}`
                    : '')
            )
            .setTimestamp();

        await interaction.editReply({ embeds: [embed], components: [] });
    } catch (err: any) {
        await interaction.editReply(`❌ Failed to start tournament: ${err.message}`);
    }
}

// ── /tournament pause ──────────────────────────────────────────────────

async function handlePause(interaction: ChatInputCommandInteraction, client: TournamentClient): Promise<void> {
    await interaction.deferReply({ ephemeral: true });

    const tournament = await resolveTournament(interaction, client);
    if (!tournament) return;

    if (tournament.status !== 'active') {
        await interaction.editReply(`❌ Tournament is not active (current: ${tournament.status}).`);
        return;
    }

    await client.engine.pauseTournament(tournament.id);
    client.poller.stop();

    await interaction.editReply(`⏸️ **${tournament.name}** has been paused. Score polling stopped.`);
}

// ── /tournament resume ─────────────────────────────────────────────────

async function handleResume(interaction: ChatInputCommandInteraction, client: TournamentClient): Promise<void> {
    await interaction.deferReply({ ephemeral: true });

    const tournament = await resolveTournament(interaction, client);
    if (!tournament) return;

    if (tournament.status !== 'paused') {
        await interaction.editReply(`❌ Tournament is not paused (current: ${tournament.status}).`);
        return;
    }

    await client.engine.resumeTournament(tournament.id);
    client.poller.start();

    await interaction.editReply(`▶️ **${tournament.name}** has been resumed. Score polling restarted.`);
}

// ── /tournament cancel ─────────────────────────────────────────────────

async function handleCancel(interaction: ChatInputCommandInteraction, client: TournamentClient): Promise<void> {
    await interaction.deferReply({ ephemeral: true });

    const tournament = await resolveTournament(interaction, client);
    if (!tournament) return;

    // Confirmation
    const confirmRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
            .setCustomId('confirm_cancel_tournament')
            .setLabel(`Yes, cancel "${tournament.name}"`)
            .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
            .setCustomId('abort_cancel_tournament')
            .setLabel('No, keep it')
            .setStyle(ButtonStyle.Secondary),
    );

    await interaction.editReply({
        embeds: [
            new EmbedBuilder()
                .setTitle('⚠️ Cancel Tournament?')
                .setDescription(
                    `This will:\n` +
                    `• Clear all arena whitelists\n` +
                    `• Delete the Challonge bracket\n` +
                    `• Mark the tournament as cancelled\n\n` +
                    `**This cannot be undone.**`
                )
                .setColor('#E74C3C'),
        ],
        components: [confirmRow],
    });

    try {
        const btn = await interaction.channel!.awaitMessageComponent({
            componentType: ComponentType.Button,
            filter: (i: ButtonInteraction) => i.user.id === interaction.user.id,
            time: 30_000,
        }) as ButtonInteraction;

        if (btn.customId === 'abort_cancel_tournament') {
            await btn.update({
                embeds: [new EmbedBuilder().setTitle('Cancelled').setColor('#95A5A6').setDescription('Tournament cancellation aborted.')],
                components: [],
            });
            return;
        }

        await btn.update({
            embeds: [new EmbedBuilder().setTitle('⏳ Cancelling...').setColor('#FFA500')],
            components: [],
        });

        await client.engine.cancelTournament(tournament.id);
        client.poller.stop();

        await interaction.editReply({
            embeds: [
                new EmbedBuilder()
                    .setTitle('❌ Tournament Cancelled')
                    .setColor('#E74C3C')
                    .setDescription(`**${tournament.name}** has been cancelled.`)
                    .setTimestamp(),
            ],
            components: [],
        });
    } catch {
        await interaction.editReply({ components: [] });
    }
}

// ── /tournament status ─────────────────────────────────────────────────

async function handleStatus(interaction: ChatInputCommandInteraction, client: TournamentClient): Promise<void> {
    await interaction.deferReply({ ephemeral: true });

    const tournament = await resolveTournament(interaction, client);
    if (!tournament) return;

    const teams = client.database.getTeamsByTournament(tournament.id);
    const allMatches = client.database.getMatchesByTournament(tournament.id);
    const activeMatches = allMatches.filter(m => m.status === 'active');
    const completedMatches = allMatches.filter(m => m.status === 'completed');

    const embed = buildTournamentStatusEmbed(
        tournament,
        teams.length,
        activeMatches.length,
        completedMatches.length,
        allMatches.length,
    );

    if (tournament.challonge_url) {
        embed.setDescription(`[🔗 View Bracket on Challonge](${tournament.challonge_url})`);
    }

    // Add active match details
    if (activeMatches.length > 0) {
        const lines = activeMatches.map(m => {
            const t1 = m.team1_id ? client.database.getTeam(m.team1_id) : null;
            const t2 = m.team2_id ? client.database.getTeam(m.team2_id) : null;
            return `🔴 **${t1?.team_name ?? 'TBD'}** vs **${t2?.team_name ?? 'TBD'}** — ${m.arena_key ?? 'No arena'}`;
        });
        embed.addFields({ name: '🔴 Active Matches', value: lines.join('\n'), inline: false });
    }

    await interaction.editReply({ embeds: [embed] });
}

// ── /tournament list ───────────────────────────────────────────────────

async function handleList(interaction: ChatInputCommandInteraction, client: TournamentClient): Promise<void> {
    await interaction.deferReply({ ephemeral: true });

    const tournaments = client.database.getAllTournaments();

    if (tournaments.length === 0) {
        await interaction.editReply('No tournaments found. Use `/tournament create` to create one.');
        return;
    }

    const statusEmoji: Record<string, string> = {
        draft: '📝',
        registration: '📋',
        closed: '🔒',
        checkin: '📣',
        active: '🔴',
        paused: '⏸️',
        completed: '✅',
        cancelled: '❌',
    };

    const lines = tournaments.slice(0, 20).map(t => {
        const emoji = statusEmoji[t.status] ?? '❓';
        const teams = client.database.getTeamsByTournament(t.id).length;
        return `${emoji} **#${t.id}** ${t.name} — ${t.status.toUpperCase()} — ${teams} teams`;
    });

    const embed = new EmbedBuilder()
        .setTitle('📋 All Tournaments')
        .setColor('#5865F2')
        .setDescription(lines.join('\n'))
        .setTimestamp();

    await interaction.editReply({ embeds: [embed] });
}

// ── /tournament fleet-info ─────────────────────────────────────────────

async function handleFleetInfo(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply({ ephemeral: true });

    try {
        const fleets = await fetchFleets();
        const configured = findConfiguredFleet(fleets);

        const embed = new EmbedBuilder()
            .setTitle('🚢 Tournament Fleet Info')
            .setColor(configured ? '#00FF7F' : '#E74C3C')
            .setTimestamp();

        const configuredId = process.env.TOURNAMENT_FLEET_ID || '(not set)';

        if (configured) {
            const stationLines = configured.stations
                .sort((a, b) => b.playerCount - a.playerCount)
                .slice(0, 15)
                .map(s => `• **${s.stationName}** — ${s.region} • ${s.playerCount} players`);

            embed.setDescription(
                `Configured fleet: **${configured.fleetName}**\n` +
                `Fleet ID: \`${configuredId}\``
            );
            embed.addFields({
                name: `🏟️ Online Stations (${configured.stations.length})`,
                value: stationLines.join('\n') || 'None',
                inline: false,
            });
        } else {
            embed.setDescription(
                `⚠️ No online stations found for the configured fleet.\n` +
                `Fleet ID: \`${configuredId}\`\n\n` +
                `Either the fleet's stations are offline, or TOURNAMENT_FLEET_ID doesn't match a fleet visible to this API key.`
            );
        }

        const others = fleets.filter(f => f !== configured);
        if (others.length > 0) {
            const lines = others.slice(0, 15).map(f => `• ${f.fleetName} (${f.stations.length})`);
            if (others.length > 15) lines.push(`…and ${others.length - 15} more`);
            embed.addFields({
                name: `🌐 Other Visible Fleets (${others.length})`,
                value: lines.join('\n'),
                inline: false,
            });
        }

        await interaction.editReply({ embeds: [embed] });
    } catch (err: any) {
        await interaction.editReply(`❌ Failed to fetch fleet info: ${err.message}`);
    }
}

// ── /tournament cleanup ────────────────────────────────────────────────

async function handleCleanup(interaction: ChatInputCommandInteraction, client: TournamentClient): Promise<void> {
    await interaction.deferReply({ ephemeral: true });

    const tournament = await resolveTournament(interaction, client);
    if (!tournament) return;

    if (tournament.status !== 'completed' && tournament.status !== 'cancelled') {
        await interaction.editReply(`❌ **${tournament.name}** is still ${tournament.status}. Cleanup only runs on completed or cancelled tournaments.`);
        return;
    }
    if (!tournament.results_channel_id) {
        await interaction.editReply('❌ This tournament has no results channel recorded — nothing to clean up.');
        return;
    }

    try {
        const channel = await client.channels.fetch(tournament.results_channel_id) as TextChannel;
        const botId = client.user!.id;
        // CURRENT_TIMESTAMP is UTC "YYYY-MM-DD HH:MM:SS"
        const cutoff = new Date(tournament.created_at.replace(' ', 'T') + 'Z').getTime();

        let deleted = 0;
        let skippedOld = 0;
        let before: string | undefined;
        while (true) {
            const batch = await channel.messages.fetch({ limit: 100, before });
            if (batch.size === 0) break;
            before = batch.last()!.id;

            const mine = batch.filter(m =>
                m.author.id === botId && !m.pinned && m.createdTimestamp >= cutoff
            );
            if (mine.size > 0) {
                // ponytail: bulkDelete skips messages >14 days old; run cleanup soon after the event or delete manually
                const removed = await channel.bulkDelete(mine, true);
                deleted += removed.size;
                skippedOld += mine.size - removed.size;
            }
            if (batch.last()!.createdTimestamp < cutoff) break;
        }

        await interaction.editReply(
            `🧹 Deleted **${deleted}** bot message${deleted === 1 ? '' : 's'} from <#${tournament.results_channel_id}> for **${tournament.name}**.` +
            (skippedOld > 0 ? `\n⚠️ ${skippedOld} message(s) were older than 14 days and can't be bulk-deleted — remove those manually.` : '')
        );
    } catch (err: any) {
        await interaction.editReply(`❌ Cleanup failed: ${err.message}`);
    }
}

// ── Helpers ────────────────────────────────────────────────────────────

async function resolveTournament(interaction: ChatInputCommandInteraction, client: TournamentClient) {
    const tournamentId = interaction.options.getInteger('tournament');

    let tournament;
    if (tournamentId) {
        tournament = client.database.getTournament(tournamentId);
    } else {
        tournament = client.database.getActiveTournament();
        if (!tournament) {
            // Fall back to most recent draft
            const all = client.database.getAllTournaments();
            tournament = all.find(t => t.status === 'draft') ?? all[0];
        }
    }

    if (!tournament) {
        await interaction.editReply('❌ No tournament found. Specify an ID or create one with `/tournament create`.');
        return null;
    }

    return tournament;
}
