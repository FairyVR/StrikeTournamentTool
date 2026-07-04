# Strike Tournament Tool

A Discord bot for managing Orion Drift tournament whitelists. Fetches players by dashboard role and whitelists them on selected arenas across Strike stations.

## Setup

1. Copy `.env.example` to `.env` and fill in:
   - `DISCORD_TOKEN` — your Discord bot token
   - `CLIENT_ID` — your Discord application ID
   - `GUILD_ID` — your Discord server ID (for instant command registration)
   - `ORION_DRIFT_API_KEY` — your Orion Drift API key
   - `TOURNAMENT_FLEET_ID` — your fleet ID from the dashboard URL: `https://dashboard.oriondrift.net/fleets/{FLEET_ID}/roles/players`
   - `TOURNAMENT_STAFF_ROLE_ID` / `TOURNAMENT_ADMIN_ROLE_ID` — Discord role IDs for staff access

2. Install and run:
   ```
   npm install
   npm run build
   npm start
   ```

## Commands

All commands are ephemeral (only visible to you).

### `/whitelist`
Whitelist players on tournament arenas.

**Usage:**
- `/whitelist` — fetches all dashboard roles, lets you pick one, then a station, then which arenas to whitelist
- `/whitelist players:name1,name2,name3` — skip the role picker, use a comma-separated list instead

**Flow:** Pick a role (or provide names) → Pick a station → Pick one or more arenas → Done

### `/clear-whitelist`
Remove whitelists from selected arenas on a station.

### `/clear-all`
[DANGER] Clears whitelists from every Strike station at once. Requires confirmation.

### `/verify`
Read the current whitelist config from a station and display which players are on each arena.

## Arenas

**Strike Ranked:**
| Key | Name |
|---|---|
| `0800_full_4` | Farthest Back Left Arena |
| `0800_full_2` | Farthest Back Right Arena |
| `1200_full_weekly_race` | 1st 1v1 Arena |
| `0800_full_3` | 2nd 1v1 Arena |
| `1200_full_4` | First 3v3 Arena |
| `1200_full_2` | First 2v2 Arena |
| `0800_full_1` | Third 2v2 Arena |
| `1200_full_3` | Second 2v2 Arena |

**Fieldhouse:**
| Key | Name |
|---|---|
| `fieldhouse_03` | First on the Right |
| `fieldhouse_04` | First on the Left |
| `fieldhouse_05` | Back Right |
| `fieldhouse_06` | Back Left |

## Staff Access

Staff use is controlled by two Discord roles set in `.env`:
- `TOURNAMENT_STAFF_ROLE_ID` — can run all commands
- `TOURNAMENT_ADMIN_ROLE_ID` — admin access (staff + more)
- `ADMIN_IDS` — comma-separated Discord user IDs that bypass all role checks
