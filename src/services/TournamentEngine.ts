import { Client, EmbedBuilder, TextChannel } from 'discord.js';
import { DatabaseService, TournamentRow, TeamRow, MatchRow } from './Database';
import * as Challonge from './ChallongeService';
import { STAFF_ROLE_IDS } from './StaffService';
import {
    configureArenaForMatch,
    clearWhitelist,
    arenaDisplayName,
    verifyWhitelist,
    isConfigured,
} from './OrionDriftApi';
import { removeAttendeeRole } from '../utils/attendeeRole';
import {
    buildMatchFoundEmbed,
    buildMatchResultEmbed,
    buildChampionEmbed,
    buildRegistrationEmbed,
    buildRegistrationButtons,
    buildCheckInEmbed,
    buildCheckInButton,
    MATCH_FORFEIT_MINUTES,
} from '../utils/embeds';

export class TournamentEngine {
    // Assignment now retries every poll tick, so the staff warning has to be
    // once-per-match or a broken station spams the results channel every 15s.
    private warnedAssignFailures = new Set<number>();

    constructor(
        private db: DatabaseService,
        private client: Client,
    ) {}

    // ── Tournament Lifecycle ───────────────────────────────────────────

    async createTournament(name: string, bestOf: number, createdBy: string): Promise<TournamentRow> {
        // Create on Challonge
        const challonge = await Challonge.createTournament(name);

        // Create in DB
        const tournament = this.db.createTournament(name, bestOf, createdBy);
        this.db.updateTournamentChallonge(tournament.id, challonge.id, challonge.full_challonge_url);

        console.log(`[TournamentEngine] Created tournament "${name}" (ID: ${tournament.id}, Challonge: ${challonge.id})`);
        return this.db.getTournament(tournament.id)!;
    }

    async openRegistration(tournamentId: number, channel: TextChannel): Promise<void> {
        const tournament = this.db.getTournament(tournamentId);
        if (!tournament) throw new Error('Tournament not found');

        this.db.updateTournamentStatus(tournamentId, 'registration');

        const teams = this.db.getTeamsByTournament(tournamentId);
        const embed = buildRegistrationEmbed(this.db.getTournament(tournamentId)!, teams);
        const buttons = buildRegistrationButtons();

        const message = await channel.send({ embeds: [embed], components: [buttons] });
        this.db.updateTournamentRegistration(tournamentId, channel.id, message.id);

        console.log(`[TournamentEngine] Opened registration for "${tournament.name}" in #${channel.name}`);
    }

    async updateRegistrationEmbed(tournamentId: number): Promise<void> {
        const tournament = this.db.getTournament(tournamentId);
        if (!tournament?.registration_channel_id || !tournament?.registration_message_id) return;
        // Never re-render the open state over a finalized message
        if (tournament.status !== 'registration') return;

        try {
            const channel = await this.client.channels.fetch(tournament.registration_channel_id) as TextChannel;
            if (!channel) return;

            const message = await channel.messages.fetch(tournament.registration_message_id);
            if (!message) return;

            const teams = this.db.getTeamsByTournament(tournamentId);
            const embed = buildRegistrationEmbed(this.db.getTournament(tournamentId)!, teams);
            const buttons = buildRegistrationButtons();

            await message.edit({ embeds: [embed], components: [buttons] });
        } catch (err) {
            console.error('[TournamentEngine] Failed to update registration embed:', err);
        }
    }

    async closeRegistration(tournamentId: number): Promise<void> {
        const tournament = this.db.getTournament(tournamentId);
        if (!tournament) throw new Error('Tournament not found');

        // Remove incomplete teams and tell their creators — otherwise they
        // believe they're registered and find out at bracket time
        const openTeams = this.db.getOpenTeams(tournamentId);
        for (const team of openTeams) {
            this.db.deleteTeam(team.id);
            await removeAttendeeRole(this.client, team.player1_discord_id);
            await this.notifyUser(
                team.player1_discord_id,
                `⚠️ Registration for **${tournament.name}** has closed and your team **${team.team_name}** ` +
                `didn't find a partner, so it was removed from the tournament. Catch the next one!`,
            );
        }

        // 'closed' blocks further signups/withdrawals (getRegistrationTournament
        // only matches 'registration'); 'active' comes with /tournament start
        this.db.updateTournamentStatus(tournamentId, 'closed');
        await this.finalizeRegistrationMessage(tournamentId, 'closed');
        console.log(`[TournamentEngine] Closed registration for "${tournament.name}" (${openTeams.length} incomplete teams removed)`);
    }

