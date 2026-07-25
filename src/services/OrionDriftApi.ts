const API_KEY = process.env.ORION_DRIFT_API_KEY || '';
const API_BASE = 'https://api.oriondrift.net/v2';

export interface StationInfo {
    stationId: string;
    stationName: string;
    region: string;
    playerCount: number;
    online: boolean;
    fleetName: string;
    fleetId?: string;
}

const WHITELIST_PREFIX = 'This,Arena,is,Currently,Whitelisted,,,,';

// Meta usernames can't contain spaces — a stored name with spaces is a typo
// or display name, so underscore it for the in-game whitelist only. Names
// stay untouched in the DB, Challonge, and announcements.
const toWhitelistNames = (players: string[]) =>
    players.map(p => p.trim().replace(/ /g, '_'));

export interface WhitelistResult {
    stationName: string;
    arenaKey: string;
    success: boolean;
    error?: string;
}

export const STRIKE_FIELDHOUSE_ARENAS: { key: string; display: string; group: string }[] = [
    { key: 'fieldhouse_03', display: 'Fieldhouse Strike Close Right', group: 'Fieldhouse' },
    { key: 'fieldhouse_04', display: 'Fieldhouse Strike Close Left', group: 'Fieldhouse' },
    { key: 'fieldhouse_05', display: 'Fieldhouse Strike Far Right', group: 'Fieldhouse' },
    { key: 'fieldhouse_06', display: 'Fieldhouse Strike Far Left', group: 'Fieldhouse' },
];

export const STRIKE_LE_ARENAS: { key: string; display: string; group: string }[] = [
    { key: '0800_full_4', display: 'Farthest Back Left Arena', group: 'Strike LE' },
    { key: '0800_full_2', display: 'Farthest Back Right Arena', group: 'Strike LE' },
    { key: '1200_full_weekly_race', display: '1st 1v1 Arena', group: 'Strike LE' },
    { key: '0800_full_3', display: '2nd 1v1 Arena', group: 'Strike LE' },
    { key: '1200_full_4', display: 'First 3v3 Arena', group: 'Strike LE' },
    { key: '1200_full_2', display: 'First 2v2 Arena', group: 'Strike LE' },
    { key: '0800_full_1', display: 'Third 2v2 Arena', group: 'Strike LE' },
    { key: '1200_full_3', display: 'Second 2v2 Arena', group: 'Strike LE' },
];

export const DRIFTBALL_3V3_ARENAS: { key: string; display: string; group: string }[] = [
    { key: 'tkb_plazaeast', display: 'Plaza East', group: 'Driftball 3v3' },
    { key: 'tkb_plazawest', display: 'Plaza West', group: 'Driftball 3v3' },
    { key: 'tkb_prime', display: 'Prime Arena', group: 'Driftball 3v3' },
    { key: 'tkb_fieldhouseeast', display: 'Fieldhouse East', group: 'Driftball 3v3' },
    { key: 'tkb_fieldhousewest', display: 'Fieldhouse West', group: 'Driftball 3v3' },
    { key: 'tkb_bunker', display: 'Bunker', group: 'Driftball 3v3' },
];

export const DRIFTBALL_4V4_ARENAS: { key: string; display: string; group: string }[] = [
    { key: 'driftball east 01', display: 'East Front 4v4 Arena', group: 'Driftball 4v4' },
    { key: 'driftball east 02', display: 'East Back 4v4 Arena', group: 'Driftball 4v4' },
    { key: 'driftball west 01', display: 'West Front 4v4 Arena', group: 'Driftball 4v4' },
    { key: 'driftball west 02', display: 'West Back 4v4 Arena', group: 'Driftball 4v4' },
];

export const Z_DRIFT_ARENAS: { key: string; display: string; group: string }[] = [
    { key: 'zdrift_01', display: 'Left Z Drift', group: 'Z Drift' },
    { key: 'zdriftgamejam1', display: 'Middle Z Drift', group: 'Z Drift' },
    { key: 'zdrift_02', display: 'Right Z Drift', group: 'Z Drift' },
];

export const DRIFTBLITZ_ARENAS: { key: string; display: string; group: string }[] = [
    { key: 'driftplexsoccerwestback', display: 'Back Driftblitz', group: 'Driftblitz' },
    { key: 'driftplexsoccerwestfront', display: 'Front Driftblitz', group: 'Driftblitz' },
    { key: 'soccerhalfg', display: 'Half G Driftblitz', group: 'Driftblitz' },
];

