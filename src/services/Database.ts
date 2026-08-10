import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';

const DB_DIR = path.join(__dirname, '../../data');
const DB_PATH = path.join(DB_DIR, 'tournament.db');

export interface PlayerRow {
    discord_id: string;
    meta_username: string;
    registered_at: string;
}

export interface TournamentRow {
    id: number;
    name: string;
    status: string; // draft | registration | closed | checkin | active | paused | completed | cancelled
    challonge_id: number | null;
    challonge_url: string | null;
    station_id: string | null;
    station_name: string | null;
    best_of: number;
    arena_keys: string | null; // JSON array
    registration_channel_id: string | null;
    registration_message_id: string | null;
    checkin_channel_id: string | null;
    checkin_message_id: string | null;
    results_channel_id: string | null;
    created_by: string;
    created_at: string;
    started_at: string | null;
    completed_at: string | null;
}

export interface TeamRow {
    id: number;
    tournament_id: number;
    team_name: string;
    player1_discord_id: string;
    player2_discord_id: string | null;
    challonge_participant_id: number | null;
    seed: number | null;
    checked_in_at: string | null;
    registered_at: string;
}

export interface MatchRow {
    id: number;
    tournament_id: number;
    challonge_match_id: number | null;
    round: number;
    team1_id: number | null;
    team2_id: number | null;
    arena_key: string | null;
    winner_team_id: number | null;
    status: string; // pending | active | completed
    scores_csv: string | null;
    team1_round_wins: number;
    team2_round_wins: number;
    started_at: string | null;
    completed_at: string | null;
}

export interface PendingResultRow {
    match_id: number;
    winner_team_id: number;
    locks_at: number;    // epoch ms when the result finalizes
    detected_at: number; // epoch ms of the latest win event
    scores_csv: string | null; // real score from the win event, e.g. "11-6"
}

export interface BlacklistRow {
    discord_id: string;
    reason: string | null;
    added_by: string;
    added_at: string;
}

export interface ArenaReservationRow {
    arena_key: string;
    match_id: number;
    tournament_id: number;
    reserved_at: string;
}

export interface LeaveTeamResult {
    outcome: 'deleted' | 'promoted' | 'removed' | 'noop';
    remainingPartnerId?: string;
}

export class DatabaseService {
    public db: Database.Database;

    constructor(dbPath: string = DB_PATH) {
        const dir = path.dirname(dbPath);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        this.db = new Database(dbPath);
        this.db.pragma('journal_mode = WAL');
        this.db.pragma('foreign_keys = ON');
        this.initDatabase();
    }