    /**
     * Puts the public registration message into a terminal state:
     * status note in the embed, buttons removed.
     */
    async finalizeRegistrationMessage(tournamentId: number, state: 'closed' | 'live' | 'cancelled'): Promise<void> {
        const tournament = this.db.getTournament(tournamentId);
        if (!tournament?.registration_channel_id || !tournament?.registration_message_id) return;

        const notes: Record<typeof state, string> = {
            closed: '🔒 Registration is closed. The bracket starts soon!',
            live: tournament.challonge_url
                ? `🔴 The bracket is live! [Follow it on Challonge](${tournament.challonge_url})`
                : '🔴 The bracket is live!',
            cancelled: '❌ This tournament was cancelled.',
        };

        try {
            const channel = await this.client.channels.fetch(tournament.registration_channel_id) as TextChannel;
            if (!channel) return;

            const message = await channel.messages.fetch(tournament.registration_message_id);
            if (!message) return;

            const teams = this.db.getTeamsByTournament(tournamentId);
            const embed = buildRegistrationEmbed(tournament, teams, { closed: true, note: notes[state] });

            await message.edit({ embeds: [embed], components: [] });
        } catch (err) {
            console.error('[TournamentEngine] Failed to finalize registration message:', err);
        }
    }

    /**
     * Opens the pre-start check-in window. Posts its own message rather than
     * reusing the registration one, so the registration message stays in its
     * finalized state and updateRegistrationEmbed's status guard is moot.
     */
    async openCheckIn(tournamentId: number, channel: TextChannel): Promise<void> {
        const tournament = this.db.getTournament(tournamentId);
        if (!tournament) throw new Error('Tournament not found');

        // Culls partnerless teams and finalizes the registration message
        if (tournament.status === 'registration') {
            await this.closeRegistration(tournamentId);
        }

        this.db.updateTournamentStatus(tournamentId, 'checkin');

        const teams = this.db.getFullTeams(tournamentId);
        const embed = buildCheckInEmbed(this.db.getTournament(tournamentId)!, [], teams);

        // Ping in-channel: DMs alone are unreliable (many users disable them)
        const playerIds = teams.flatMap(t => [t.player1_discord_id, t.player2_discord_id].filter(Boolean) as string[]);
        const message = await channel.send({
            content: playerIds.map(id => `<@${id}>`).join(' '),
            embeds: [embed],
            components: [buildCheckInButton()],
        });
        this.db.updateTournamentCheckIn(tournamentId, channel.id, message.id);

        for (const id of playerIds) {
            await this.notifyUser(
                id,
                `📣 Check-in is open for **${tournament.name}** — head to <#${channel.id}> and hit **Check In**. ` +
                `Either teammate can do it. Teams that haven't checked in when the bracket starts are removed.`,
            );
        }

        console.log(`[TournamentEngine] Opened check-in for "${tournament.name}" (${teams.length} teams) in #${channel.name}`);
    }

    async updateCheckInEmbed(tournamentId: number): Promise<void> {
        const tournament = this.db.getTournament(tournamentId);
        if (!tournament?.checkin_channel_id || !tournament?.checkin_message_id) return;
        // Never re-render the open state over a finalized message
        if (tournament.status !== 'checkin') return;

        try {
            const channel = await this.client.channels.fetch(tournament.checkin_channel_id) as TextChannel;
            if (!channel) return;

            const message = await channel.messages.fetch(tournament.checkin_message_id);
            if (!message) return;

            const embed = buildCheckInEmbed(
                tournament,
                this.db.getCheckedInTeams(tournamentId),
                this.db.getUncheckedTeams(tournamentId),
            );
            await message.edit({ embeds: [embed], components: [buildCheckInButton()] });
        } catch (err) {
            console.error('[TournamentEngine] Failed to update check-in embed:', err);
        }
    }

    /**
     * Ends the check-in window: removes every team that never checked in and
     * tells both its members. Returns the removed teams so staff see who was
     * dropped. Call before reading getFullTeams for the bracket.
     */
    async closeCheckIn(tournamentId: number): Promise<TeamRow[]> {
        const tournament = this.db.getTournament(tournamentId);
        if (!tournament) throw new Error('Tournament not found');

        const noShows = this.db.getUncheckedTeams(tournamentId);
        for (const team of noShows) {
            this.db.deleteTeam(team.id);
            const members = [team.player1_discord_id, team.player2_discord_id].filter(Boolean) as string[];
            for (const id of members) {
                await removeAttendeeRole(this.client, id);
                await this.notifyUser(
                    id,
                    `⚠️ **${team.team_name}** didn't check in before **${tournament.name}** started, ` +
                    `so it was removed from the bracket. Talk to staff if this is wrong.`,
                );
            }
        }

        const checkedIn = this.db.getCheckedInTeams(tournamentId);
        await this.finalizeCheckInMessage(
            tournamentId,
            `🔒 Check-in is closed — **${checkedIn.length}** teams in the bracket` +
            (noShows.length > 0 ? `, **${noShows.length}** removed for not checking in.` : '.'),
        );

        console.log(`[TournamentEngine] Closed check-in for "${tournament.name}" (${noShows.length} no-shows removed)`);
        return noShows;
    }

