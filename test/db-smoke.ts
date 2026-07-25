/**
 * Standalone DB smoke test — run with: npx ts-node test/db-smoke.ts
 * Not part of the tsc build (tsconfig only includes src/).
 */
import assert from 'assert';
import os from 'os';
import path from 'path';
import fs from 'fs';
import { DatabaseService } from '../src/services/Database';
import { TournamentEngine } from '../src/services/TournamentEngine';

const tmpPath = path.join(os.tmpdir(), `strike-db-smoke-${Date.now()}.db`);
const db = new DatabaseService(tmpPath);

try {
    // Players
    db.setPlayer('alice', 'AliceMeta');
    db.setPlayer('bob', 'BobMeta');
    db.setPlayer('carol', 'CarolMeta');

    const t = db.createTournament('Smoke Test Cup', 3, 'alice');

    // joinTeam race guard: second claim on the same open slot must fail
    const team = db.createTeam(t.id, 'Team Rocket', 'alice');
    assert.strictEqual(db.joinTeam(team.id, 'bob'), true, 'first join should succeed');
    assert.strictEqual(db.joinTeam(team.id, 'carol'), false, 'second join must be rejected');
    assert.strictEqual(db.getTeam(team.id)!.player2_discord_id, 'bob', 'bob keeps the slot');
    assert.strictEqual(db.joinTeam(99999, 'carol'), false, 'joining a missing team fails');

    // leaveTeam: member leaving reports remaining leader
    let res = db.leaveTeam(team.id, 'bob');
    assert.strictEqual(res.outcome, 'removed');
    assert.strictEqual(res.remainingPartnerId, 'alice');

    // leaveTeam: leader leaving with a partner promotes the partner
    assert.strictEqual(db.joinTeam(team.id, 'bob'), true);
    res = db.leaveTeam(team.id, 'alice');
    assert.strictEqual(res.outcome, 'promoted');
    assert.strictEqual(res.remainingPartnerId, 'bob');
    assert.strictEqual(db.getTeam(team.id)!.player1_discord_id, 'bob');
    assert.strictEqual(db.getTeam(team.id)!.player2_discord_id, null);

    // leaveTeam: solo creator leaving deletes the team
    res = db.leaveTeam(team.id, 'bob');
    assert.strictEqual(res.outcome, 'deleted');
    assert.strictEqual(db.getTeam(team.id), undefined);

    // leaveTeam: non-member is a noop
    const team2 = db.createTeam(t.id, 'Team Plasma', 'alice');
    res = db.leaveTeam(team2.id, 'carol');
    assert.strictEqual(res.outcome, 'noop');

    // Processed events: mark/has/cleanup round-trip
    assert.strictEqual(db.hasProcessedEvent('evt-1'), false);
    db.markEventProcessed('evt-1');
    assert.strictEqual(db.hasProcessedEvent('evt-1'), true);
    db.cleanupProcessedEvents(3600_000); // 1h TTL — fresh event survives
    assert.strictEqual(db.hasProcessedEvent('evt-1'), true);
    db.cleanupProcessedEvents(-1); // cutoff 1ms in the future — purges even same-millisecond rows
    assert.strictEqual(db.hasProcessedEvent('evt-1'), false);

    // Pending results: upsert replaces, due-query respects locks_at, delete works
    const team3 = db.createTeam(t.id, 'Team Aqua', 'alice');
    db.joinTeam(team3.id, 'bob');
    const match = db.createMatch(t.id, 111, 1, team2.id, team3.id);

    db.upsertPendingResult(match.id, team2.id, Date.now() + 60_000);
    assert.strictEqual(db.getPendingResult(match.id)!.winner_team_id, team2.id);
    assert.strictEqual(db.getDuePendingResults(Date.now()).length, 0, 'future lock not due yet');

    db.upsertPendingResult(match.id, team3.id, Date.now() - 1); // redo flipped the winner, now due
    const due = db.getDuePendingResults(Date.now());
    assert.strictEqual(due.length, 1);
    assert.strictEqual(due[0].winner_team_id, team3.id, 'latest winner replaces the old one');

    db.deletePendingResult(match.id);
    assert.strictEqual(db.getPendingResult(match.id), undefined);

    // Round-win counting: starts 0-0, increments per side
    assert.strictEqual(match.team1_round_wins, 0);
    assert.strictEqual(match.team2_round_wins, 0);
    let m = db.addRoundWin(match.id, 1);
    m = db.addRoundWin(match.id, 2);
    m = db.addRoundWin(match.id, 1);
    assert.strictEqual(m.team1_round_wins, 2);
    assert.strictEqual(m.team2_round_wins, 1);

    // roundsToWin: the grand final (highest Challonge round) runs one step
    // longer than the rest of the bracket. Only needs the db, so the client
    // can be omitted.
    const engine = new TournamentEngine(db, null as any);
    const semi = db.createMatch(t.id, 222, 1, team2.id, team3.id);
    const grandFinal = db.createMatch(t.id, 333, 3, team2.id, team3.id);
    const losers = db.createMatch(t.id, 444, -1, team2.id, team3.id);
    assert.strictEqual(engine.roundsToWin(t, semi), 2, 'Bo3 elsewhere in the bracket');
    assert.strictEqual(engine.roundsToWin(t, losers), 2, 'losers bracket is not the final');
    assert.strictEqual(engine.roundsToWin(t, grandFinal), 3, 'grand final is Bo5');

    // A single-round bracket (/test-match) has no final to promote
    const solo = db.createTournament('One Off', 1, 'alice');
    const soloMatch = db.createMatch(solo.id, 555, 1, team2.id, team3.id);
    assert.strictEqual(engine.roundsToWin(solo, soloMatch), 1, 'Bo1 test match stays one round');

    console.log('db-smoke: all assertions passed');
} finally {
    db.close();
    try { fs.unlinkSync(tmpPath); } catch {}
}
