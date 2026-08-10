const CHALLONGE_API_KEY = process.env.CHALLONGE_API_KEY || '';
const CHALLONGE_BASE = 'https://api.challonge.com/v1';

export interface ChallongeTournament {
    id: number;
    name: string;
    url: string;
    full_challonge_url: string;
    tournament_type: string;
    state: string;
    participants_count: number;
}

export interface ChallongeParticipant {
    id: number;
    name: string;
    seed: number;
    final_rank: number | null;
}

export interface ChallongeMatch {
    id: number;
    round: number;
    state: string; // open | pending | complete
    player1_id: number | null;
    player2_id: number | null;
    winner_id: number | null;
    loser_id: number | null;
    scores_csv: string;
    suggested_play_order: number | null;
    identifier: string; // e.g. "A", "B", etc
}

function isConfigured(): boolean {
    return !!CHALLONGE_API_KEY && CHALLONGE_API_KEY !== 'your_challonge_api_key_here';
}

async function challongeRequest(
    endpoint: string,
    method: string = 'GET',
    body?: any,
): Promise<any> {
    const separator = endpoint.includes('?') ? '&' : '?';
    const url = `${CHALLONGE_BASE}${endpoint}${separator}api_key=${CHALLONGE_API_KEY}`;

    const options: RequestInit = {
        method,
        headers: { 'Content-Type': 'application/json' },
    };

    if (body && method !== 'GET') {
        options.body = JSON.stringify(body);
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);

    try {
        const response = await fetch(url, { ...options, signal: controller.signal });

        if (!response.ok) {
            const errText = await response.text();
            throw new Error(`Challonge API ${response.status}: ${errText}`);
        }

        const text = await response.text();
        return text ? JSON.parse(text) : {};
    } finally {
        clearTimeout(timeoutId);
    }
}

// ── Tournament Operations ──────────────────────────────────────────────

export async function createTournament(name: string): Promise<ChallongeTournament> {
    if (!isConfigured()) {
        console.log('[Challonge] [MOCK] Creating tournament:', name);
        return {
            id: Math.floor(Math.random() * 1000000),
            name,
            url: `mock_${name.toLowerCase().replace(/\s+/g, '_')}`,
            full_challonge_url: `https://challonge.com/mock_${name.toLowerCase().replace(/\s+/g, '_')}`,
            tournament_type: 'double elimination',
            state: 'pending',
            participants_count: 0,
        };
    }

    const urlSlug = `strike_${Date.now()}`;
    const data = await challongeRequest('/tournaments.json', 'POST', {
        tournament: {
            name,
            url: urlSlug,
            tournament_type: 'double elimination',
            open_signup: false,
            hold_third_place_match: false,
            pts_for_match_win: 1,
            pts_for_match_tie: 0,
            pts_for_game_win: 0,
            pts_for_game_tie: 0,
            pts_for_bye: 1,
            game_name: 'Strike',
        },
    });

    const t = data.tournament;
    return {
        id: t.id,
        name: t.name,
        url: t.url,
        full_challonge_url: t.full_challonge_url,
        tournament_type: t.tournament_type,
        state: t.state,
        participants_count: t.participants_count,
    };
}

export async function addParticipants(
    tournamentId: number,
    teamNames: string[],
): Promise<ChallongeParticipant[]> {
    if (!isConfigured()) {
        console.log(`[Challonge] [MOCK] Adding ${teamNames.length} participants to tournament ${tournamentId}`);
        return teamNames.map((name, i) => ({
            id: 100 + i,
            name,
            seed: i + 1,
            final_rank: null,
        }));
    }

    const data = await challongeRequest(`/tournaments/${tournamentId}/participants/bulk_add.json`, 'POST', {
        participants: teamNames.map(name => ({ name })),
    });

    const participants = Array.isArray(data) ? data : data.participants ?? data;
    return participants.map((p: any) => {
        const participant = p.participant ?? p;
        return {
            id: participant.id,
            name: participant.name ?? participant.display_name,
            seed: participant.seed,
            final_rank: participant.final_rank,
        };
    });
}

