import dotenv from 'dotenv';
dotenv.config();

import { fetchStations, fetchServerEvents } from '../src/services/OrionDriftApi';

// Read-only inspector for the station event feed — the same feed ScorePoller
// reads. Use it to confirm what a real Strike match actually emits (how many
// win events per series, their spacing, and whether `scores` is present)
// before trusting auto-scoring on event day.
//
//   npx ts-node scripts/dump-events.ts                     # list stations
//   npx ts-node scripts/dump-events.ts <stationId>         # dump win events
//   npx ts-node scripts/dump-events.ts <stationId> --all   # every event type
//   npx ts-node scripts/dump-events.ts <stationId> 1200_full_2

(async () => {
    const [stationId, ...rest] = process.argv.slice(2);

    if (!stationId) {
        const stations = await fetchStations();
        console.log(`${stations.length} online stations:\n`);
        for (const s of stations) {
            console.log(`  ${s.stationId}  ${s.stationName}  [${s.fleetName}]  ${s.playerCount}p`);
        }
        console.log('\nRe-run with a station ID to dump its events.');
        return;
    }

    const showAll = rest.includes('--all');
    const arenaFilter = rest.find(a => !a.startsWith('--'))?.toLowerCase();

    const events = await fetchServerEvents(stationId);
    console.log(`${events.length} gamemode_stopped events on ${stationId}\n`);

    let shown = 0;
    for (const e of events) {
        const trigger = e.event_trigger?.toLowerCase() ?? '';
        if (!showAll && !trigger.includes('match win')) continue;
        if (arenaFilter && e.slot_id?.toLowerCase() !== arenaFilter) continue;

        shown++;
        console.log(
            `idx=${e.idx}  ${e.timestamp ?? '(no timestamp)'}  arena=${e.slot_id}  ` +
            `trigger="${e.event_trigger}"  scores=${JSON.stringify(e.scores ?? null)}`
        );
    }

    if (shown === 0) {
        console.log('No matching events. Try --all to see what triggers this station actually emits.');
        return;
    }

    // Full payload of the newest match so unknown fields (round counters,
    // series info) are visible rather than silently dropped.
    console.log('\n--- newest matching event, full payload ---');
    const newest = events.filter(e => {
        const t = e.event_trigger?.toLowerCase() ?? '';
        return (showAll || t.includes('match win')) &&
            (!arenaFilter || e.slot_id?.toLowerCase() === arenaFilter);
    }).pop();
    console.log(JSON.stringify(newest, null, 2));
})();