    private async finalizeCheckInMessage(tournamentId: number, note: string): Promise<void> {
        const tournament = this.db.getTournament(tournamentId);
        if (!tournament?.checkin_channel_id || !tournament?.checkin_message_id) return;

        try {
            const channel = await this.client.channels.fetch(tournament.checkin_channel_id) as TextChannel;
            if (!channel) return;

            const message = await channel.messages.fetch(tournament.checkin_message_id);
            if (!message) return;

            const embed = buildCheckInEmbed(
                tournament,
                this.db.getCheckedInTeams(tournamentId),
                [],
                { closed: true, note },
            );
            await message.edit({ embeds: [embed], components: [] });
        } catch (err) {
            console.error('[TournamentEngine] Failed to finalize check-in message:', err);
        }
    }

    async startTournament(
        tournamentId: number,
        stationId: string,
        stationName: string,
        arenaKeys: string[],
        resultsChannel: TextChannel,
    ): Promise<void> {
        const tournament = this.db.getTournament(tournamentId);
        if (!tournament) throw new Error('Tournament not found');

        const teams = this.db.getFullTeams(tournamentId);
        if (teams.length < 2) throw new Error('Need at least 2 full teams to start');

        // Update station info
        this.db.updateTournamentStation(tournamentId, stationId, stationName, arenaKeys);
        this.db.updateTournamentResultsChannel(tournamentId, resultsChannel.id);

        // Add participants to Challonge
        const teamNames = teams.map(t => t.team_name);
        const participants = await Challonge.addParticipants(tournament.challonge_id!, teamNames);

        // Map Challonge participant IDs to teams
        for (let i = 0; i < teams.length && i < participants.length; i++) {
            this.db.setTeamChallongeId(teams[i].id, participants[i].id);
        }

        // Start the tournament on Challonge
        await Challonge.startTournament(tournament.challonge_id!);

        // Update status
        this.db.updateTournamentStatus(tournamentId, 'active');

        // Sync matches from Challonge
        await this.syncMatchesFromChallonge(tournamentId);

        // Assign first round matches to arenas
        await this.assignPendingMatches(tournamentId);

        // Registration message → "bracket live" state, buttons removed
        await this.finalizeRegistrationMessage(tournamentId, 'live');

        // Post the opening match list where everyone signed up
        await this.announceMatchups(tournamentId);

        console.log(`[TournamentEngine] Started tournament "${tournament.name}" with ${teams.length} teams on ${stationName}`);
    }

    /**
     * Posts the current matchups (team vs team, human-readable arena) to the
     * registration channel — the channel players are actually watching.
     */
    async announceMatchups(tournamentId: number): Promise<void> {
        const tournament = this.db.getTournament(tournamentId);
        if (!tournament) return;

        const channelId = tournament.registration_channel_id ?? tournament.results_channel_id;
        if (!channelId) return;

        const matches = this.db.getMatchesByTournament(tournamentId)
            .filter(m => m.status !== 'completed' && m.team1_id && m.team2_id);
        if (matches.length === 0) return;

        const lines = matches.map(m => {
            const t1 = this.db.getTeam(m.team1_id!);
            const t2 = this.db.getTeam(m.team2_id!);
            const where = m.status === 'active' && m.arena_key
                ? `🔴 **${arenaDisplayName(m.arena_key)}**`
                : '⏳ waiting for an arena';
            return `**${t1?.team_name ?? 'TBD'}** vs **${t2?.team_name ?? 'TBD'}** — ${where}`;
        });

        const embed = new EmbedBuilder()
            .setTitle(`⚔️ ${tournament.name} — Matchups`)
            .setColor('#FF6B35')
            .setDescription(lines.slice(0, 20).join('\n'))
            .setFooter({ text: 'Active matches show their arena • you\'ll be pinged when yours is ready' })
            .setTimestamp();

        if (tournament.challonge_url) {
            embed.setDescription(
                `${lines.slice(0, 20).join('\n')}\n\n[🔗 Full bracket on Challonge](${tournament.challonge_url})`
            );
        }

        try {
            const channel = await this.client.channels.fetch(channelId) as TextChannel;
            if (channel) await channel.send({ embeds: [embed] });
        } catch (err) {
            console.error('[TournamentEngine] Failed to announce matchups:', err);
        }
    }

    async pauseTournament(tournamentId: number): Promise<void> {
        this.db.updateTournamentStatus(tournamentId, 'paused');
        console.log(`[TournamentEngine] Paused tournament ${tournamentId}`);
    }

    async resumeTournament(tournamentId: number): Promise<void> {
        this.db.updateTournamentStatus(tournamentId, 'active');
        console.log(`[TournamentEngine] Resumed tournament ${tournamentId}`);
    }