export const ALL_ARENA_KEYS = [
    ...STRIKE_FIELDHOUSE_ARENAS.map(a => a.key),
    ...STRIKE_LE_ARENAS.map(a => a.key),
    ...DRIFTBALL_3V3_ARENAS.map(a => a.key),
    ...DRIFTBALL_4V4_ARENAS.map(a => a.key),
    ...Z_DRIFT_ARENAS.map(a => a.key),
    ...DRIFTBLITZ_ARENAS.map(a => a.key),
];

export const ALL_ARENAS: { key: string; display: string; group: string }[] = [
    ...STRIKE_FIELDHOUSE_ARENAS,
    ...STRIKE_LE_ARENAS,
    ...DRIFTBALL_3V3_ARENAS,
    ...DRIFTBALL_4V4_ARENAS,
    ...Z_DRIFT_ARENAS,
    ...DRIFTBLITZ_ARENAS,
];

const ARENA_DISPLAY: Record<string, string> = {};
for (const a of ALL_ARENAS) {
    ARENA_DISPLAY[a.key] = a.display;
}

/** Human-readable arena name (falls back to the raw key). */
export function arenaDisplayName(arenaKey: string): string {
    return ARENA_DISPLAY[arenaKey] ?? arenaKey;
}

const TOURNAMENT_FLEET_ID = process.env.TOURNAMENT_FLEET_ID || '';

export function isConfigured(): boolean {
    return !!API_KEY && API_KEY !== 'your_api_key_here';
}

async function makeRequest(url: string, options: RequestInit = {}): Promise<Response> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000);

    try {
        const response = await fetch(url, {
            ...options,
            signal: controller.signal,
        });
        return response;
    } finally {
        clearTimeout(timeoutId);
    }
}

const US_EAST_REGIONS = ['us-east-1', 'us-east-2'];

function normalizeFleetValue(value?: string): string {
    return (value ?? '').trim().toLowerCase();
}

export function isTournamentFleetStation(station: StationInfo): boolean {
    const configuredFleetId = normalizeFleetValue(process.env.TOURNAMENT_FLEET_ID);
    const configuredFleetName = normalizeFleetValue(process.env.TOURNAMENT_FLEET_NAME);

    const stationFleetId = normalizeFleetValue(station.fleetId);
    const stationFleetName = normalizeFleetValue(station.fleetName);

    if (configuredFleetId && stationFleetId === configuredFleetId) {
        return true;
    }

    if (configuredFleetName && (stationFleetName === configuredFleetName || stationFleetName.includes(configuredFleetName))) {
        return true;
    }

    if (!configuredFleetId && !configuredFleetName) {
        return stationFleetName === 'strike' || stationFleetName === 'strike tournament' || stationFleetName.includes('strike');
    }

    return false;
}

export function isUSEast(station: StationInfo): boolean {
    return US_EAST_REGIONS.includes(station.region);
}

export async function fetchStations(): Promise<StationInfo[]> {
    if (!isConfigured()) {
        console.log('[OrionDriftApi] [MOCK] Returning mock stations');
        return getMockStations();
    }

    const url = `${API_BASE}/stations?page_size=500`;
    const response = await makeRequest(url, {
        headers: { 'x-api-key': API_KEY },
    });

    if (!response.ok) {
        throw new Error(`Orion Drift API error ${response.status}: ${await response.text()}`);
    }

    const data = await response.json() as { items?: any[] };
    if (!data.items) return [];

    return data.items
        .filter((s: any) => s.online && !s.disabled)
        .map((s: any) => ({
            stationId: s.station_id,
            stationName: s.station_name,
            region: s.region,
            playerCount: s.player_count ?? 0,
            online: s.online,
            fleetName: s.fleet_name ?? s.fleetName ?? s.fleet?.name ?? '',
            fleetId: s.fleet_id ?? s.fleetId ?? s.fleet?.id ?? s.fleet?.fleet_id ?? '',
        }))
        .sort((a: StationInfo, b: StationInfo) => b.playerCount - a.playerCount);
}

export interface FleetInfo {
    fleetId: string;
    fleetName: string;
    stations: StationInfo[];
}

/** Groups online stations by fleet. Sorted: most stations first. */
export async function fetchFleets(): Promise<FleetInfo[]> {
    const stations = await fetchStations();
    const fleets = new Map<string, FleetInfo>();

    for (const s of stations) {
        const key = s.fleetId || s.fleetName || 'unknown';
        const fleet = fleets.get(key) ?? {
            fleetId: s.fleetId ?? '',
            fleetName: s.fleetName || '(unnamed fleet)',
            stations: [],
        };
        fleet.stations.push(s);
        fleets.set(key, fleet);
    }

    return [...fleets.values()].sort((a, b) => b.stations.length - a.stations.length);
}

