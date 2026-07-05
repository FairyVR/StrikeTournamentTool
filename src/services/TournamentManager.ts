import fs from 'fs';
import path from 'path';
import * as ChallongeApi from './ChallongeApi';

const STATE_FILE = path.join(process.cwd(), 'tournament-state.json');

export interface TeamEntry {
    teamName: string;
    player1Meta: string;
    player2Meta: string;
    challongeParticipantId?: string;
}

export interface TournamentStateData {
    name: string;
    challongeId: string;
    challongeUrl: string;
    bracketUrl: string;
    stationId: string;
    stationName: string;
    arenaKeys: string[];
    state: 'created' | 'started' | 'finalized';
    teams: TeamEntry[];
    createdAt: number;
}

export class TournamentManager {
    private current: TournamentStateData | null = null;

    constructor() {
        this.load();
    }

    private load(): void {
        try {
            if (fs.existsSync(STATE_FILE)) {
                const raw = fs.readFileSync(STATE_FILE, 'utf-8');
                this.current = JSON.parse(raw) as TournamentStateData;
                console.log(`[TournamentManager] Loaded active tournament: ${this.current.name || '?'}`);
            }
        } catch (err) {
            console.error('[TournamentManager] Failed to load state:', err);
            this.current = null;
        }
    }

    private save(): void {
        try {
            fs.writeFileSync(STATE_FILE, JSON.stringify(this.current, null, 2), 'utf-8');
        } catch (err) {
            console.error('[TournamentManager] Failed to save state:', err);
        }
    }

    getActive(): TournamentStateData | null {
        return this.current;
    }

    isActive(): boolean {
        return this.current !== null && this.current.state !== 'finalized';
    }

    async create(
        name: string,
        stationId: string,
        stationName: string,
        arenaKeys: string[],
        teams: TeamEntry[],
    ): Promise<TournamentStateData> {
        if (this.isActive()) {
            throw new Error('A tournament is already active. Finalize or cancel it first.');
        }

        const urlSlug = `strike-${Date.now()}`;
        const tournament = await ChallongeApi.createTournament(name, urlSlug);

        const addedTeams: TeamEntry[] = [];
        for (const team of teams) {
            const participant = await ChallongeApi.addParticipant(
                tournament.id,
                team.teamName,
                `${team.player1Meta}|${team.player2Meta}`,
            );
            addedTeams.push({
                ...team,
                challongeParticipantId: participant.id,
            });
        }

        this.current = {
            name,
            challongeId: tournament.id,
            challongeUrl: tournament.url,
            bracketUrl: tournament.bracketUrl,
            stationId,
            stationName,
            arenaKeys,
            state: 'created',
            teams: addedTeams,
            createdAt: Date.now(),
        };

        this.save();
        return this.current;
    }

    async start(): Promise<void> {
        if (!this.current) throw new Error('No active tournament.');
        if (this.current.state !== 'created') throw new Error('Tournament can only be started from "created" state.');

        await ChallongeApi.changeTournamentState(this.current.challongeId, 'start');
        this.current.state = 'started';
        this.save();
    }

    async finalize(): Promise<void> {
        if (!this.current) throw new Error('No active tournament.');
        if (this.current.state !== 'started') throw new Error('Tournament must be started before finalizing.');

        await ChallongeApi.changeTournamentState(this.current.challongeId, 'finalize');
        this.current.state = 'finalized';
        this.save();
    }

    async cancel(): Promise<void> {
        if (!this.current) throw new Error('No active tournament.');

        try {
            await ChallongeApi.changeTournamentState(this.current.challongeId, 'reset');
        } catch {
            // ignore if state transition fails
        }

        this.current = null;
        this.deleteStateFile();
    }

    private deleteStateFile(): void {
        try {
            if (fs.existsSync(STATE_FILE)) fs.unlinkSync(STATE_FILE);
        } catch { }
    }

    getTeamName(participantId: string): string {
        const team = this.current?.teams.find(t => t.challongeParticipantId === participantId);
        return team?.teamName || `Participant #${participantId}`;
    }
}