    async cancelTournament(tournamentId: number): Promise<void> {
        const tournament = this.db.getTournament(tournamentId);
        if (!tournament) throw new Error('Tournament not found');

        // Clear all arena whitelists
        if (tournament.station_id) {
            const reservations = this.db.getReservationsByTournament(tournamentId);
            for (const res of reservations) {
                await clearWhitelist(tournament.station_id, tournament.station_name ?? '', [res.arena_key]);
            }
        }

        // Release all arenas
        this.db.releaseAllArenas(tournamentId);

        // Delete from Challonge
        if (tournament.challonge_id) {
            try {
                await Challonge.deleteTournament(tournament.challonge_id);
            } catch (err) {
                console.error('[TournamentEngine] Failed to delete Challonge tournament:', err);
            }
        }

        this.db.updateTournamentStatus(tournamentId, 'cancelled');
        await this.finalizeRegistrationMessage(tournamentId, 'cancelled');
        // Leaves no live check-in button behind if we cancelled mid-window
        await this.finalizeCheckInMessage(tournamentId, '❌ This tournament was cancelled.');
        console.log(`[TournamentEngine] Cancelled tournament "${tournament.name}"`);
    }

    // ── Match Management ───────────────────────────────────────────────

    async syncMatchesFromChallonge(tournamentId: number): Promise<void> {
        const tournament = this.db.getTournament(tournamentId);
        if (!tournament?.challonge_id) return;

        const challongeMatches = await Challonge.getMatches(tournament.challonge_id);

        for (const cm of challongeMatches) {
            const existing = this.db.getMatchByChallongeId(tournamentId, cm.id);
            if (existing) continue;

            // Resolve team IDs
            const team1 = cm.player1_id ? this.db.getTeamByChallongeId(tournamentId, cm.player1_id) : null;
            const team2 = cm.player2_id ? this.db.getTeamByChallongeId(tournamentId, cm.player2_id) : null;

            this.db.createMatch(
                tournamentId,
                cm.id,
                cm.round,
                team1?.id ?? null,
                team2?.id ?? null,
            );
        }
    }

    async assignPendingMatches(tournamentId: number): Promise<void> {
        const tournament = this.db.getTournament(tournamentId);
        if (!tournament?.station_id || !tournament.arena_keys) return;

        const arenaKeys: string[] = JSON.parse(tournament.arena_keys);
        const pendingMatches = this.db.getPendingMatches(tournamentId);

        for (const match of pendingMatches) {
            // Find an available arena
            const availableArena = await this.getNextAvailableArena(tournament, arenaKeys);
            if (!availableArena) {
                console.log('[TournamentEngine] No available arenas for pending matches');
                break;
            }

            await this.assignMatchToArena(match, tournament, availableArena);
        }
    }

    /**
     * Picks the first arena that is neither reserved by us nor still
     * whitelisted on the station. The whitelist check is a safety net: if a
     * match ended wrongly (or a clear failed) the arena may still have
     * players in it — assigning a new match there would kick them.
     */
    async getNextAvailableArena(tournament: TournamentRow, arenaKeys: string[]): Promise<string | null> {
        const unreserved = arenaKeys.filter(key => !this.db.getArenaReservation(key));
        if (unreserved.length === 0) return null;

        // Mock mode fakes populated whitelists, so only check for real
        if (!tournament.station_id || !isConfigured()) return unreserved[0];

        try {
            const infos = await verifyWhitelist(tournament.station_id, tournament.station_name ?? '', unreserved);
            for (const key of unreserved) {
                const info = infos.find(i => i.arenaKey === key);
                const occupied = info?.whitelistEnabled
                    && (info.team0Players.length > 0 || info.team1Players.length > 0);
                if (!occupied) return key;
                console.log(`[TournamentEngine] Skipping arena ${key} — whitelist still populated (match may be in progress)`);
            }
            return null;
        } catch (err) {
            // Can't verify — fall back to reservation-only picking rather
            // than stalling the tournament
            console.error('[TournamentEngine] Whitelist check failed, using reservations only:', err);
            return unreserved[0];
        }
    }