    private initDatabase(): void {
        this.db.exec(`
            CREATE TABLE IF NOT EXISTS players (
                discord_id TEXT PRIMARY KEY,
                meta_username TEXT NOT NULL,
                registered_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        `);

        this.db.exec(`
            CREATE TABLE IF NOT EXISTS tournaments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'draft',
                challonge_id INTEGER,
                challonge_url TEXT,
                station_id TEXT,
                station_name TEXT,
                best_of INTEGER NOT NULL DEFAULT 3,
                arena_keys TEXT,
                registration_channel_id TEXT,
                registration_message_id TEXT,
                checkin_channel_id TEXT,
                checkin_message_id TEXT,
                results_channel_id TEXT,
                created_by TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                started_at TIMESTAMP,
                completed_at TIMESTAMP
            )
        `);

        this.db.exec(`
            CREATE TABLE IF NOT EXISTS teams (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                tournament_id INTEGER NOT NULL,
                team_name TEXT NOT NULL,
                player1_discord_id TEXT NOT NULL,
                player2_discord_id TEXT,
                challonge_participant_id INTEGER,
                seed INTEGER,
                checked_in_at TIMESTAMP,
                registered_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (tournament_id) REFERENCES tournaments(id),
                FOREIGN KEY (player1_discord_id) REFERENCES players(discord_id),
                FOREIGN KEY (player2_discord_id) REFERENCES players(discord_id)
            )
        `);

        this.db.exec(`
            CREATE TABLE IF NOT EXISTS matches (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                tournament_id INTEGER NOT NULL,
                challonge_match_id INTEGER,
                round INTEGER NOT NULL DEFAULT 0,
                team1_id INTEGER,
                team2_id INTEGER,
                arena_key TEXT,
                winner_team_id INTEGER,
                status TEXT NOT NULL DEFAULT 'pending',
                scores_csv TEXT,
                team1_round_wins INTEGER NOT NULL DEFAULT 0,
                team2_round_wins INTEGER NOT NULL DEFAULT 0,
                started_at TIMESTAMP,
                completed_at TIMESTAMP,
                FOREIGN KEY (tournament_id) REFERENCES tournaments(id),
                FOREIGN KEY (team1_id) REFERENCES teams(id),
                FOREIGN KEY (team2_id) REFERENCES teams(id),
                FOREIGN KEY (winner_team_id) REFERENCES teams(id)
            )
        `);

        this.db.exec(`
            CREATE TABLE IF NOT EXISTS arena_reservations (
                arena_key TEXT PRIMARY KEY,
                match_id INTEGER NOT NULL,
                tournament_id INTEGER NOT NULL,
                reserved_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (match_id) REFERENCES matches(id),
                FOREIGN KEY (tournament_id) REFERENCES tournaments(id)
            )
        `);

        this.db.exec(`
            CREATE TABLE IF NOT EXISTS blacklist (
                discord_id TEXT PRIMARY KEY,
                reason TEXT,
                added_by TEXT NOT NULL,
                added_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        `);

        this.db.exec(`
            CREATE TABLE IF NOT EXISTS processed_events (
                event_key TEXT PRIMARY KEY,
                processed_at INTEGER NOT NULL
            )
        `);

        this.db.exec(`
            CREATE TABLE IF NOT EXISTS pending_results (
                match_id INTEGER PRIMARY KEY,
                winner_team_id INTEGER NOT NULL,
                locks_at INTEGER NOT NULL,
                detected_at INTEGER NOT NULL,
                scores_csv TEXT,
                FOREIGN KEY (match_id) REFERENCES matches(id)
            )
        `);

        // Migration for DBs created before scores_csv existed
        try {
            this.db.exec('ALTER TABLE pending_results ADD COLUMN scores_csv TEXT');
        } catch {
            // column already exists
        }

        // Migration for DBs created before round-win tracking existed
        for (const side of [1, 2]) {
            try {
                this.db.exec(`ALTER TABLE matches ADD COLUMN team${side}_round_wins INTEGER NOT NULL DEFAULT 0`);
            } catch {
                // column already exists
            }
        }

        // Migration for DBs created before check-in existed. All nullable:
        // SQLite rejects NOT NULL and CURRENT_TIMESTAMP defaults on ADD COLUMN.
        for (const stmt of [
            'ALTER TABLE teams ADD COLUMN checked_in_at TIMESTAMP',
            'ALTER TABLE tournaments ADD COLUMN checkin_channel_id TEXT',
            'ALTER TABLE tournaments ADD COLUMN checkin_message_id TEXT',
        ]) {
            try {
                this.db.exec(stmt);
            } catch {
                // column already exists
            }
        }
    }

    // ── Player Operations ──────────────────────────────────────────────

    getPlayer(discordId: string): PlayerRow | undefined {
        return this.db.prepare('SELECT * FROM players WHERE discord_id = ?').get(discordId) as PlayerRow | undefined;
    }

    setPlayer(discordId: string, metaUsername: string): PlayerRow {
        this.db.prepare(`
            INSERT INTO players (discord_id, meta_username)
            VALUES (?, ?)
            ON CONFLICT(discord_id) DO UPDATE SET meta_username = excluded.meta_username, registered_at = CURRENT_TIMESTAMP
        `).run(discordId, metaUsername);
        return this.getPlayer(discordId)!;
    }

    getAllPlayers(): PlayerRow[] {
        return this.db.prepare('SELECT * FROM players ORDER BY meta_username').all() as PlayerRow[];
    }

    // ── Blacklist Operations (staff-only tournament ban) ───────────────

    isBlacklisted(discordId: string): boolean {
        return this.db.prepare('SELECT 1 FROM blacklist WHERE discord_id = ?').get(discordId) !== undefined;
    }

    getBlacklistEntry(discordId: string): BlacklistRow | undefined {
        return this.db.prepare('SELECT * FROM blacklist WHERE discord_id = ?').get(discordId) as BlacklistRow | undefined;
    }

