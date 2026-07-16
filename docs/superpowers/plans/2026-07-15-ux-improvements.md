# Tournament UX Improvements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Unify the tournament registration flow, make match/team notifications reliable, add partner invites, fix registration-embed lifecycle, and make score detection restart-safe.

**Architecture:** All registration/withdraw flow logic moves into a new shared module `src/utils/registration.ts`, consumed by both the `/signup`–`/withdraw` slash commands and the registration-message buttons (routed from the global interaction handlers in `src/index.ts`). Score-event dedup moves from an in-memory Map into a new `processed_events` SQLite table. Team-invite state is encoded in button custom IDs (`team_invite:<action>:<teamId>:<inviteeId>`) so invites survive restarts with no new tables.

**Tech Stack:** TypeScript, discord.js v14, better-sqlite3, ts-node. No test framework exists; verification is `npx tsc --noEmit` + a standalone DB smoke test (`test/db-smoke.ts`, run with ts-node, outside the `src` build root) + manual in-Discord/in-game testing by the user's testers.

**Note on process:** This project has no test infrastructure and most changes are discord.js interaction plumbing that can't be meaningfully unit-tested without a large mocking harness. Deviating from strict TDD: the pure DB logic (join race guard, leave/promote, processed events) gets a real automated smoke test; interaction flows are verified by compile + manual test checklist at the end.

**Commits:** The working tree already contains substantial uncommitted work by the user. Do NOT commit; leave staging decisions to the user.

---

## File Structure

- **Create** `src/utils/registration.ts` — shared registration/withdraw/invite flow:
  - `startRegistrationFlow(interaction, partner?)` — entry from `/signup` and Register button
  - `handleRegisterSelect(interaction)` — `register_team_select` menu (create/join)
  - `handleCreateTeamModal(interaction)` — `create_team_modal` and `create_team_modal:<partnerId>`
  - `handleInviteButton(interaction)` — `team_invite:accept|decline:<teamId>:<inviteeId>`
  - `withdrawPlayer(interaction)` — shared by `/withdraw` and Withdraw button; notifies remaining teammate
- **Rewrite** `src/commands/signup.ts` — thin wrapper: adds optional `partner` user option, calls `startRegistrationFlow`. Deletes the type-team-name-in-chat flow and its `awaitMessages` collector.
- **Rewrite** `src/commands/withdraw.ts` — thin wrapper over `withdrawPlayer`.
- **Modify** `src/index.ts` — button/select/modal handlers delegate to `registration.ts`; remove local `handleTournamentRegister`, `handleTeamSelect`, `handleCreateTeamModal`, `handleWithdrawButton`; keep `handleViewTeams`; drop `MessageContent` intent (nothing uses it after signup rewrite).
- **Modify** `src/services/Database.ts` — `joinTeam` becomes atomic (`WHERE player2_discord_id IS NULL`, returns boolean); `leaveTeam` returns what happened (`deleted` / `promoted` + remaining partner id); optional db-path constructor arg for tests; new `processed_events` table + `hasProcessedEvent` / `markEventProcessed` / `cleanupProcessedEvents`.
- **Modify** `src/services/TournamentEngine.ts` — match-ready channel message pings all four players in `content`; `closeRegistration` DMs removed solo players and finalizes the registration message; `startTournament`/`cancelTournament` finalize the registration message (buttons removed, status note).
- **Modify** `src/utils/embeds.ts` — registration embed: “+N more” past display caps, closed/live state variant; match-found embed takes player arrays and skips empty entries.
- **Modify** `src/services/ScorePoller.ts` — dedup via DB; skip events with a parseable timestamp older than the match’s `started_at`.
- **Create** `test/db-smoke.ts` — assertions for join race guard, leave/promote semantics, processed-event dedup.

---

### Task 1: Database layer (race guard, leave semantics, processed events, testability)

**Files:** Modify `src/services/Database.ts`; Create `test/db-smoke.ts`

- [ ] Constructor takes optional `dbPath` (default current `DB_PATH`).
- [ ] `joinTeam(teamId, discordId): boolean` — `UPDATE teams SET player2_discord_id = ? WHERE id = ? AND player2_discord_id IS NULL`, return `changes > 0`.
- [ ] `leaveTeam(teamId, discordId): { outcome: 'deleted' | 'promoted' | 'removed' | 'noop'; remainingPartnerId?: string }` — same branch logic as today, but reports which branch ran and who remains.
- [ ] New table `processed_events (event_key TEXT PRIMARY KEY, processed_at INTEGER NOT NULL)` + `hasProcessedEvent(key)`, `markEventProcessed(key)`, `cleanupProcessedEvents(olderThanMs)`.
- [ ] Write `test/db-smoke.ts` (temp DB file in os tmpdir): double-join returns false second time; leave as solo creator deletes; leave as leader promotes partner and reports partner id; processed-event mark/has/cleanup round-trip.
- [ ] Run: `npx ts-node test/db-smoke.ts` → all assertions pass. `npx tsc --noEmit` → clean (callers updated in later tasks; run at end of each task).

### Task 2: Embeds (display caps, closed state, empty player bullets)

**Files:** Modify `src/utils/embeds.ts`