    async assignMatchToArena(match: MatchRow, tournament: TournamentRow, arenaKey: string): Promise<void> {
        const team1 = this.db.getTeam(match.team1_id!);
        const team2 = this.db.getTeam(match.team2_id!);
        if (!team1 || !team2) return;

        // Get Meta usernames. A member without one can't be whitelisted, and
        // silently dropping them locks that player out of their own match —
        // so hold the assignment and tell staff who to chase.
        const memberIds = (team: TeamRow) =>
            [team.player1_discord_id, team.player2_discord_id].filter(Boolean) as string[];
        const missing = [...memberIds(team1), ...memberIds(team2)]
            .filter(id => !this.db.getPlayer(id)?.meta_username);

        if (missing.length > 0) {
            console.error(`[TournamentEngine] Missing Meta name(s) for match ${match.id}: ${missing.join(', ')}`);
            await this.warnOnce(
                tournament,
                match.id,
                `⚠️ Can't start match #${match.id} (**${team1.team_name}** vs **${team2.team_name}**): ` +
                `${missing.map(id => `<@${id}>`).join(', ')} ${missing.length > 1 ? 'have' : 'has'} no Meta name on file. ` +
                `Run \`/set-name\` — the match is assigned automatically once it's set.`,
            );
            return;
        }

        const nameOf = (id: string) => this.db.getPlayer(id)!.meta_username;
        const team0Players = memberIds(team1).map(nameOf);
        const team1Players = memberIds(team2).map(nameOf);

        // Set whitelist on the arena, labeled with each team's name so the
        // dashboard shows "TEAMNAME,Player1,Player2"
        const success = await configureArenaForMatch(
            tournament.station_id!,
            arenaKey,
            team0Players,
            team1Players,
            team1.team_name,
            team2.team_name,
        );

        if (!success) {
            console.error(`[TournamentEngine] Failed to whitelist arena ${arenaKey} for match ${match.id}`);
            await this.warnOnce(
                tournament,
                match.id,
                `⚠️ Couldn't whitelist ${arenaDisplayName(arenaKey)} for **${team1.team_name}** vs **${team2.team_name}** (match ${match.id}). ` +
                `Staff: check the station/API — assignment retries automatically every 15s.`,
            );
            return;
        }

        this.warnedAssignFailures.delete(match.id);

        // Reserve arena and update match
        this.db.reserveArena(arenaKey, match.id, tournament.id);
        this.db.assignMatchArena(match.id, arenaKey);
        this.db.updateMatchStatus(match.id, 'active');

        const allPlayerIds = [
            team1.player1_discord_id,
            team1.player2_discord_id,
            team2.player1_discord_id,
            team2.player2_discord_id,
        ].filter(Boolean) as string[];

        // Post match found embed, pinging all players — DMs alone are
        // unreliable (many users have server DMs disabled)
        if (tournament.results_channel_id) {
            try {
                const channel = await this.client.channels.fetch(tournament.results_channel_id) as TextChannel;
                if (channel) {
                    // The grand final plays 2 rounds longer than the rest of the
                    // bracket (see roundsToWin) — show players the format they're
                    // actually playing, not just the tournament's base best-of.
                    const matchBestOf = this.roundsToWin(tournament, match) * 2 - 1;
                    const embed = buildMatchFoundEmbed(
                        match.id,
                        team1,
                        team2,
                        arenaKey,
                        team0Players,
                        team1Players,
                        matchBestOf,
                    );
                    await channel.send({
                        content: allPlayerIds.map(id => `<@${id}>`).join(' '),
                        embeds: [embed],
                    });
                }
            } catch (err) {
                console.error('[TournamentEngine] Failed to post match found embed:', err);
            }
        }

        // DM all players as a secondary notification
        for (const discordId of allPlayerIds) {
            await this.notifyUser(
                discordId,
                `⚔️ **Your match is ready!**\n\n` +
                `**${team1.team_name}** vs **${team2.team_name}**\n` +
                `Arena: **${arenaDisplayName(arenaKey)}**\n\n` +
                `Head to the arena — the bot will detect the result automatically!\n` +
                `⏰ If no round is recorded within ${MATCH_FORFEIT_MINUTES} minutes, staff may award a forfeit.`,
            );
        }

        console.log(`[TournamentEngine] Assigned match ${match.id} (${team1.team_name} vs ${team2.team_name}) to arena ${arenaKey}`);
    }

    /** Staff warning that repeats every retry tick unless we gate it. */
    private async warnOnce(tournament: TournamentRow, matchId: number, content: string): Promise<void> {
        if (this.warnedAssignFailures.has(matchId)) return;
        this.warnedAssignFailures.add(matchId);
        await this.postToResultsChannel(tournament, content);
    }

    private async postToResultsChannel(tournament: TournamentRow, content: string): Promise<void> {
        if (!tournament.results_channel_id) return;
        try {
            const channel = await this.client.channels.fetch(tournament.results_channel_id) as TextChannel;
            await channel?.send({ content });
        } catch (err) {
            console.error('[TournamentEngine] Failed to post to results channel:', err);
        }
    }

    /**
     * Re-pushes the arena whitelist for the player's active match (if any) —
     * used when a player fixes their Meta name mid-match so the corrected
     * name actually reaches the arena. Returns the arena key, or null if the
     * player has no active assigned match / the push failed.
     */
    async rewhitelistPlayerMatch(discordId: string): Promise<string | null> {
        const match = this.db.getMatchesByPlayer(discordId)
            .find(m => m.status === 'active' && m.arena_key);
        if (!match) return null;

        const tournament = this.db.getTournament(match.tournament_id);
        const team1 = this.db.getTeam(match.team1_id!);
        const team2 = this.db.getTeam(match.team2_id!);
        if (!tournament?.station_id || !team1 || !team2) return null;

        const names = (team: TeamRow) =>
            [team.player1_discord_id, team.player2_discord_id]
                .filter(Boolean)
                .map(id => this.db.getPlayer(id!)?.meta_username)
                .filter(Boolean) as string[];

        const success = await configureArenaForMatch(
            tournament.station_id,
            match.arena_key!,
            names(team1),
            names(team2),
            team1.team_name,
            team2.team_name,
        );
        return success ? match.arena_key : null;
    }