    addToBlacklist(discordId: string, reason: string | null, addedBy: string): void {
        this.db.prepare(`
            INSERT INTO blacklist (discord_id, reason, added_by)
            VALUES (?, ?, ?)
            ON CONFLICT(discord_id) DO UPDATE SET reason = excluded.reason, added_by = excluded.added_by, added_at = CURRENT_TIMESTAMP
        `).run(discordId, reason, addedBy);
    }

    /** Returns false if the user wasn't blacklisted to begin with. */
    removeFromBlacklist(discordId: string): boolean {
        return this.db.prepare('DELETE FROM blacklist WHERE discord_id = ?').run(discordId).changes > 0;
    }

    getBlacklist(): BlacklistRow[] {
        return this.db.prepare('SELECT * FROM blacklist ORDER BY added_at DESC').all() as BlacklistRow[];
    }

    // ── Tournament Operations ──────────────────────────────────────────

    createTournament(name: string, bestOf: number, createdBy: string): TournamentRow {
        const result = this.db.prepare(`
            INSERT INTO tournaments (name, best_of, created_by)
            VALUES (?, ?, ?)
        `).run(name, bestOf, createdBy);
        return this.getTournament(Number(result.lastInsertRowid))!;
    }

    getTournament(id: number): TournamentRow | undefined {
        return this.db.prepare('SELECT * FROM tournaments WHERE id = ?').get(id) as TournamentRow | undefined;
    }

    getActiveTournament(): TournamentRow | undefined {
        return this.db.prepare(
            "SELECT * FROM tournaments WHERE status IN ('registration', 'closed', 'checkin', 'active', 'paused') ORDER BY id DESC LIMIT 1"
        ).get() as TournamentRow | undefined;
    }

    getRegistrationTournament(): TournamentRow | undefined {
        return this.db.prepare(
            "SELECT * FROM tournaments WHERE status = 'registration' ORDER BY id DESC LIMIT 1"
        ).get() as TournamentRow | undefined;
    }

    getCheckInTournament(): TournamentRow | undefined {
        return this.db.prepare(
            "SELECT * FROM tournaments WHERE status = 'checkin' ORDER BY id DESC LIMIT 1"
        ).get() as TournamentRow | undefined;
    }

    getAllTournaments(): TournamentRow[] {
        return this.db.prepare('SELECT * FROM tournaments ORDER BY id DESC').all() as TournamentRow[];
    }

    updateTournamentStatus(id: number, status: string): void {
        const updates: Record<string, any> = { status };
        if (status === 'active') updates.started_at = new Date().toISOString();
        if (status === 'completed' || status === 'cancelled') updates.completed_at = new Date().toISOString();

        const setClauses = Object.keys(updates).map(k => `${k} = ?`).join(', ');
        this.db.prepare(`UPDATE tournaments SET ${setClauses} WHERE id = ?`).run(...Object.values(updates), id);
    }

    updateTournamentChallonge(id: number, challongeId: number, challongeUrl: string): void {
        this.db.prepare('UPDATE tournaments SET challonge_id = ?, challonge_url = ? WHERE id = ?')
            .run(challongeId, challongeUrl, id);
    }

    updateTournamentStation(id: number, stationId: string, stationName: string, arenaKeys: string[]): void {
        this.db.prepare('UPDATE tournaments SET station_id = ?, station_name = ?, arena_keys = ? WHERE id = ?')
            .run(stationId, stationName, JSON.stringify(arenaKeys), id);
    }

    updateTournamentRegistration(id: number, channelId: string, messageId: string): void {
        this.db.prepare('UPDATE tournaments SET registration_channel_id = ?, registration_message_id = ? WHERE id = ?')
            .run(channelId, messageId, id);
    }

    updateTournamentCheckIn(id: number, channelId: string, messageId: string): void {
        this.db.prepare('UPDATE tournaments SET checkin_channel_id = ?, checkin_message_id = ? WHERE id = ?')
            .run(channelId, messageId, id);
    }

    updateTournamentResultsChannel(id: number, channelId: string): void {
        this.db.prepare('UPDATE tournaments SET results_channel_id = ? WHERE id = ?').run(channelId, id);
    }

