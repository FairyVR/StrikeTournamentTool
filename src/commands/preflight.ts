import { SlashCommandBuilder, ChatInputCommandInteraction, EmbedBuilder } from 'discord.js';
import { isStaff } from '../services/StaffService';
import { TournamentClient } from '../index';
import { pickFleetAndStation } from '../utils/station-picker';
import {
    isConfigured,
    verifyWhitelist,
    arenaDisplayName,
    STRIKE_LE_ARENAS,
} from '../services/OrionDriftApi';
import { getParticipants } from '../services/ChallongeService';

export const data = new SlashCommandBuilder()
    .setName('preflight')
    .setDescription('Event-day readiness check: API, bracket, rosters, Meta names, arenas (staff only)')
    .addIntegerOption(opt =>
        opt.setName('tournament').setDescription('Tournament ID').setRequired(false));

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const member = interaction.guild?.members.cache.get(interaction.user.id);
    if (!await isStaff(interaction.user.id, member)) {
        await interaction.reply({ content: '❌ You do not have permission to use this command.', ephemeral: true });
        return;
    }

    await interaction.deferReply({ ephemeral: true });

    const client = interaction.client as TournamentClient;
    const db = client.database;
    const id = interaction.options.getInteger('tournament');
    const tournament = id
        ? db.getTournament(id)
        : db.getActiveTournament() ?? db.getAllTournaments()[0];

    if (!tournament) {
        await interaction.editReply('❌ No tournament found. Create one with `/tournament create`.');
        return;
    }

    const lines: string[] = [];
    let blockers = 0;
    const ok = (s: string) => lines.push(`✅ ${s}`);
    const warn = (s: string) => lines.push(`⚠️ ${s}`);
    const fail = (s: string) => { blockers++; lines.push(`❌ ${s}`); };

    // ── Orion Drift API ──
    if (isConfigured()) ok('Orion Drift API key is set.');
    else fail('No `ORION_DRIFT_API_KEY` — whitelists will be mocked, nobody gets into an arena.');

    // ── Challonge ──
    if (!tournament.challonge_id) {
        warn('No Challonge bracket linked yet.');
    } else {
        try {
            const participants = await getParticipants(tournament.challonge_id);
            ok(`Challonge bracket reachable (${participants.length} participants seeded).`);
        } catch (err: any) {
            fail(`Challonge unreachable: ${err.message}`);
        }
    }

    // ── Rosters ──
    const teams = db.getFullTeams(tournament.id);
    const openTeams = db.getOpenTeams(tournament.id);

    if (teams.length < 2) fail(`Only **${teams.length}** complete team(s) — need at least 2.`);
    else ok(`**${teams.length}** complete teams (${teams.length * 2} players).`);

    if (openTeams.length > 0) {
        warn(`**${openTeams.length}** partnerless team(s) get dropped at close: ` +
            openTeams.map(t => t.team_name).join(', '));
    }

    // Meta names are what actually reach the arena whitelist — a missing or
    // comma-containing one locks that player out of their match.
    const nameProblems: string[] = [];
    for (const team of teams) {
        for (const pid of [team.player1_discord_id, team.player2_discord_id].filter(Boolean) as string[]) {
            const name = db.getPlayer(pid)?.meta_username;
            if (!name) nameProblems.push(`<@${pid}> (${team.team_name}) — no Meta name, needs \`/set-name\``);
            else if (name.includes(',')) nameProblems.push(`\`${name}\` (${team.team_name}) — comma breaks the whitelist`);
        }
    }
    if (nameProblems.length > 0) fail(`**${nameProblems.length}** player(s) can't be whitelisted:\n> ${nameProblems.join('\n> ')}`);
    else if (teams.length > 0) ok('Every rostered player has a usable Meta name.');

    // ── Check-in coverage ──
    if (tournament.status === 'checkin') {
        const checkedIn = db.getCheckedInTeams(tournament.id);
        const missing = db.getUncheckedTeams(tournament.id);
        if (missing.length > 0) {
            warn(`**${checkedIn.length}/${teams.length}** checked in. Dropped at start: ` +
                missing.map(t => t.team_name).join(', '));
        } else {
            ok(`All **${checkedIn.length}** teams checked in.`);
        }
    }

    // ── Station + arenas ──
    // Done last: the picker takes over the reply while it collects.
    if (isConfigured()) {
        const station = await pickFleetAndStation(interaction, {
            title: '🛫 Preflight — Select Station',
            description: `Pick the station you intend to run **${tournament.name}** on.`,
        });

        if (!station) return; // picker already reported the cancel/timeout

        try {
            const infos = await verifyWhitelist(
                station.stationId,
                station.stationName,
                STRIKE_LE_ARENAS.map(a => a.key),
            );
            const busy = infos.filter(i =>
                i.whitelistEnabled && (i.team0Players.length > 0 || i.team1Players.length > 0));

            if (busy.length > 0) {
                warn(`**${busy.length}/${infos.length}** arenas on ${station.stationName} still have a whitelist set ` +
                    `(${busy.map(b => arenaDisplayName(b.arenaKey)).join(', ')}) — they'll be skipped. ` +
                    `Clear leftovers with \`/clear-whitelist\`.`);
            } else {
                ok(`All **${infos.length}** Strike LE arenas on ${station.stationName} are clear.`);
            }

            const firstRound = Math.floor(teams.length / 2);
            const free = infos.length - busy.length;
            if (firstRound > free) {
                warn(`${firstRound} first-round matches vs **${free}** free arena(s) — ` +
                    `${firstRound - free} match(es) queue until an arena frees up.`);
            }
        } catch (err: any) {
            fail(`Couldn't read arena state from ${station.stationName}: ${err.message}`);
        }
    } else {
        warn('Skipped the arena check — no API key, so there is nothing real to read.');
    }

    const embed = new EmbedBuilder()
        .setTitle(blockers === 0 ? '🛫 Preflight — Ready' : `🛫 Preflight — ${blockers} Blocker(s)`)
        .setColor(blockers === 0 ? '#00FF7F' : '#E74C3C')
        .setDescription(`**${tournament.name}** (#${tournament.id}, ${tournament.status})\n\n${lines.join('\n')}`)
        .setTimestamp();

    await interaction.editReply({ embeds: [embed], components: [] });
}