    // ── Score Processing ───────────────────────────────────────────────

    /**
     * Announces a provisionally detected result with a lock-in countdown.
     * A redone last point fires a new win event that replaces this result.
     */
    async announcePendingResult(
        tournamentId: number,
        matchId: number,
        winnerTeamId: number,
        locksAtMs: number,
        changed: boolean,
    ): Promise<void> {
        const tournament = this.db.getTournament(tournamentId);
        const match = this.db.getMatch(matchId);
        if (!tournament?.results_channel_id || !match) return;

        const winner = this.db.getTeam(winnerTeamId);
        const loserTeamId = match.team1_id === winnerTeamId ? match.team2_id : match.team1_id;
        const loser = loserTeamId ? this.db.getTeam(loserTeamId) : undefined;
        const locksAtSec = Math.round(locksAtMs / 1000);

        const embed = new EmbedBuilder()
            .setTitle(changed ? '🔄 Round Result Changed (redo detected)' : '⏳ Round Win Detected')
            .setColor(changed ? '#FFA500' : '#F1C40F')
            .setDescription(
                `**${winner?.team_name ?? '?'}** takes a round from **${loser?.team_name ?? '?'}**\n\n` +
                `Counts toward the series <t:${locksAtSec}:R>. If the last point is being redone, ` +
                `the new result will replace this one automatically.`
            )
            .addFields({ name: '🆔 Match', value: `#${matchId}`, inline: true })
            .setTimestamp();

        try {
            const channel = await this.client.channels.fetch(tournament.results_channel_id) as TextChannel;
            if (channel) await channel.send({ embeds: [embed] });
        } catch (err) {
            console.error('[TournamentEngine] Failed to announce pending result:', err);
        }
    }

    /**
     * Staff alert for a match with no recorded rounds inside the forfeit
     * window. The bot can't tell which team no-showed, so awarding the
     * forfeit stays a staff call via /force-result.
     */
    async announceOverdueMatch(tournamentId: number, matchId: number): Promise<void> {
        const tournament = this.db.getTournament(tournamentId);
        const match = this.db.getMatch(matchId);
        if (!tournament || !match) return;

        const team1 = match.team1_id ? this.db.getTeam(match.team1_id) : undefined;
        const team2 = match.team2_id ? this.db.getTeam(match.team2_id) : undefined;
        const staffPing = STAFF_ROLE_IDS.map(id => `<@&${id}>`).join(' ');
        await this.postToResultsChannel(
            tournament,
            `${staffPing} ⏰ **Match #${matchId}** (**${team1?.team_name ?? '?'}** vs **${team2?.team_name ?? '?'}**` +
            (match.arena_key ? `, ${arenaDisplayName(match.arena_key)}` : '') +
            `) has no recorded round after ${MATCH_FORFEIT_MINUTES} minutes. ` +
            `Staff: per the forfeit rule, award the match with \`/force-result\`.`,
        );
    }

    /**
     * Rounds a team must win to take a match. The grand final is played one
     * step longer than the rest of the bracket (Bo3 → Bo5). Challonge numbers
     * winners-bracket rounds 1..n and losers -1..-n, so the grand final (and
     * its reset) sit on the highest positive round. A single-round bracket has
     * no final to promote — that's /test-match, which stays as short as asked.
     */
    roundsToWin(tournament: TournamentRow, match: MatchRow): number {
        const rounds = new Set(this.db.getMatchesByTournament(tournament.id).map(m => m.round));
        const isFinal = rounds.size > 1 && match.round === Math.max(...rounds);
        return Math.ceil((tournament.best_of + (isFinal ? 2 : 0)) / 2);
    }

    /**
     * Handles one locked-in round win (the in-game "match win" event fires
     * per round — first to 11, win by 2, cap 21). Completes the bracket
     * match only once a team reaches the required round count; until then
     * the arena whitelist is left untouched so players aren't kicked
     * mid-series.
     */
    async processRoundWin(
        tournamentId: number,
        matchId: number,
        winnerTeamId: number,
        roundScoreCsv?: string,
    ): Promise<void> {
        const tournament = this.db.getTournament(tournamentId);
        const match = this.db.getMatch(matchId);
        if (!tournament || !match) return;

        const side = match.team1_id === winnerTeamId ? 1 : 2;
        const updated = this.db.addRoundWin(matchId, side);
        const needed = this.roundsToWin(tournament, match);
        const seriesCsv = `${updated.team1_round_wins}-${updated.team2_round_wins}`;

        if (Math.max(updated.team1_round_wins, updated.team2_round_wins) >= needed) {
            await this.processMatchResult(tournamentId, matchId, winnerTeamId, seriesCsv);
            return;
        }

        const winner = this.db.getTeam(winnerTeamId);
        console.log(`[TournamentEngine] Match ${matchId}: round to team ${winnerTeamId}, series ${seriesCsv} (first to ${needed})`);
        await this.postToResultsChannel(
            tournament,
            `🎯 #${matchId}: round to **${winner?.team_name ?? '?'}**${roundScoreCsv ? ` (${roundScoreCsv})` : ''} — ` +
            `series **${seriesCsv}**, first to ${needed}.`,
        );
    }

