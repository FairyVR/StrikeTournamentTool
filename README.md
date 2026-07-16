# Strike Tournament Tool

A Discord bot that runs **2v2 double-elimination Orion Drift tournaments** end-to-end: players register teams in Discord, the bracket lives on Challonge, and the bot automatically whitelists match players into arenas on a game station and detects match results from the station's event feed — no manual score entry.

It also includes standalone whitelist tools for managing arena access outside of tournaments.

## How a Tournament Works

1. **Staff creates a tournament** — a Challonge bracket is created automatically.
2. **Registration opens** — the bot posts an embed with Register / View Teams / Withdraw buttons. Players link their Meta username, then create a team, join an open team, or invite a specific partner.
3. **Staff starts the tournament** — picks a fleet, a station, and which arenas to use. Teams are seeded into Challonge and first-round matches are assigned to arenas.
4. **Matches run themselves** — for each match, the bot whitelists the four players onto an arena, pings them in the results channel (plus DMs), and polls the station's server events every 15 seconds. When a `match win` event fires, the result is recorded, reported to Challonge, the arena is cleared and freed, and the next bracket match is assigned automatically.
5. **Champion announced** — when the bracket completes, the bot posts the champion embed and clears all whitelists.

## Player Commands

| Command | Description |
|---|---|
| `/help [topic]` | In-Discord guide: signing up, playing matches, teams — plus a staff-only guide for staff. |
| `/set-name <username>` | Link your Meta (in-game) username — **required before registering**. Must match your in-game name exactly. |
| `/signup` | Register for the open tournament. Create a team, or join one looking for a partner. |
| `/signup partner:@friend` | Create a team and send your friend an Accept/Decline invite (they need `/set-name` first). |
| `/withdraw` | Leave your team / the tournament (only while registration is open). Your teammate is notified. |
| `/my-matches` | See your upcoming and past matches. |
| `/bracket` | View the bracket summary + Challonge link. |
| `/list-names` | List all linked Meta names. |

The registration embed's buttons (Register / View Teams / Withdraw) do the same things as the slash commands.

## Staff Commands

