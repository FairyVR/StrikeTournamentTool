export interface Challenge {
    id: string;
    challengerId: string;
    opponentId: string;
    stationName: string;
    arenaKey: string;
    status: 'pending' | 'accepted' | 'declined' | 'playing' | 'completed';
    createdAt: number;
    results?: string;
}

export interface WhitelistState {
    stationId: string;
    stationName: string;
    playerNames: string[];
    whitelistedAt: number;
}

export class TournamentService {
    public whitelists: Map<string, WhitelistState> = new Map();
    public challenges: Map<string, Challenge> = new Map();
    private challengeCounter = 0;

    isWhitelisted(stationId: string): boolean {
        return this.whitelists.has(stationId);
    }

    getWhitelistedStations(): WhitelistState[] {
        return [...this.whitelists.values()];
    }

    setWhitelisted(stationId: string, stationName: string, playerNames: string[]): void {
        this.whitelists.set(stationId, {
            stationId,
            stationName,
            playerNames,
            whitelistedAt: Date.now(),
        });
    }

    removeWhitelist(stationId: string): void {
        this.whitelists.delete(stationId);
    }

    clearAllWhitelists(): void {
        this.whitelists.clear();
    }

    createChallenge(challengerId: string, opponentId: string, stationName: string, arenaKey: string): Challenge {
        this.challengeCounter++;
        const id = `challenge-${this.challengeCounter}-${Date.now()}`;
        const challenge: Challenge = {
            id,
            challengerId,
            opponentId,
            stationName,
            arenaKey,
            status: 'pending',
            createdAt: Date.now(),
        };
        this.challenges.set(id, challenge);
        return challenge;
    }

    getChallenge(id: string): Challenge | undefined {
        return this.challenges.get(id);
    }

    getPendingChallengeForUser(userId: string): Challenge | undefined {
        return [...this.challenges.values()].find(
            c => c.opponentId === userId && c.status === 'pending'
        );
    }

    getActiveChallengesForUser(userId: string): Challenge[] {
        return [...this.challenges.values()].filter(
            c => (c.challengerId === userId || c.opponentId === userId) &&
                ['pending', 'accepted', 'playing'].includes(c.status)
        );
    }

    updateChallengeStatus(id: string, status: Challenge['status']): boolean {
        const challenge = this.challenges.get(id);
        if (!challenge) return false;
        challenge.status = status;
        return true;
    }

    completeChallenge(id: string, results: string): boolean {
        const challenge = this.challenges.get(id);
        if (!challenge) return false;
        challenge.status = 'completed';
        challenge.results = results;
        return true;
    }

    removeChallenge(id: string): void {
        this.challenges.delete(id);
    }
}