/** The fleet matching TOURNAMENT_FLEET_ID / TOURNAMENT_FLEET_NAME, if visible. */
export function findConfiguredFleet(fleets: FleetInfo[]): FleetInfo | undefined {
    return fleets.find(f => f.stations.some(isTournamentFleetStation));
}

export interface FleetRole {
    roleId: string;
    roleName: string;
    userCount: number;
    users: RoleUser[];
}

export interface RoleUser {
    username: string;
    userId?: string;
    roles?: string[];
}

export async function fetchRoles(fleetId: string): Promise<FleetRole[]> {
    if (!isConfigured()) {
        console.log('[OrionDriftApi] [MOCK] Returning mock roles');
        return [
            { roleId: 'role-tournament', roleName: 'Tournament Players', userCount: 8, users: [] },
            { roleId: 'role-staff', roleName: 'Staff', userCount: 3, users: [] },
            { roleId: 'role-vip', roleName: 'VIP', userCount: 5, users: [] },
        ];
    }

    const url = `${API_BASE.replace('/v2', '/v1')}/fleets/${fleetId}/roles`;
    const response = await makeRequest(url, {
        headers: { 'x-api-key': API_KEY },
    });

    if (!response.ok) {
        throw new Error(`Orion Drift API error ${response.status}: ${await response.text()}`);
    }

    const data = await response.json();
    const roles = Array.isArray(data) ? data : data.items ?? data.roles ?? data.data ?? [];

    return roles.map((r: any) => ({
        roleId: r.role_id ?? r.id ?? '',
        roleName: r.role_name ?? r.name ?? r.display_name ?? 'Unknown Role',
        userCount: r.users ? (Array.isArray(r.users) ? r.users.length : Number(r.user_count ?? 0)) : 0,
        users: Array.isArray(r.users) ? r.users.map((u: any) => ({
            username: u.username ?? u.name ?? u.display_name ?? u.meta_name ?? '',
            userId: u.user_id ?? u.id,
        })).filter((u: RoleUser) => u.username) : [],
    })).filter((r: FleetRole) => r.roleId);
}

export async function fetchUsersByRole(fleetId: string, roleId: string): Promise<RoleUser[]> {
    if (!isConfigured()) {
        console.log('[OrionDriftApi] [MOCK] Returning mock role users');
        return [
            { username: 'PlayerOne' },
            { username: 'PlayerTwo' },
            { username: 'PlayerThree' },
            { username: 'PlayerFour' },
            { username: 'PlayerFive' },
            { username: 'PlayerSix' },
        ];
    }

    const url = `${API_BASE}/fleets/${fleetId}/roles/${roleId}/users`;
    const response = await makeRequest(url, {
        headers: { 'x-api-key': API_KEY },
    });

    if (!response.ok) {
        throw new Error(`Orion Drift API error ${response.status}: ${await response.text()}`);
    }

    const data = await response.json();
    const users = Array.isArray(data) ? data : data.items ?? data.users ?? data.data ?? [];
    return users.map((u: any) => ({
        username: u.username ?? u.name ?? u.display_name ?? u.meta_name ?? '',
        userId: u.user_id ?? u.id,
        roles: u.roles ?? [],
    })).filter((u: RoleUser) => u.username);
}