export async function startTournament(tournamentId: number): Promise<void> {
    if (!isConfigured()) {
        console.log(`[Challonge] [MOCK] Starting tournament ${tournamentId}`);
        return;
    }

    await challongeRequest(`/tournaments/${tournamentId}/start.json`, 'POST');
}

export async function getMatches(
    tournamentId: number,
    state?: 'open' | 'pending' | 'complete',
): Promise<ChallongeMatch[]> {
    if (!isConfigured()) {
        console.log(`[Challonge] [MOCK] Fetching matches for tournament ${tournamentId}`);
        return [];
    }

    let endpoint = `/tournaments/${tournamentId}/matches.json`;
    if (state) endpoint += `?state=${state}`;

    const data = await challongeRequest(endpoint);
    const matches = Array.isArray(data) ? data : data.matches ?? data;

    return matches.map((m: any) => {
        const match = m.match ?? m;
        return {
            id: match.id,
            round: match.round,
            state: match.state,
            player1_id: match.player1_id,
            player2_id: match.player2_id,
            winner_id: match.winner_id,
            loser_id: match.loser_id,
            scores_csv: match.scores_csv ?? '',
            suggested_play_order: match.suggested_play_order,
            identifier: match.identifier ?? '',
        };
    });
}

export async function reportMatchResult(
    tournamentId: number,
    matchId: number,
    winnerId: number,
    scoresCsv: string,
): Promise<void> {
    if (!isConfigured()) {
        console.log(`[Challonge] [MOCK] Reporting match ${matchId}: winner=${winnerId}, scores=${scoresCsv}`);
        return;
    }

    await challongeRequest(`/tournaments/${tournamentId}/matches/${matchId}.json`, 'PUT', {
        match: {
            winner_id: winnerId,
            scores_csv: scoresCsv,
        },
    });
}

/**
 * Un-completes a match so a new winner can be reported. Challonge also reverts
 * every match that was fed by it, which is why the engine re-syncs afterwards.
 */
export async function reopenMatch(tournamentId: number, matchId: number): Promise<void> {
    if (!isConfigured()) {
        console.log(`[Challonge] [MOCK] Reopening match ${matchId}`);
        return;
    }

    await challongeRequest(`/tournaments/${tournamentId}/matches/${matchId}/reopen.json`, 'POST');
}

/** Un-finalizes a tournament — required before reopening a match in a finished bracket. */
export async function reopenTournament(tournamentId: number): Promise<void> {
    if (!isConfigured()) {
        console.log(`[Challonge] [MOCK] Reopening tournament ${tournamentId}`);
        return;
    }

    await challongeRequest(`/tournaments/${tournamentId}/reopen.json`, 'POST');
}

export async function finalizeTournament(tournamentId: number): Promise<void> {
    if (!isConfigured()) {
        console.log(`[Challonge] [MOCK] Finalizing tournament ${tournamentId}`);
        return;
    }

    await challongeRequest(`/tournaments/${tournamentId}/finalize.json`, 'POST');
}

export async function getParticipants(tournamentId: number): Promise<ChallongeParticipant[]> {
    if (!isConfigured()) {
        console.log(`[Challonge] [MOCK] Fetching participants for tournament ${tournamentId}`);
        return [];
    }

    const data = await challongeRequest(`/tournaments/${tournamentId}/participants.json`);
    const participants = Array.isArray(data) ? data : data.participants ?? data;

    return participants.map((p: any) => {
        const participant = p.participant ?? p;
        return {
            id: participant.id,
            name: participant.name ?? participant.display_name,
            seed: participant.seed,
            final_rank: participant.final_rank,
        };
    });
}

export async function deleteTournament(tournamentId: number): Promise<void> {
    if (!isConfigured()) {
        console.log(`[Challonge] [MOCK] Deleting tournament ${tournamentId}`);
        return;
    }

    await challongeRequest(`/tournaments/${tournamentId}.json`, 'DELETE');
}