    // ── Team Operations ────────────────────────────────────────────────

    createTeam(tournamentId: number, teamName: string, player1DiscordId: string): TeamRow {
        const result = this.db.prepare(`
            INSERT INTO teams (tournament_id, team_name, player1_discord_id)
            VALUES (?, ?, ?)
        `).run(tournamentId, teamName, player1DiscordId);
        return this.getTeam(Number(result.lastInsertRowid))!;
    }

    getTeam(id: number): TeamRow | undefined {
        return this.db.prepare('SELECT * FROM teams WHERE id = ?').get(id) as TeamRow | undefined;
    }

    getTeamByPlayer(tournamentId: number, discordId: string): TeamRow | undefined {
        return this.db.prepare(
            'SELECT * FROM teams WHERE tournament_id = ? AND (player1_discord_id = ? OR player2_discord_id = ?)'
        ).get(tournamentId, discordId, discordId) as TeamRow | undefined;
    }

    getTeamsByTournament(tournamentId: number): TeamRow[] {
        return this.db.prepare('SELECT * FROM teams WHERE tournament_id = ? ORDER BY registered_at')
            .all(tournamentId) as TeamRow[];
    }

    getFullTeams(tournamentId: number): TeamRow[] {
        return this.db.prepare(
            'SELECT * FROM teams WHERE tournament_id = ? AND player2_discord_id IS NOT NULL ORDER BY registered_at'
        ).all(tournamentId) as TeamRow[];
    }

    getOpenTeams(tournamentId: number): TeamRow[] {
        return this.db.prepare(
            'SELECT * FROM teams WHERE tournament_id = ? AND player2_discord_id IS NULL ORDER BY registered_at'
        ).all(tournamentId) as TeamRow[];
    }

    getCheckedInTeams(tournamentId: number): TeamRow[] {
        return this.db.prepare(
            'SELECT * FROM teams WHERE tournament_id = ? AND player2_discord_id IS NOT NULL AND checked_in_at IS NOT NULL ORDER BY checked_in_at'
        ).all(tournamentId) as TeamRow[];
    }

    getUncheckedTeams(tournamentId: number): TeamRow[] {
        return this.db.prepare(
            'SELECT * FROM teams WHERE tournament_id = ? AND player2_discord_id IS NOT NULL AND checked_in_at IS NULL ORDER BY registered_at'
        ).all(tournamentId) as TeamRow[];
    }

    /** First check-in wins — a second press (or the partner's) leaves the time alone. */
    checkInTeam(teamId: number): boolean {
        const result = this.db.prepare(
            'UPDATE teams SET checked_in_at = ? WHERE id = ? AND checked_in_at IS NULL'
        ).run(new Date().toISOString(), teamId);
        return result.changes > 0;
    }

    /** Atomically claims the open slot. Returns false if the team was already full (or gone). */
    joinTeam(teamId: number, player2DiscordId: string): boolean {
        const result = this.db.prepare(
            'UPDATE teams SET player2_discord_id = ? WHERE id = ? AND player2_discord_id IS NULL'
        ).run(player2DiscordId, teamId);
        return result.changes > 0;
    }

    leaveTeam(teamId: number, discordId: string): LeaveTeamResult {
        const team = this.getTeam(teamId);
        if (!team) return { outcome: 'noop' };

        if (team.player1_discord_id === discordId && !team.player2_discord_id) {
            // Solo creator leaving = delete team
            this.db.prepare('DELETE FROM teams WHERE id = ?').run(teamId);
            return { outcome: 'deleted' };
        } else if (team.player1_discord_id === discordId && team.player2_discord_id) {
            // Leader leaving, promote player2
            this.db.prepare('UPDATE teams SET player1_discord_id = ?, player2_discord_id = NULL WHERE id = ?')
                .run(team.player2_discord_id, teamId);
            return { outcome: 'promoted', remainingPartnerId: team.player2_discord_id };
        } else if (team.player2_discord_id === discordId) {
            // Member leaving
            this.db.prepare('UPDATE teams SET player2_discord_id = NULL WHERE id = ?').run(teamId);
            return { outcome: 'removed', remainingPartnerId: team.player1_discord_id };
        }

        return { outcome: 'noop' };
    }