All staff commands require one of the staff roles (see [Staff Access](#staff-access)).

### `/tournament` lifecycle

| Subcommand | Description |
|---|---|
| `create name:<name> [best_of]` | Create a tournament + Challonge bracket (Bo1/Bo3/Bo5, default Bo3). |
| `open` | Post the registration embed in the current channel. |
| `close` | Lock signups. Incomplete (1-player) teams are removed and their creators DM'd. |
| `start` | Pick fleet → station → arenas, seed Challonge, assign first matches. Match announcements go to the channel where you run this. |
| `pause` / `resume` | Stop/restart score polling. |
| `cancel` | Confirmation-gated: clears whitelists, deletes the Challonge bracket, cancels the tournament. |
| `status` / `list` | Tournament overview / all tournaments. |
| `fleet-info` | Show the configured tournament fleet, its online stations, and all other fleets visible to the API key. |
| `force-result` | (own command: `/force-result`) Manually record a match winner — the recovery path if auto-detection or Challonge reporting fails. |

Tournament statuses: `draft → registration → closed → active → completed` (plus `paused` / `cancelled`). Signups, withdrawals, and pending invites all lock once registration closes.

### Standalone whitelist tools

For arena management outside the tournament system:

| Command | Description |
|---|---|
| `/whitelist [players]` | Whitelist players on arenas — pick a dashboard role (or pass a comma-separated name list) → station → arenas. |
| `/clear-whitelist` | Clear whitelists on selected arenas of one station. |
| `/clear-all` | **Danger:** clear whitelists on every station in the fleet (confirmation-gated). Use after events to reset everything. |
| `/verify` | Read a station's live config and show each arena's whitelist status. |

## Setup

### Prerequisites

- Node.js 18+
- A Discord bot application with the **Server Members** intent enabled
- An Orion Drift API key
- A Challonge account + API key ([challonge.com/settings/developer](https://challonge.com/settings/developer))

### Environment Variables

Copy `.env.example` to `.env` and fill in:

| Variable | Required | Description |
|---|---|---|
| `DISCORD_TOKEN` | Yes | Discord bot token |
| `CLIENT_ID` | Yes | Discord application ID |
| `GUILD_ID` | Yes | Discord server ID (guild-scoped command registration — instant updates) |
| `ORION_DRIFT_API_KEY` | Yes | Orion Drift API key (`x-api-key` header). Without it the bot runs in mock mode. |
| `TOURNAMENT_FLEET_ID` | Yes | Fleet ID from the dashboard URL: `https://dashboard.oriondrift.net/fleets/{FLEET_ID}/roles/players`. Verify with `/tournament fleet-info`. |
| `CHALLONGE_API_KEY` | Yes | Challonge API key for bracket creation/reporting |
| `ADMIN_IDS` | No | Comma-separated Discord user IDs that bypass staff role checks |

### Install & Run

```bash
npm install
npm run build && npm start   # production
npm run dev                  # development (ts-node)
```

Slash commands re-register automatically on every boot. If Discord shows stale commands, run `npx ts-node clear-discord-commands.ts` then restart the bot (Ctrl+R in Discord refreshes the client cache).

Tournament state persists in `data/tournament.db` (SQLite, created automatically, not committed). The bot resumes score polling for an active tournament after a restart, and already-processed match results are never double-counted.

### Verify a change

```bash
npx tsc --noEmit                # type-check
npx ts-node test/db-smoke.ts    # database-layer smoke test
```

## How Whitelisting Works

Whitelists are per-arena config overrides POSTed to the station's config endpoint:

```
loadedgamemodes.{arenaKey}.modulestate.dashboardconfigoverrides.{team0whitelist, team1whitelist, buseteam0whitelist, buseteam1whitelist, busemaxteamsize, maxteamsize}
```

Player lists are comma-joined (which is why Meta usernames and team names may not contain commas — enforced at entry). For tournament matches each side's whitelist reads `TEAMNAME,Player1,Player2` — the team name is a display-only entry so anyone checking the dashboard can see whose arena it is — with max team size 2. Whitelists only touch the arenas selected during `/tournament start` (or in the whitelist tool pickers) — every other arena on the station is untouched. When a match completes, its arena's whitelist is cleared automatically and the arena is reused for the next match.

Known arenas are defined in the `*_ARENAS` arrays in `src/services/OrionDriftApi.ts` across six groups: Strike Fieldhouse, Strike LE, Driftball 3v3, Driftball 4v4, Z Drift, and Driftblitz. To add or rename an arena, edit those arrays — all pickers, whitelist calls, and verify/clear flows use them automatically.

## Score Detection

The score poller runs every 15 seconds while a tournament is active. It reads the station's `server_events` feed for `team0 match win` / `team1 match win` triggers and matches the event's arena to the active match on that arena.

Detected results are **not locked in immediately**: they sit in a grace window (`RESULT_LOCK_SECONDS`, default 120s) announced in the results channel with a countdown. If the players redo the last point, the redone match fires a fresh win event that replaces the pending result and restarts the window — so only the final outcome is reported to Challonge. `/force-result` bypasses the window entirely.

Processed events and pending results are stored in the database, so restarts never double-count or lose an in-flight result, and events that predate the current match on an arena are ignored as stale. If Challonge reporting fails mid-flow, use `/force-result` to record the winner manually.

## API Endpoints Used

| Endpoint | Purpose |
|---|---|
| `GET /v2/stations?page_size=500` | List online stations (also used to derive fleets) |
| `GET/POST /v2/stations/{stationId}/config` | Read / write arena whitelist config |
| `GET /v2/stations/{stationId}/server_events` | Score detection event feed |
| `GET /v1/fleets/{fleetId}/roles` | Dashboard roles (whitelist tool) |
| `GET /v2/fleets/{fleetId}/roles/{roleId}/users` | Users in a role (whitelist tool) |
| Challonge API v1 | Bracket creation, participants, match reporting, finalization |

## Architecture

```
src/
├── index.ts                     Entry point: client, command loader, interaction routing
├── commands/                    Slash commands (auto-discovered; export data + execute)
├── services/
│   ├── Database.ts              SQLite persistence: players, tournaments, teams, matches,
│   │                            arena reservations, processed score events
│   ├── TournamentEngine.ts      Lifecycle + match orchestration: arena assignment,
│   │                            whitelisting, announcements, Challonge sync
│   ├── ScorePoller.ts           15s event-feed polling and result detection
│   ├── ChallongeService.ts      Challonge REST calls
│   ├── OrionDriftApi.ts         Orion Drift API + arena definitions
│   ├── StaffService.ts          Staff/admin permission checks
│   └── TournamentService.ts     Legacy in-memory state (whitelist tools only)
└── utils/
    ├── registration.ts          Single shared signup/invite/withdraw flow
    ├── embeds.ts                All tournament embed builders
    ├── station-picker.ts        Fleet → station select-menu flows
    └── arena-picker.ts          Arena multi-select flow
```

Built with discord.js v14 + TypeScript + better-sqlite3. See `CLAUDE.md` for deeper architecture notes.

## Staff Access

Staff access is controlled by hardcoded Discord role IDs in `src/services/StaffService.ts`:

- `1480264449481904128`
- `1517783482288443494`

Members with either role can run all staff commands. The `ADMIN_IDS` env var provides a bypass for specific user IDs.
