const API_KEY = process.env.CHALLONGE_API_KEY || '';
const API_BASE = 'https://api.challonge.com/v2.1';

export interface ChallongeTournament {
    id: string;
    name: string;
    url: string;
    state: string;
    tournamentType: string;
    bracketUrl: string;
}

export interface ChallongeParticipant {
    id: string;
    name: string;
    seed: number;
    misc: string;
}

export interface ChallongeMatch {
    id: string;
    state: string;
    round: number;
    player1Id: string | null;
    player2Id: string | null;
    winnerId: string | null;
    scoresCsv: string;
    identifier: string;
}

function isConfigured(): boolean {
    return !!API_KEY && API_KEY !== 'your_api_key_here';
}

async function makeRequest(url: string, options: RequestInit = {}): Promise<Response> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);

    try {
        const response = await fetch(url, {
            ...options,
            signal: controller.signal,
            headers: {
                'Content-Type': 'application/vnd.api+json',
                'Accept': 'application/json',
                'Authorization-Type': 'v1',
                'Authorization': API_KEY,
                ...(options.headers as Record<string, string> || {}),
            },
        });
        return response;
    } finally {
        clearTimeout(timeoutId);
    }
}

export async function createTournament(name: string, urlSlug: string): Promise<ChallongeTournament> {
    if (!isConfigured()) {
        return {
            id: 'mock-1',
            name,
            url: urlSlug,
            state: 'pending',
            tournamentType: 'double elimination',
            bracketUrl: `https://challonge.com/${urlSlug}`,
        };
    }

    const response = await makeRequest(`${API_BASE}/tournaments`, {
        method: 'POST',
        body: JSON.stringify({
            data: {
                type: 'tournament',
                attributes: {
                    name,
                    url: urlSlug,
                    tournament_type: 'double elimination',
                    game_name: 'Orion Drift',
                    private: true,
                    match_options: { accept_attachments: false },
                },
            },
        }),
    });

    if (!response.ok) {
        const err = await response.json().catch(() => ({})) as any;
        const msg = err.errors?.[0]?.detail || `HTTP ${response.status}`;
        throw new Error(`Challonge create tournament failed: ${msg}`);
    }

    const json = await response.json();
    const d = json.data;
    return {
        id: d.id,
        name: d.attributes.name,
        url: d.attributes.url,
        state: d.attributes.state,
        tournamentType: d.attributes.tournament_type,
        bracketUrl: `https://challonge.com/${d.attributes.url}`,
    };
}

export async function changeTournamentState(tournamentId: string, state: string): Promise<void> {
    if (!isConfigured()) return;

    const response = await makeRequest(`${API_BASE}/tournaments/${tournamentId}/change_state`, {
        method: 'PUT',
        body: JSON.stringify({
            data: {
                type: 'TournamentState',
                attributes: { state },
            },
        }),
    });

    if (!response.ok) {
        const err = await response.json().catch(() => ({})) as any;
        const msg = err.errors?.[0]?.detail || `HTTP ${response.status}`;
        throw new Error(`Challonge state change failed: ${msg}`);
    }
}

export async function addParticipant(tournamentId: string, teamName: string, misc: string): Promise<ChallongeParticipant> {
    if (!isConfigured()) {
        return { id: `mock-p-${Date.now()}`, name: teamName, seed: 1, misc };
    }

    const response = await makeRequest(`${API_BASE}/tournaments/${tournamentId}/participants`, {
        method: 'POST',
        body: JSON.stringify({
            data: {
                type: 'participant',
                attributes: { name: teamName, misc },
            },
        }),
    });

    if (!response.ok) {
        const err = await response.json().catch(() => ({})) as any;
        const msg = err.errors?.[0]?.detail || `HTTP ${response.status}`;
        throw new Error(`Challonge add participant failed: ${msg}`);
    }

    const json = await response.json();
    const d = json.data;
    return {
        id: d.id,
        name: d.attributes.name,
        seed: d.attributes.seed,
        misc: d.attributes.misc || '',
    };
}

export async function listParticipants(tournamentId: string): Promise<ChallongeParticipant[]> {
    if (!isConfigured()) return [];

    const response = await makeRequest(`${API_BASE}/tournaments/${tournamentId}/participants`);

    if (!response.ok) {
        const err = await response.json().catch(() => ({})) as any;
        const msg = err.errors?.[0]?.detail || `HTTP ${response.status}`;
        throw new Error(`Challonge list participants failed: ${msg}`);
    }

    const json = await response.json();
    return (json.data || []).map((d: any) => ({
        id: d.id,
        name: d.attributes.name,
        seed: d.attributes.seed,
        misc: d.attributes.misc || '',
    }));
}

export async function listMatches(tournamentId: string, state?: string): Promise<ChallongeMatch[]> {
    if (!isConfigured()) return [];

    let url = `${API_BASE}/tournaments/${tournamentId}/matches`;
    if (state) url += `?state=${state}`;

    const response = await makeRequest(url);

    if (!response.ok) {
        const err = await response.json().catch(() => ({})) as any;
        const msg = err.errors?.[0]?.detail || `HTTP ${response.status}`;
        throw new Error(`Challonge list matches failed: ${msg}`);
    }

    const json = await response.json();
    return (json.data || []).map((d: any) => ({
        id: d.id,
        state: d.attributes.state,
        round: d.attributes.round,
        player1Id: d.attributes.player1_id ? String(d.attributes.player1_id) : null,
        player2Id: d.attributes.player2_id ? String(d.attributes.player2_id) : null,
        winnerId: d.attributes.winner_id ? String(d.attributes.winner_id) : null,
        scoresCsv: d.attributes.scores_csv || '',
        identifier: d.attributes.identifier || '',
    }));
}

export async function reportScore(
    tournamentId: string,
    matchId: string,
    winnerId: string,
    scoresCsv: string,
): Promise<void> {
    if (!isConfigured()) return;

    const response = await makeRequest(`${API_BASE}/tournaments/${tournamentId}/matches/${matchId}`, {
        method: 'PUT',
        body: JSON.stringify({
            data: {
                type: 'match',
                attributes: {
                    scores_csv: scoresCsv,
                    winner_id: winnerId,
                    tie: false,
                },
            },
        }),
    });

    if (!response.ok) {
        const err = await response.json().catch(() => ({})) as any;
        const msg = err.errors?.[0]?.detail || `HTTP ${response.status}`;
        throw new Error(`Challonge report score failed: ${msg}`);
    }
}