export async function setWhitelist(
    stationId: string,
    stationName: string,
    redPlayers: string[],
    bluePlayers: string[],
    arenaKeys: string[] = ALL_ARENA_KEYS,
): Promise<WhitelistResult[]> {
    const results: WhitelistResult[] = [];

    if (!isConfigured()) {
        console.log(`[OrionDriftApi] [MOCK] Setting whitelist on ${stationName}: ${redPlayers.length} red, ${bluePlayers.length} blue, ${arenaKeys.length} arenas`);
        return arenaKeys.map(arenaKey => ({
            stationName,
            arenaKey,
            success: true,
        }));
    }

    const configUrl = `${API_BASE}/stations/${stationId}/config?include_fleet_config=true&include_event_config=false`;

    for (const arenaKey of arenaKeys) {
        const payload: Record<string, string> = {};

        if (redPlayers.length > 0) {
            payload[`loadedgamemodes.${arenaKey}.modulestate.dashboardconfigoverrides.buseteam0whitelist`] = 'true';
            payload[`loadedgamemodes.${arenaKey}.modulestate.dashboardconfigoverrides.team0whitelist`] = WHITELIST_PREFIX + toWhitelistNames(redPlayers).join(',');
        }
        if (bluePlayers.length > 0) {
            payload[`loadedgamemodes.${arenaKey}.modulestate.dashboardconfigoverrides.buseteam1whitelist`] = 'true';
            payload[`loadedgamemodes.${arenaKey}.modulestate.dashboardconfigoverrides.team1whitelist`] = WHITELIST_PREFIX + toWhitelistNames(bluePlayers).join(',');
        }

        payload[`loadedgamemodes.${arenaKey}.modulestate.dashboardconfigoverrides.busemaxteamsize`] = 'true';
        payload[`loadedgamemodes.${arenaKey}.modulestate.dashboardconfigoverrides.maxteamsize`] = '2';

        try {
            const response = await makeRequest(configUrl, {
                method: 'POST',
                headers: {
                    'x-api-key': API_KEY,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify(payload),
            });

            if (!response.ok) {
                const errText = await response.text();
                console.error(`[OrionDriftApi] Failed to whitelist ${stationName}/${arenaKey}: ${response.status} ${errText}`);
                results.push({ stationName, arenaKey, success: false, error: `HTTP ${response.status}` });
            } else {
                const totalPlayers = redPlayers.length + bluePlayers.length;
                console.log(`[OrionDriftApi] Whitelisted ${stationName}/${arenaKey} for ${totalPlayers} players (${redPlayers.length}R/${bluePlayers.length}B)`);
                results.push({ stationName, arenaKey, success: true });
            }
        } catch (err: any) {
            console.error(`[OrionDriftApi] Error whitelisting ${stationName}/${arenaKey}:`, err);
            results.push({ stationName, arenaKey, success: false, error: err?.message ?? 'Unknown error' });
        }
    }

    return results;
}

export async function clearWhitelist(
    stationId: string,
    stationName: string,
    arenaKeys: string[] = ALL_ARENA_KEYS,
): Promise<WhitelistResult[]> {
    const results: WhitelistResult[] = [];

    if (!isConfigured()) {
        console.log(`[OrionDriftApi] [MOCK] Clearing whitelist on ${stationName}, ${arenaKeys.length} arenas`);
        return arenaKeys.map(arenaKey => ({
            stationName,
            arenaKey,
            success: true,
        }));
    }

    const configUrl = `${API_BASE}/stations/${stationId}/config?include_fleet_config=true&include_event_config=false`;

    for (const arenaKey of arenaKeys) {
        const payload: Record<string, string> = {
            [`loadedgamemodes.${arenaKey}.modulestate.dashboardconfigoverrides.buseteam0whitelist`]: 'false',
            [`loadedgamemodes.${arenaKey}.modulestate.dashboardconfigoverrides.buseteam1whitelist`]: 'false',
            [`loadedgamemodes.${arenaKey}.modulestate.dashboardconfigoverrides.team0whitelist`]: '',
            [`loadedgamemodes.${arenaKey}.modulestate.dashboardconfigoverrides.team1whitelist`]: '',
            [`loadedgamemodes.${arenaKey}.modulestate.dashboardconfigoverrides.busebestof`]: 'false',
            [`loadedgamemodes.${arenaKey}.modulestate.dashboardconfigoverrides.roundspermatch`]: '1',
            [`loadedgamemodes.${arenaKey}.modulestate.dashboardconfigoverrides.timebetweenrounds`]: '10',
            [`loadedgamemodes.${arenaKey}.modulestate.dashboardconfigoverrides.busemaxteamsize`]: 'false',
            [`loadedgamemodes.${arenaKey}.modulestate.dashboardconfigoverrides.maxteamsize`]: '0',
        };

        try {
            const response = await makeRequest(configUrl, {
                method: 'POST',
                headers: {
                    'x-api-key': API_KEY,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify(payload),
            });

            if (!response.ok) {
                const errText = await response.text();
                console.error(`[OrionDriftApi] Failed to clear ${stationName}/${arenaKey}: ${response.status} ${errText}`);
                results.push({ stationName, arenaKey, success: false, error: `HTTP ${response.status}` });
            } else {
                results.push({ stationName, arenaKey, success: true });
            }
        } catch (err: any) {
            console.error(`[OrionDriftApi] Error clearing ${stationName}/${arenaKey}:`, err);
            results.push({ stationName, arenaKey, success: false, error: err?.message ?? 'Unknown error' });
        }
    }

    return results;
}

export interface ArenaWhitelistInfo {
    arenaKey: string;
    displayName: string;
    whitelistEnabled: boolean;
    team0Players: string[];
    team1Players: string[];
}

export async function verifyWhitelist(
    stationId: string,
    stationName: string,
    arenaKeys: string[] = ALL_ARENA_KEYS,
): Promise<ArenaWhitelistInfo[]> {
    if (!isConfigured()) {
        const mockPlayers = ['Player1', 'Player2', 'Player3'];
        return arenaKeys.map(key => ({
            arenaKey: key,
            displayName: ARENA_DISPLAY[key] ?? key,
            whitelistEnabled: true,
            team0Players: mockPlayers,
            team1Players: mockPlayers,
        }));
    }

    const configUrl = `${API_BASE}/stations/${stationId}/config?include_fleet_config=true&include_event_config=false`;

    try {
        const response = await makeRequest(configUrl, {
            headers: { 'x-api-key': API_KEY },
        });

        if (!response.ok) {
            throw new Error(`API error ${response.status}: ${await response.text()}`);
        }

        const config = await response.json() as Record<string, any>;
        const results: ArenaWhitelistInfo[] = [];

        for (const arenaKey of arenaKeys) {
            const prefix = `loadedgamemodes.${arenaKey}.modulestate.dashboardconfigoverrides.`;
            const enabled0 = config[`${prefix}buseteam0whitelist`];
            const enabled1 = config[`${prefix}buseteam1whitelist`];
            const raw0 = config[`${prefix}team0whitelist`] || '';
            const raw1 = config[`${prefix}team1whitelist`] || '';

            const whitelistEnabled = enabled0 === 'true' || enabled1 === 'true';
            const PLAYER_PREFIXES = ['This,Arena,is,Currently,Whitelisted,,,,', 'This,Arena,Is,Reserved,For,Tournament,Play,⁣,'];
            const parsePlayers = (raw: string) => {
                let data = raw;
                for (const prefix of PLAYER_PREFIXES) {
                    if (data.startsWith(prefix)) {
                        data = data.slice(prefix.length);
                        break;
                    }
                }
                return data.split(',')
                    .map((s: string) => s.trim())
                    .filter((s: string) => s.length > 0);
            };

            results.push({
                arenaKey,
                displayName: ARENA_DISPLAY[arenaKey] ?? arenaKey,
                whitelistEnabled,
                team0Players: parsePlayers(raw0),
                team1Players: parsePlayers(raw1),
            });
        }

        return results;
    } catch (err: any) {
        console.error(`[OrionDriftApi] Error verifying whitelist on ${stationName}:`, err);
        throw err;
    }
}

export async function clearAllWhitelists(): Promise<{ stationName: string; results: WhitelistResult[] }[]> {
    if (!isConfigured()) {
        console.log('[OrionDriftApi] [MOCK] Clearing all whitelists');
        return getMockStations().map(s => ({
            stationName: s.stationName,
            results: ALL_ARENA_KEYS.map(key => ({ stationName: s.stationName, arenaKey: key, success: true })),
        }));
    }

    const stations = await fetchStations();
    const strikeStations = stations.filter(isTournamentFleetStation).filter(isUSEast);
    const allResults: { stationName: string; results: WhitelistResult[] }[] = [];

    for (const station of strikeStations) {
        const results = await clearWhitelist(station.stationId, station.stationName);
        allResults.push({ stationName: station.stationName, results });
    }

    return allResults;
}

// ── Server Events (Score Detection) ────────────────────────────────────

export interface ServerEvent {
    idx?: number; // API's unique event ID
    event_id?: string;
    slot_id: string; // arena key (e.g. "1200_Full_2" — casing differs from our arena keys)
    event_trigger: string; // 'team0 match win' | 'team1 match win' | etc
    scores?: Record<string, number>; // { "0": 11, "1": 6 }
    timestamp?: string;
    [key: string]: any;
}

export async function fetchServerEvents(
    stationId: string,
    eventType: string = 'gamemode_stopped',
    pageSize: number = 200,
): Promise<ServerEvent[]> {
    if (!isConfigured()) {
        console.log(`[OrionDriftApi] [MOCK] Fetching server events for station ${stationId}`);
        return [];
    }

    const url = `${API_BASE}/stations/${stationId}/server_events?event_type=${eventType}&page_size=${pageSize}`;

    try {
        const response = await makeRequest(url, {
            headers: { 'x-api-key': API_KEY },
        });

        if (!response.ok) {
            console.error(`[OrionDriftApi] Failed to fetch server events: ${response.status}`);
            return [];
        }

        const data = await response.json();
        const events: any[] = Array.isArray(data) ? data :
            data.events ?? data.results ?? data.items ?? [];

        // The API nests the payload (slot_id, event_trigger, scores, ...) as a
        // JSON string in event_data — flatten it so callers see plain fields.
        const normalized: ServerEvent[] = events.map(e => {
            if (typeof e.event_data === 'string') {
                try {
                    return { ...e, ...JSON.parse(e.event_data) };
                } catch {
                    console.error(`[OrionDriftApi] Unparseable event_data on event ${e.idx}`);
                }
            }
            return e;
        });

        // API returns newest-first; consumers (redo/grace-window logic in
        // ScorePoller) need chronological order
        normalized.sort((a, b) => (a.idx ?? 0) - (b.idx ?? 0));

        return normalized;
    } catch (err: any) {
        console.error('[OrionDriftApi] Error fetching server events:', err?.message);
        return [];
    }
}

// ── Configure Arena for Tournament Match ───────────────────────────────

export async function configureArenaForMatch(
    stationId: string,
    arenaKey: string,
    team0Players: string[],
    team1Players: string[],
    team0Label?: string,
    team1Label?: string,
): Promise<boolean> {
    if (!isConfigured()) {
        console.log(`[OrionDriftApi] [MOCK] Configuring arena ${arenaKey} for match: ${team0Players.join(',')} vs ${team1Players.join(',')}`);
        return true;
    }

    // Whitelist reads as "Team: TEAMNAME,Player1,Player2" — the team name entry
    // matches no real player, it's display-only so people can tell whose
    // arena this is. Commas are stripped from labels to keep entries intact.
    const labelPrefix = (label?: string) =>
        label ? `Team: ${label.replace(/,/g, ' ').trim().toUpperCase()},` : WHITELIST_PREFIX;

    const configUrl = `${API_BASE}/stations/${stationId}/config?include_fleet_config=true&include_event_config=false`;
    const team0Whitelist = labelPrefix(team0Label) + toWhitelistNames(team0Players).join(',');
    const team1Whitelist = labelPrefix(team1Label) + toWhitelistNames(team1Players).join(',');

    const payload: Record<string, string> = {
        [`loadedgamemodes.${arenaKey}.modulestate.dashboardconfigoverrides.buseteam0whitelist`]: 'true',
        [`loadedgamemodes.${arenaKey}.modulestate.dashboardconfigoverrides.team0whitelist`]: team0Whitelist,
        [`loadedgamemodes.${arenaKey}.modulestate.dashboardconfigoverrides.buseteam1whitelist`]: 'true',
        [`loadedgamemodes.${arenaKey}.modulestate.dashboardconfigoverrides.team1whitelist`]: team1Whitelist,
        [`loadedgamemodes.${arenaKey}.modulestate.dashboardconfigoverrides.busemaxteamsize`]: 'true',
        [`loadedgamemodes.${arenaKey}.modulestate.dashboardconfigoverrides.maxteamsize`]: '2',
    };

    try {
        const response = await makeRequest(configUrl, {
            method: 'POST',
            headers: {
                'x-api-key': API_KEY,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(payload),
        });

        if (!response.ok) {
            const errText = await response.text();
            console.error(`[OrionDriftApi] Failed to configure arena ${arenaKey}: ${response.status} ${errText}`);
            return false;
        }

        console.log(`[OrionDriftApi] Configured arena ${arenaKey} for match (${team0Players.length}v${team1Players.length})`);
        return true;
    } catch (err: any) {
        console.error(`[OrionDriftApi] Error configuring arena ${arenaKey}:`, err?.message);
        return false;
    }
}

function getMockStations(): StationInfo[] {
    return [
        { stationId: 'mock-001', stationName: 'FieldHouse US East 1', region: 'us-east-1', playerCount: 42, online: true, fleetName: 'Strike Tournament', fleetId: 'mock-fleet' },
        { stationId: 'mock-002', stationName: 'FieldHouse US East 2', region: 'us-east-2', playerCount: 38, online: true, fleetName: 'Strike Tournament', fleetId: 'mock-fleet' },
        { stationId: 'mock-003', stationName: 'FieldHouse US West 1', region: 'us-west-2', playerCount: 25, online: true, fleetName: 'Strike Tournament', fleetId: 'mock-fleet' },
    ];
}