- [ ] `buildRegistrationEmbed(tournament, teams, state?: { closed?: boolean; note?: string })` — when closed: footer “Registration is closed”, color grey, prepend `note` to description; full-team list shows first 15 then `…and N more`; open-team list first 10 then `…and N more`.
- [ ] `buildMatchFoundEmbed(matchId, team1, team2, arenaKey, team1Players: string[], team2Players: string[], bestOf)` — bullets only for non-empty names.
- [ ] Update the one caller (`TournamentEngine.assignMatchToArena`) in Task 4.

### Task 3: Shared registration module + thin commands + index wiring

**Files:** Create `src/utils/registration.ts`; Rewrite `src/commands/signup.ts`, `src/commands/withdraw.ts`; Modify `src/index.ts`

- [ ] `startRegistrationFlow(interaction, partner?)`: meta-name check → registration-tournament check → already-registered check → if `partner` given validate partner (not bot/self, has meta name, not already on a team) then `showModal('create_team_modal:<partnerId>')`; else if open teams exist reply ephemeral select menu (`register_team_select`: `create_new` + up to 24 `join_<id>`); else `showModal('create_team_modal')`. No deferral (modals require it).
- [ ] `handleRegisterSelect`: `create_new` → show modal; `join_<id>` → recheck registration open + not already registered + atomic `joinTeam`; on success update reply, DM team leader, `updateRegistrationEmbed`.
- [ ] `handleCreateTeamModal`: parse optional partner id from customId; validate name/tournament/not-registered; create team; ephemeral success reply; if partner: send public channel message `content: <@partner>` + invite embed + Accept/Decline buttons `team_invite:accept:<teamId>:<partnerId>` / `team_invite:decline:...`; `updateRegistrationEmbed`.
- [ ] `handleInviteButton`: only invitee may click (ephemeral rebuff otherwise); accept → recheck registration open, invitee meta name, invitee teamless, atomic join → edit invite message to completed state, buttons removed; decline → edit message to declined state, team stays open.
- [ ] `withdrawPlayer(interaction)`: find team, capture partner id before `leaveTeam`, DM remaining partner (“your team is open again”), reply ephemeral confirmation, `updateRegistrationEmbed`.
- [ ] `signup.ts`: add `partner` user option; call `startRegistrationFlow`. `withdraw.ts`: call `withdrawPlayer`.
- [ ] `index.ts`: route `tournament_register` → `startRegistrationFlow`; `tournament_withdraw` → `withdrawPlayer`; `team_invite:*` prefix → `handleInviteButton`; `register_team_select` → `handleRegisterSelect`; `create_team_modal*` prefix → `handleCreateTeamModal`; delete moved local handlers; remove `MessageContent` intent.
- [ ] `npx tsc --noEmit` → clean.

### Task 4: Engine notifications + registration message lifecycle

**Files:** Modify `src/services/TournamentEngine.ts`

- [ ] `assignMatchToArena`: channel message becomes `{ content: '<@id1> <@id2> <@id3> <@id4>', embeds: [matchFound] }`; pass player-name arrays to new embed signature. Keep DMs as secondary.
- [ ] `closeRegistration`: DM each deleted solo-team creator explaining removal; then `finalizeRegistrationMessage(tournamentId, 'closed')`.
- [ ] New `finalizeRegistrationMessage(tournamentId, state: 'closed' | 'live' | 'cancelled')`: edit stored registration message → closed-state embed (note per state, Challonge link when live), `components: []`. Called from `closeRegistration`, `startTournament` (after success), `cancelTournament`.
- [ ] `npx tsc --noEmit` → clean.

### Task 5: Restart-safe score poller

**Files:** Modify `src/services/ScorePoller.ts`

- [ ] Replace `processedEvents` Map with `db.hasProcessedEvent` / `db.markEventProcessed`; call `db.cleanupProcessedEvents(EVENT_TTL)` each poll.
- [ ] Stale-event guard: if `event.timestamp` and `match.started_at` both parse as dates and event < match start → skip (and mark processed).
- [ ] `npx tsc --noEmit` → clean.

### Task 6: Final verification

- [ ] `npx ts-node test/db-smoke.ts` passes; `npx tsc` full build clean.
- [ ] Self-review diff against this plan; produce manual test checklist for the user (registration flows, invites, pings, close/start lifecycle, restart-during-active-match dedup).

## Manual test checklist (user + testers, in Discord/in-game)

1. `/signup` with no open teams → team-name modal (no “type in chat”).
2. `/signup` with open teams → select menu; join path DMs the leader.
3. `/signup partner:@friend` → modal → public invite ping; accept completes team; decline leaves it open; non-invitee clicking gets rebuffed.
4. Register button on the embed behaves identically to `/signup`.
5. Withdraw (button and command) → remaining partner gets a DM, embed updates.
6. `/tournament close` with an incomplete team → that player gets a DM; registration message shows closed, no buttons.
7. `/tournament start` → registration message shows “bracket live” + Challonge link; match-ready message pings all four players in-channel.
8. In-game: play a match to completion → result detected once; restart the bot mid-active-match, replay nothing → no duplicate result on next poll.
