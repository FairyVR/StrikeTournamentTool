/**
 * Standalone DB smoke test — run with: npx ts-node test/db-smoke.ts
 * Not part of the tsc build (tsconfig only includes src/).
 */
import assert from 'assert';
import os from 'os';
import path from 'path';
import fs from 'fs';
import { DatabaseService } from '../src/services/Database';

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

    console.log('db-smoke: all assertions passed');
} finally {
    db.close();
    try { fs.unlinkSync(tmpPath); } catch {}
}
