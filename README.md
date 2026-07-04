# Strike Tournament Tool

A Discord bot for managing Orion Drift tournament whitelists. Fetches players by dashboard role and whitelists them on selected arenas across Strike stations.

## How It Works

The bot interacts with the Orion Drift API to configure arena whitelists on game stations. When you whitelist players, it sends POST requests to the station's config endpoint with the player names embedded in the whitelist configuration. This prevents non-whitelisted players from joining the arena while tournament matches are active.

**Flow:**
1. Fetch players — either from an Orion Drift dashboard role or a manual comma-separated list
2. Pick a station — select which online Strike station to configure
3. Pick arenas — multi-select any combination of the 12 available arenas
4. Apply — the bot writes the whitelist to all chosen arenas on that station

## Setup

### Prerequisites
- Node.js 18+
- A Discord bot application with the `GuildMembers` intent enabled
- An Orion Drift API key
- Your Orion Drift fleet ID

### Environment Variables

Copy `.env.example` to `.env` and fill in:

| Variable | Required | Description |
|---|---|---|
| `DISCORD_TOKEN` | Yes | Discord bot token |
| `CLIENT_ID` | Yes | Discord application ID |
| `GUILD_ID` | Yes | Discord server ID for guild-specific command registration |
| `ORION_DRIFT_API_KEY` | Yes | Orion Drift API key (used in `x-api-key` header) |
| `TOURNAMENT_FLEET_ID` | Yes | Fleet ID from dashboard URL: `https://dashboard.oriondrift.net/fleets/{FLEET_ID}/roles/players` |
| `ADMIN_IDS` | No | Comma-separated Discord user ID(s) that bypass role checks |

### Install & Run

```bash
npm install
npm run build
npm start        # production
npm run dev      # development with ts-node
```

## Commands

All commands are ephemeral (only visible to you).

### `/whitelist`

**Whitelist players on tournament arenas.**

| Option | Required | Description |
|---|---|---|
| `players` | No | Comma-separated list of in-game names. Omit this to pick a role from the Orion Drift dashboard instead. |

**Examples:**
- `/whitelist` — Opens a role picker showing all dashboard roles. Pick one → pick a station → pick arenas → whitelist applied
- `/whitelist players:Alice,Bob,Charlie,David` — Skips the role picker, uses those 4 names directly → pick station → pick arenas → applied

**Arena selection** uses a multi-select dropdown. You can pick 1 arena up to all 12.

### `/clear-whitelist`

**Remove whitelists from selected arenas on a single station.**

Follows the same station → arenas picker flow as `/whitelist`. Disables the whitelist and clears the player lists on each selected arena.

### `/clear-all`

**DANGER: Clears whitelists from ALL Strike stations at once.**

Prompts with a confirm/cancel button before executing. Each station gets all 12 arenas cleared. Use this at the end of a tournament to reset everything.

### `/verify`

**Read the current whitelist config from a station.**

Pick a station, and the bot fetches the live config from the API and displays each arena's status with its whitelisted players. Useful for confirming whitelists were applied or troubleshooting.

## Arena Reference

### Strike Ranked Arenas

| Key | Display Name |
|---|---|
| `0800_full_4` | Farthest Back Left Arena |
| `0800_full_2` | Farthest Back Right Arena |
| `1200_full_weekly_race` | 1st 1v1 Arena |
| `0800_full_3` | 2nd 1v1 Arena |
| `1200_full_4` | First 3v3 Arena |
| `1200_full_2` | First 2v2 Arena |
| `0800_full_1` | Third 2v2 Arena |
| `1200_full_3` | Second 2v2 Arena |

### Fieldhouse Arenas

| Key | Display Name |
|---|---|
| `fieldhouse_03` | First on the Right |
| `fieldhouse_04` | First on the Left |
| `fieldhouse_05` | Back Right |
| `fieldhouse_06` | Back Left |

## API Endpoints Used

| Endpoint | Purpose |
|---|---|
| `GET /v1/fleets/{fleetId}/roles` | Fetch all dashboard roles with their member counts |
| `GET /v2/fleets/{fleetId}/roles/{roleId}/users` | Fetch all users assigned to a specific role |
| `GET /v2/stations?page_size=500` | List all online stations |
| `POST /v2/stations/{stationId}/config?include_fleet_config=true&include_event_config=false` | Set or clear whitelist config on a station |
| `GET /v2/stations/{stationId}/config?include_fleet_config=true&include_event_config=false` | Read current whitelist config for verification |

The whitelist is set by writing to config keys in the format:
```
loadedgamemodes.{arenaKey}.modulestate.dashboardconfigoverrides.{team0whitelist,team1whitelist,buseteam0whitelist,buseteam1whitelist}
```

## Adding or Editing Arenas

Open `src/services/OrionDriftApi.ts` and find the `ALL_ARENAS` array:

```ts
export const ALL_ARENAS: { key: string; display: string; group: string }[] = [
    // Add new arenas here:
    { key: 'new_arena_key', display: 'Human Readable Name', group: 'Group Name' },
];
```

- `key` — the arena identifier used in the Orion Drift config API
- `display` — human-readable name shown in Discord dropdowns
- `group` — grouping label shown in the dropdown description

Add, remove, or reorder entries as needed. The dropdown options, whitelist API calls, verify, and clear commands all use this array automatically.

## Architecture

```
src/
├── index.ts                    Bot entry point, client setup, command registration
├── services/
│   ├── OrionDriftApi.ts        All Orion Drift API calls + arena definitions
│   ├── StaffService.ts         Staff/admin permission checks
│   └── TournamentService.ts    In-memory whitelist state tracking
└── commands/
    ├── whitelist.ts            Three-step whitelist flow (role → station → arenas)
    ├── clear-whitelist.ts      Station → arenas clear flow
    ├── clear-all.ts            Bulk clear all stations with confirmation
    └── verify.ts               Read and display current whitelist config
```

The bot follows the same patterns as the StrikeRanked bot: discord.js v14, TypeScript, common command structure with `data` + `execute` exports, and API calls via `fetch` with `x-api-key` authentication.

## Staff Access

Staff access is controlled by hardcoded Discord role IDs in `src/services/StaffService.ts`:

- `1480264449481904128`
- `1517783482288443494`

Members with either role can run all commands. The `ADMIN_IDS` env var provides a bypass for specific user IDs.