    async processMatchResult(
        tournamentId: number,
        matchId: number,
        winnerTeamId: number,
        scoresCsv: string,
    ): Promise<void> {
        const tournament = this.db.getTournament(tournamentId);
        const match = this.db.getMatch(matchId);
        if (!tournament || !match) return;

        const winnerTeam = this.db.getTeam(winnerTeamId)!;
        const loserTeamId = match.team1_id === winnerTeamId ? match.team2_id! : match.team1_id!;
        const loserTeam = this.db.getTeam(loserTeamId)!;

        // Update match in DB
        this.db.updateMatchResult(matchId, winnerTeamId, scoresCsv);

        // Clear arena whitelist — but only if the arena is still reserved to
        // THIS match. Re-resolving an older match (e.g. /force-result repairing
        // a bad result) must not kick the players out of whatever match is
        // running on that arena now.
        if (match.arena_key && tournament.station_id) {
            const reservation = this.db.getArenaReservation(match.arena_key);
            if (!reservation || reservation.match_id === matchId) {
                await clearWhitelist(tournament.station_id, tournament.station_name ?? '', [match.arena_key]);
                this.db.releaseArena(match.arena_key);
            } else {
                console.log(
                    `[TournamentEngine] Not clearing ${match.arena_key} for match ${matchId} — ` +
                    `it is now in use by match ${reservation.match_id}`
                );
            }
        }

        // Report to Challonge
        if (tournament.challonge_id && match.challonge_match_id && winnerTeam.challonge_participant_id) {
            try {
                await Challonge.reportMatchResult(
                    tournament.challonge_id,
                    match.challonge_match_id,
                    winnerTeam.challonge_participant_id,
                    scoresCsv,
                );
            } catch (err) {
                console.error('[TournamentEngine] Failed to report to Challonge:', err);
            }
        }

        // Post result embed
        if (tournament.results_channel_id) {
            try {
                const channel = await this.client.channels.fetch(tournament.results_channel_id) as TextChannel;
                if (channel) {
                    const embed = buildMatchResultEmbed(winnerTeam, loserTeam, scoresCsv, match.arena_key ?? '', matchId);
                    await channel.send({ embeds: [embed] });
                }
            } catch (err) {
                console.error('[TournamentEngine] Failed to post result embed:', err);
            }
        }

        console.log(`[TournamentEngine] Match ${matchId} complete: ${winnerTeam.team_name} defeats ${loserTeam.team_name} (${scoresCsv})`);

        // Sync new matches from Challonge (bracket advancement creates new open matches)
        await this.syncMatchesFromChallonge(tournamentId);

        // Check if tournament is complete
        const allMatches = await Challonge.getMatches(tournament.challonge_id!);
        const openMatches = allMatches.filter(m => m.state === 'open' || m.state === 'pending');

        // Bring local matches in line with Challonge — normally just filling in
        // newly resolved teams, but after a staff override it also rolls back
        // matches the old (wrong) result had advanced.
        await this.resyncBracketState(tournamentId, allMatches);

        if (openMatches.length === 0) {
            // Tournament complete!
            await this.completeTournament(tournamentId);
        } else {
            // Assign any newly available matches to arenas
            await this.assignPendingMatches(tournamentId);
        }
    }

    /**
     * Mirrors Challonge's view of every unfinished match onto the local rows.
     * Two cases matter:
     *  - teams resolved (or changed): update them, and tear down the arena if
     *    the match was already running with the old pairing
     *  - a local match is 'completed' but Challonge reopened it (staff override
     *    upstream): reset it so it gets played again
     */
    private async resyncBracketState(tournamentId: number, challongeMatches: Challonge.ChallongeMatch[]): Promise<void> {
        for (const cm of challongeMatches) {
            if (cm.state === 'complete') continue;

            const local = this.db.getMatchByChallongeId(tournamentId, cm.id);
            if (!local) continue;

            const t1 = cm.player1_id ? this.db.getTeamByChallongeId(tournamentId, cm.player1_id)?.id ?? null : null;
            const t2 = cm.player2_id ? this.db.getTeamByChallongeId(tournamentId, cm.player2_id)?.id ?? null : null;
            const teamsChanged = t1 !== local.team1_id || t2 !== local.team2_id;

            if (!teamsChanged && local.status !== 'completed') continue;

            if (local.status !== 'pending') {
                // Covers both an active match on a stale pairing and a match
                // Challonge rolled back — either way it must be replayed.
                await this.unassignMatch(local, tournamentId);
            }
            if (teamsChanged) {
                this.db.updateMatchTeams(local.id, t1, t2);
                console.log(`[TournamentEngine] Match ${local.id} re-synced from Challonge (teams ${local.team1_id}/${local.team2_id} → ${t1}/${t2})`);
            }
        }
    }

