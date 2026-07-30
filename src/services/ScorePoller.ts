import { DatabaseService, TournamentRow } from './Database';
import { TournamentEngine } from './TournamentEngine';
import { fetchServerEvents, ServerEvent } from './OrionDriftApi';
import { MATCH_FORFEIT_MINUTES } from '../utils/embeds';

const POLL_INTERVAL_MS = 15_000; // 15 seconds, same cadence as ranked bot

// Grace window between detecting a round-win event and locking it in.
// If the players redo the last point, the redone round fires a fresh win
// event, which replaces the pending result and restarts the window.
// Override with RESULT_LOCK_SECONDS in .env.
// ponytail: a genuine next-round win arriving inside the window is
// indistinguishable from a redo and replaces the pending round (losing one
// round win). Rounds to 11 take well over the 120s window, so acceptable;
// recovery is /force-result. Revisit if rounds ever get shorter.
const RESULT_LOCK_DELAY_MS = (parseInt(process.env.RESULT_LOCK_SECONDS ?? '', 10) || 120) * 1000;

export class ScorePoller {
    private interval: ReturnType<typeof setInterval> | null = null;
    private readonly EVENT_TTL = 3600_000; // 1 hour
    // Matches already flagged as overdue — in-memory, so a restart re-alerts
    // once, which is fine (staff get a reminder)
    private alertedOverdue = new Set<number>();

    constructor(
        private db: DatabaseService,
        private engine: TournamentEngine,
    ) {}

    start(): void {
        if (this.interval) return;

        console.log(`[ScorePoller] Starting poll loop (${POLL_INTERVAL_MS / 1000}s interval)`);
        this.interval = setInterval(() => this.poll(), POLL_INTERVAL_MS);
    }

    stop(): void {
        if (this.interval) {
            clearInterval(this.interval);
            this.interval = null;
            console.log('[ScorePoller] Stopped');
        }
    }

    isRunning(): boolean {
        return this.interval !== null;
    }

    private async poll(): Promise<void> {
        try {
            // Find all active tournaments
            const tournaments = this.db.getAllTournaments().filter(t => t.status === 'active');

            for (const tournament of tournaments) {
                await this.pollTournament(tournament);
                await this.checkOverdueMatches(tournament);
                await this.retryPendingAssignments(tournament);
            }

            // Lock in pending results whose grace window has expired
            await this.finalizeDuePendingResults();

            // Clean up old processed events
            this.db.cleanupProcessedEvents(this.EVENT_TTL);
        } catch (err) {
            console.error('[ScorePoller] Error in poll loop:', err);
        }
    }

    private async pollTournament(tournament: TournamentRow): Promise<void> {
        if (!tournament.station_id) return;

        const activeMatches = this.db.getActiveMatches(tournament.id);
        if (activeMatches.length === 0) return;

        // Fetch server events
        const events = await fetchServerEvents(tournament.station_id);
        if (events.length === 0) return;

        for (const event of events) {
            // Only care about match win events
            const trigger = event.event_trigger?.toLowerCase() ?? '';
            if (trigger !== 'team0 match win' && trigger !== 'team1 match win') {
                continue;
            }

            const slotId = event.slot_id;
            if (!slotId) continue;

            // Build a dedup key (persisted in SQLite so it survives restarts)
            const eventKey = this.buildEventKey(event);
            if (this.db.hasProcessedEvent(eventKey)) continue;

            // Find matching active match by arena. Event slot_ids use
            // different casing than our arena keys ("1200_Full_2" vs
            // "1200_full_2"), so compare case-insensitively.
            const match = activeMatches.find(m => m.arena_key?.toLowerCase() === slotId.toLowerCase());
            if (!match) continue;

            // Stale-event guard: an event from before this match started
            // belongs to a previous match on the same arena
            if (this.isStaleEvent(event, match.started_at)) {
                this.db.markEventProcessed(eventKey);
                console.log(`[ScorePoller] Ignoring stale event on arena ${slotId} (predates match ${match.id})`);
                continue;
            }

            // Determine winner
            const winnerTeam = trigger === 'team0 match win' ? 0 : 1;
            const winnerTeamId = winnerTeam === 0 ? match.team1_id! : match.team2_id!;

            // Real score from the event when present ("0" = team0 = our
            // team1_id side, matching the winner mapping above)
            const scoresCsv = event.scores && event.scores['0'] !== undefined && event.scores['1'] !== undefined
                ? `${event.scores['0']}-${event.scores['1']}`
                : undefined;

            // Mark as processed
            this.db.markEventProcessed(eventKey);

            // Don't lock in yet — start (or restart) the grace window so a
            // redone last point can replace this result
            const existing = this.db.getPendingResult(match.id);
            const locksAt = Date.now() + RESULT_LOCK_DELAY_MS;
            this.db.upsertPendingResult(match.id, winnerTeamId, locksAt, scoresCsv);

            const changed = existing !== undefined && existing.winner_team_id !== winnerTeamId;
            console.log(
                `[ScorePoller] Pending result: arena=${slotId}, winner=team${winnerTeam} (ID: ${winnerTeamId}), ` +
                `locks in ${RESULT_LOCK_DELAY_MS / 1000}s${changed ? ' (winner CHANGED after redo)' : ''}`
            );

            if (!existing || changed) {
                try {
                    await this.engine.announcePendingResult(tournament.id, match.id, winnerTeamId, locksAt, changed);
                } catch (err) {
                    console.error('[ScorePoller] Failed to announce pending result:', err);
                }
            }
        }
    }