    deleteTeam(teamId: number): void {
        this.db.prepare('DELETE FROM teams WHERE id = ?').run(teamId);
    }

    setTeamChallongeId(teamId: number, challongeParticipantId: number): void {
        this.db.prepare('UPDATE teams SET challonge_participant_id = ? WHERE id = ?')
            .run(challongeParticipantId, teamId);
    }

    getTeamByChallongeId(tournamentId: number, challongeParticipantId: number): TeamRow | undefined {
        return this.db.prepare(
            'SELECT * FROM teams WHERE tournament_id = ? AND challonge_participant_id = ?'
        ).get(tournamentId, challongeParticipantId) as TeamRow | undefined;
    }

    // ── Match Operations ───────────────────────────────────────────────

    createMatch(tournamentId: number, challongeMatchId: number, round: number, team1Id: number | null, team2Id: number | null): MatchRow {
        const result = this.db.prepare(`
            INSERT INTO matches (tournament_id, challonge_match_id, round, team1_id, team2_id)
            VALUES (?, ?, ?, ?, ?)
        `).run(tournamentId, challongeMatchId, round, team1Id, team2Id);
        return this.getMatch(Number(result.lastInsertRowid))!;
    }

    getMatch(id: number): MatchRow | undefined {
        return this.db.prepare('SELECT * FROM matches WHERE id = ?').get(id) as MatchRow | undefined;
    }

    getMatchByChallongeId(tournamentId: number, challongeMatchId: number): MatchRow | undefined {
        return this.db.prepare(
            'SELECT * FROM matches WHERE tournament_id = ? AND challonge_match_id = ?'
        ).get(tournamentId, challongeMatchId) as MatchRow | undefined;
    }

    getMatchByArena(arenaKey: string): MatchRow | undefined {
        return this.db.prepare(
            "SELECT * FROM matches WHERE arena_key = ? AND status = 'active'"
        ).get(arenaKey) as MatchRow | undefined;
    }

    getActiveMatches(tournamentId: number): MatchRow[] {
        return this.db.prepare(
            "SELECT * FROM matches WHERE tournament_id = ? AND status = 'active'"
        ).all(tournamentId) as MatchRow[];
    }

    getPendingMatches(tournamentId: number): MatchRow[] {
        return this.db.prepare(
            "SELECT * FROM matches WHERE tournament_id = ? AND status = 'pending' AND team1_id IS NOT NULL AND team2_id IS NOT NULL"
        ).all(tournamentId) as MatchRow[];
    }

    getMatchesByTournament(tournamentId: number): MatchRow[] {
        return this.db.prepare('SELECT * FROM matches WHERE tournament_id = ? ORDER BY round, id')
            .all(tournamentId) as MatchRow[];
    }

    getMatchesByPlayer(discordId: string): MatchRow[] {
        return this.db.prepare(`
            SELECT m.* FROM matches m
            JOIN teams t1 ON m.team1_id = t1.id
            JOIN teams t2 ON m.team2_id = t2.id
            WHERE (t1.player1_discord_id = ? OR t1.player2_discord_id = ?
                OR t2.player1_discord_id = ? OR t2.player2_discord_id = ?)
            ORDER BY m.tournament_id DESC, m.round, m.id
        `).all(discordId, discordId, discordId, discordId) as MatchRow[];
    }

    addRoundWin(matchId: number, side: 1 | 2): MatchRow {
        this.db.prepare(`UPDATE matches SET team${side}_round_wins = team${side}_round_wins + 1 WHERE id = ?`)
            .run(matchId);
        return this.getMatch(matchId)!;
    }

    updateMatchStatus(matchId: number, status: string): void {
        const updates: Record<string, any> = { status };
        if (status === 'active') updates.started_at = new Date().toISOString();
        if (status === 'completed') updates.completed_at = new Date().toISOString();

        const setClauses = Object.keys(updates).map(k => `${k} = ?`).join(', ');
        this.db.prepare(`UPDATE matches SET ${setClauses} WHERE id = ?`).run(...Object.values(updates), matchId);
    }