    /**
     * Sends a match back to the pending pool: clears its arena whitelist (only
     * if it still owns the reservation), wipes the result and round wins.
     */
    private async unassignMatch(match: MatchRow, tournamentId: number): Promise<void> {
        const tournament = this.db.getTournament(tournamentId);

        if (match.arena_key && tournament?.station_id) {
            const reservation = this.db.getArenaReservation(match.arena_key);
            if (!reservation || reservation.match_id === match.id) {
                await clearWhitelist(tournament.station_id, tournament.station_name ?? '', [match.arena_key]);
                this.db.releaseArena(match.arena_key);
            }
        }

        this.db.deletePendingResult(match.id);
        this.db.resetMatch(match.id);
        this.warnedAssignFailures.delete(match.id);
        console.log(`[TournamentEngine] Match ${match.id} rolled back to pending`);
    }

    async completeTournament(tournamentId: number): Promise<void> {
        const tournament = this.db.getTournament(tournamentId);
        if (!tournament) return;

        // Finalize on Challonge
        if (tournament.challonge_id) {
            try {
                await Challonge.finalizeTournament(tournament.challonge_id);
            } catch (err) {
                console.error('[TournamentEngine] Failed to finalize on Challonge:', err);
            }
        }

        this.db.updateTournamentStatus(tournamentId, 'completed');

        // Try to determine champion from Challonge standings
        if (tournament.results_channel_id) {
            try {
                const participants = await Challonge.getParticipants(tournament.challonge_id!);
                const champion = participants.find(p => p.final_rank === 1);
                const runnerUp = participants.find(p => p.final_rank === 2);

                const teams = this.db.getTeamsByTournament(tournamentId);
                const championTeam = champion ? teams.find(t => t.challonge_participant_id === champion.id) : teams[0];
                const runnerUpTeam = runnerUp ? teams.find(t => t.challonge_participant_id === runnerUp.id) : undefined;

                if (championTeam) {
                    const channel = await this.client.channels.fetch(tournament.results_channel_id) as TextChannel;
                    if (channel) {
                        const embed = buildChampionEmbed(
                            this.db.getTournament(tournamentId)!,
                            championTeam,
                            runnerUpTeam,
                        );
                        await channel.send({ embeds: [embed] });
                    }
                }
            } catch (err) {
                console.error('[TournamentEngine] Failed to post champion embed:', err);
            }
        }

        // Release all arenas
        this.db.releaseAllArenas(tournamentId);

        // Clear all whitelists
        if (tournament.station_id && tournament.arena_keys) {
            const arenaKeys: string[] = JSON.parse(tournament.arena_keys);
            await clearWhitelist(tournament.station_id, tournament.station_name ?? '', arenaKeys);
        }

        console.log(`[TournamentEngine] Tournament "${tournament.name}" completed!`);
    }

    private async notifyUser(discordId: string, message: string): Promise<void> {
        try {
            const user = await this.client.users.fetch(discordId);
            await user.send(message);
        } catch (err) {
            console.error(`[TournamentEngine] Failed to DM ${discordId}:`, err);
        }
    }

    // ── Force Result (Staff Override) ──────────────────────────────────

    async forceResult(matchId: number, winnerTeamId: number, scoreOverride?: string): Promise<void> {
        const match = this.db.getMatch(matchId);
        if (!match) throw new Error('Match not found');

        // Staff override wins immediately — discard any pending auto-result
        this.db.deletePendingResult(matchId);

        // Overriding an already-completed match: Challonge won't accept a new
        // winner until the match (and, if the bracket finished, the tournament)
        // is reopened. That also rolls back everything the old result advanced,
        // which resyncBracketState then mirrors locally.
        if (match.status === 'completed') {
            const tournament = this.db.getTournament(match.tournament_id);
            if (tournament?.status === 'completed') {
                if (tournament.challonge_id) {
                    await Challonge.reopenTournament(tournament.challonge_id);
                }
                this.db.updateTournamentStatus(tournament.id, 'active');
            }
            if (tournament?.challonge_id && match.challonge_match_id) {
                await Challonge.reopenMatch(tournament.challonge_id, match.challonge_match_id);
            }
        }

        // Report the rounds actually played, but never a score that
        // contradicts the winner staff just declared
        const winnerIsTeam1 = winnerTeamId === match.team1_id;
        const hi = Math.max(match.team1_round_wins, match.team2_round_wins);
        const lo = Math.min(match.team1_round_wins, match.team2_round_wins);
        const scoresCsv = scoreOverride
            ?? (hi > lo
                ? (winnerIsTeam1 ? `${hi}-${lo}` : `${lo}-${hi}`)
                : (winnerIsTeam1 ? '1-0' : '0-1'));

        await this.processMatchResult(match.tournament_id, matchId, winnerTeamId, scoresCsv);
    }
}