    /**
     * Flags matches with zero recorded rounds past the forfeit window so
     * staff can award a forfeit (the bot can't know which team no-showed).
     */
    private async checkOverdueMatches(tournament: TournamentRow): Promise<void> {
        const cutoffMs = MATCH_FORFEIT_MINUTES * 60_000;

        for (const match of this.db.getActiveMatches(tournament.id)) {
            if (this.alertedOverdue.has(match.id)) continue;
            if (match.team1_round_wins + match.team2_round_wins > 0) continue;
            if (this.db.getPendingResult(match.id)) continue;
            if (!match.started_at) continue;

            const started = Date.parse(match.started_at);
            if (isNaN(started) || Date.now() - started < cutoffMs) continue;

            this.alertedOverdue.add(match.id);
            console.log(`[ScorePoller] Match ${match.id} overdue: no rounds after ${MATCH_FORFEIT_MINUTES}m`);
            try {
                await this.engine.announceOverdueMatch(tournament.id, match.id);
            } catch (err) {
                console.error(`[ScorePoller] Failed to announce overdue match ${match.id}:`, err);
            }
        }
    }

    /**
     * Re-attempts matches that are ready but unassigned — no free arena, a
     * failed whitelist push, a player who hadn't set their Meta name yet.
     * Assignment otherwise only runs when another match completes, so late in
     * a bracket (nothing left to complete) a single failure stalls the event.
     */
    private async retryPendingAssignments(tournament: TournamentRow): Promise<void> {
        if (this.db.getPendingMatches(tournament.id).length === 0) return;

        try {
            await this.engine.assignPendingMatches(tournament.id);
        } catch (err) {
            console.error(`[ScorePoller] Retry of pending assignments failed for tournament ${tournament.id}:`, err);
        }
    }

    private async finalizeDuePendingResults(): Promise<void> {
        for (const pending of this.db.getDuePendingResults(Date.now())) {
            const match = this.db.getMatch(pending.match_id);

            // Match gone or already resolved (e.g. /force-result) — drop it
            if (!match || match.status !== 'active') {
                this.db.deletePendingResult(pending.match_id);
                continue;
            }

            this.db.deletePendingResult(pending.match_id);
            console.log(`[ScorePoller] Locking in round win for match ${match.id} (winner team ID: ${pending.winner_team_id})`);

            try {
                await this.engine.processRoundWin(
                    match.tournament_id,
                    match.id,
                    pending.winner_team_id,
                    pending.scores_csv ?? undefined,
                );
            } catch (err) {
                console.error(`[ScorePoller] Error processing round win for match ${match.id}:`, err);
            }
        }
    }

    private buildEventKey(event: ServerEvent): string {
        // idx is the API's unique event ID; fall back to slot+trigger+time
        if (event.idx !== undefined) return `evt_${event.idx}`;
        const timestamp = event.timestamp ?? event.event_id ?? '';
        return `${event.slot_id}_${event.event_trigger}_${timestamp}`;
    }

    /** True when both timestamps parse and the event predates the match start. */
    private isStaleEvent(event: ServerEvent, matchStartedAt: string | null): boolean {
        if (!event.timestamp || !matchStartedAt) return false;
        const eventTime = Date.parse(event.timestamp);
        const matchStart = Date.parse(matchStartedAt);
        if (isNaN(eventTime) || isNaN(matchStart)) return false;
        return eventTime < matchStart;
    }
}