    updateMatchResult(matchId: number, winnerTeamId: number, scoresCsv: string): void {
        this.db.prepare(
            "UPDATE matches SET winner_team_id = ?, scores_csv = ?, status = 'completed', completed_at = CURRENT_TIMESTAMP WHERE id = ?"
        ).run(winnerTeamId, scoresCsv, matchId);
    }

    /**
     * Puts a match back to unplayed: no result, no arena, no rounds. Used when
     * a staff override reopens the bracket and a downstream match that was
     * already assigned (or completed) no longer holds.
     */
    resetMatch(matchId: number): void {
        this.db.prepare(`
            UPDATE matches
            SET status = 'pending', winner_team_id = NULL, scores_csv = NULL, arena_key = NULL,
                team1_round_wins = 0, team2_round_wins = 0, started_at = NULL, completed_at = NULL
            WHERE id = ?
        `).run(matchId);
    }

    assignMatchArena(matchId: number, arenaKey: string): void {
        this.db.prepare('UPDATE matches SET arena_key = ? WHERE id = ?').run(arenaKey, matchId);
    }

    updateMatchTeams(matchId: number, team1Id: number | null, team2Id: number | null): void {
        this.db.prepare('UPDATE matches SET team1_id = ?, team2_id = ? WHERE id = ?')
            .run(team1Id, team2Id, matchId);
    }

    // ── Arena Reservation Operations ───────────────────────────────────

    reserveArena(arenaKey: string, matchId: number, tournamentId: number): void {
        this.db.prepare(
            'INSERT OR REPLACE INTO arena_reservations (arena_key, match_id, tournament_id) VALUES (?, ?, ?)'
        ).run(arenaKey, matchId, tournamentId);
    }

    releaseArena(arenaKey: string): void {
        this.db.prepare('DELETE FROM arena_reservations WHERE arena_key = ?').run(arenaKey);
    }

    getArenaReservation(arenaKey: string): ArenaReservationRow | undefined {
        return this.db.prepare('SELECT * FROM arena_reservations WHERE arena_key = ?')
            .get(arenaKey) as ArenaReservationRow | undefined;
    }

    getReservationsByTournament(tournamentId: number): ArenaReservationRow[] {
        return this.db.prepare('SELECT * FROM arena_reservations WHERE tournament_id = ?')
            .all(tournamentId) as ArenaReservationRow[];
    }

    releaseAllArenas(tournamentId: number): void {
        this.db.prepare('DELETE FROM arena_reservations WHERE tournament_id = ?').run(tournamentId);
    }

    // ── Processed Event Operations (score dedup, survives restarts) ───

    hasProcessedEvent(eventKey: string): boolean {
        return this.db.prepare('SELECT 1 FROM processed_events WHERE event_key = ?').get(eventKey) !== undefined;
    }

    markEventProcessed(eventKey: string): void {
        this.db.prepare('INSERT OR REPLACE INTO processed_events (event_key, processed_at) VALUES (?, ?)')
            .run(eventKey, Date.now());
    }

    cleanupProcessedEvents(olderThanMs: number): void {
        this.db.prepare('DELETE FROM processed_events WHERE processed_at < ?').run(Date.now() - olderThanMs);
    }

    // ── Pending Result Operations (grace window before lock-in) ───────

    upsertPendingResult(matchId: number, winnerTeamId: number, locksAtMs: number, scoresCsv?: string): void {
        this.db.prepare(`
            INSERT OR REPLACE INTO pending_results (match_id, winner_team_id, locks_at, detected_at, scores_csv)
            VALUES (?, ?, ?, ?, ?)
        `).run(matchId, winnerTeamId, locksAtMs, Date.now(), scoresCsv ?? null);
    }

    getPendingResult(matchId: number): PendingResultRow | undefined {
        return this.db.prepare('SELECT * FROM pending_results WHERE match_id = ?')
            .get(matchId) as PendingResultRow | undefined;
    }

    getDuePendingResults(nowMs: number): PendingResultRow[] {
        return this.db.prepare('SELECT * FROM pending_results WHERE locks_at <= ?')
            .all(nowMs) as PendingResultRow[];
    }

    deletePendingResult(matchId: number): void {
        this.db.prepare('DELETE FROM pending_results WHERE match_id = ?').run(matchId);
    }

    // ── Cleanup ────────────────────────────────────────────────────────

    close(): void {
        this.db.close();
    }
}
