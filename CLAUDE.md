# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A single-server Discord bot that runs 2v2 double-elimination tournaments for Orion Drift (VR): players register teams in Discord, brackets live on Challonge, and the bot auto-whitelists match players into arenas on a game station and polls the station's event feed to detect wins and advance the bracket. It also has an older standalone whitelist toolset (`/whitelist`, `/clear-whitelist`, `/clear-all`, `/verify`) documented in README.md. Scale is small (~14 teams per event) — prefer simple single-guild solutions over multi-tenant abstractions.

## Commands

```bash
npm run dev                      # run with ts-node
npm run build && npm start       # compile to dist/ and run
npx tsc --noEmit                 # type-check only
npx ts-node test/db-smoke.ts     # DB-layer smoke test (the only automated test)
npx ts-node clear-discord-commands.ts   # wipe registered slash commands (bot re-registers on boot)
```

There is no test framework or linter. `tsconfig.json` only compiles `src/`; `test/` and root-level scripts run via ts-node directly. Verification is `tsc` + the smoke test + manual testing in Discord/in-game — the owner has testers who can run in-game checks (whitelists, score detection) on request.

Requires a populated `.env` (see `.env.example`). Without `ORION_DRIFT_API_KEY`, the API layer returns mock data (`[MOCK]` log lines) — useful for local runs.

## Architecture

### Two generations of code coexist

- **Tournament system** (current): `Database.ts`, `TournamentEngine.ts`, `ScorePoller.ts`, `ChallongeService.ts`, `utils/registration.ts`, commands `tournament`, `signup`, `withdraw`, `set-name`, `bracket`, `my-matches`, `force-result`, `blacklist`, `list-names`. State in SQLite (`data/tournament.db`, better-sqlite3, synchronous, gitignored).
- **Legacy whitelist tools**: `whitelist.ts`, `clear-whitelist.ts`, `clear-all.ts`, `verify.ts` + `TournamentService.ts` (in-memory state, kept only for these commands). These have their own local copies of station-picking logic; the shared pickers in `utils/station-picker.ts` / `arena-picker.ts` are used by the tournament flow.

### Tournament lifecycle (status field drives everything)

`draft → registration → closed → active → completed` (plus `paused`, `cancelled`). Staff flow: `/tournament create` (makes Challonge bracket) → `open` (posts registration embed with buttons) → `close` (optional; deletes incomplete teams, DMs their creators, locks signups) → `start` (pick fleet → station → arenas, seeds Challonge, assigns first matches) → matches auto-resolve via polling.

Status gates matter: `getRegistrationTournament()` only matches `registration` — this is what blocks signup/withdraw/invites after close. `getActiveTournament()` matches `registration|closed|active|paused`. `updateRegistrationEmbed()` refuses to render unless status is `registration` so it never overwrites a finalized registration message.

### Interaction routing

`index.ts` has global `interactionCreate` handlers that route by custom ID to `utils/registration.ts` (the single implementation behind both `/signup` and the registration-message buttons — don't fork these flows again). Custom IDs are stateful and restart-safe:
- `create_team_modal[:<partnerId>]` — team-name modal, optional partner invite
- `team_invite:<accept|decline>:<teamId>:<inviteeId>` — public invite buttons
- `register_team_select` — create/join select menu

Staff-side pickers (`pickFleetAndStation`, `pickArenas`, cancel confirmation) instead use `awaitMessageComponent` collectors inside their command handlers — those custom IDs never hit the global handlers.

Modals can't be shown from deferred interactions, so `startRegistrationFlow` never defers. The bot deliberately has no `MessageContent`/message intents.

### Match orchestration loop

`TournamentEngine.assignPendingMatches` pairs pending matches (both teams known) with free arenas (`arena_reservations` table), whitelists the four players' Meta names onto the arena via the Orion Drift config API, then announces (channel message @-mentioning all four players + best-effort DMs). `ScorePoller` (15s interval, only while a tournament is `active`) reads station `server_events` for `team0/team1 match win` triggers, matches them to active matches by arena key, and calls `processMatchResult` → clears the arena whitelist, reports to Challonge, syncs newly-opened bracket matches, and re-runs assignment. Dedup keys persist in the `processed_events` table (survives restarts); events timestamped before the match's `started_at` are discarded as stale. Note: an event is marked processed *before* Challonge reporting — if Challonge fails, recovery is `/force-result`.

The poller also re-runs `assignPendingMatches` every tick whenever pending matches exist, so a match that couldn't be assigned (no free arena, failed whitelist push, player without a Meta name) recovers on its own instead of waiting for another match to complete — which never happens at the end of a bracket. Because assignment retries continuously, staff-facing failure warnings are gated once per match (`warnedAssignFailures`).

### Orion Drift API specifics (`OrionDriftApi.ts`)

Whitelisting = POSTing dashboard config overrides per arena key (`loadedgamemodes.<arenaKey>.modulestate.dashboardconfigoverrides.*`). Player lists are comma-joined with a human-readable prefix string — this is why Meta usernames must not contain commas (enforced in `/set-name`). All known arenas live in the exported `*_ARENAS` arrays (six groups); the tournament arena picker offers all of them — whitelists only touch the arenas staff selects at `/tournament start`. Fleet targeting comes from `TOURNAMENT_FLEET_ID` in `.env` (falls back to fleet-name-contains-"strike"); `/tournament fleet-info` shows what the key can see.

### Meta name ↔ whitelist coupling

Arena whitelists are built from `players.meta_username` at match-assignment time. A name change after assignment does not re-whitelist — a typo'd `/set-name` is the most likely way a player gets locked out of their match.

## Conventions

- Commands are files in `src/commands/` exporting `data` (SlashCommandBuilder) + `execute`; they're auto-discovered and re-registered to the guild on every boot (guild-scoped via `GUILD_ID`).
- All player/staff replies are ephemeral embeds; user-visible notifications go through best-effort DM helpers (`notifyUser`) that swallow closed-DM errors — never rely on DMs alone for critical info (ping in-channel).
- Staff gating: `isStaff()` from `StaffService.ts` (hardcoded role IDs + `ADMIN_IDS` env bypass), checked at the top of staff commands.
- The owner has a standing instruction: commit and push finished, verified work to `origin/main` (verify `npx tsc` and the smoke test first; never push a broken build).
