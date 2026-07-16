// Thin wrapper preserved for backward compatibility with existing whitelist commands.
// The real tournament logic now lives in TournamentEngine.

export interface WhitelistState {
    stationId: string;
    stationName: string;
    redPlayers: string[];
    bluePlayers: string[];
    whitelistedAt: number;
}

export class TournamentService {
    public whitelists: Map<string, WhitelistState> = new Map();

    isWhitelisted(stationId: string): boolean {
        return this.whitelists.has(stationId);
    }

    getWhitelistedStations(): WhitelistState[] {
        return [...this.whitelists.values()];
    }

    removeWhitelist(stationId: string): void {
        this.whitelists.delete(stationId);
    }

    clearAllWhitelists(): void {
        this.whitelists.clear();
    }
}
