import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { TournamentRow, TeamRow, MatchRow } from '../services/Database';
import { ALL_ARENAS } from '../services/OrionDriftApi';

const ARENA_DISPLAY: Record<string, string> = {};
for (const a of ALL_ARENAS) ARENA_DISPLAY[a.key] = a.display;

// How long a match may go without a recorded round before staff are alerted
// to award a forfeit. Override with MATCH_FORFEIT_MINUTES in .env.
export const MATCH_FORFEIT_MINUTES = parseInt(process.env.MATCH_FORFEIT_MINUTES ?? '', 10) || 20;

// ── Tournament Registration Embed ──────────────────────────────────────

export interface RegistrationEmbedState {
    closed?: boolean;
    note?: string;
}

export function buildRegistrationEmbed(
    tournament: TournamentRow,
    teams: TeamRow[],
    state: RegistrationEmbedState = {},
): EmbedBuilder {
    const fullTeams = teams.filter(t => t.player2_discord_id !== null);
    const openTeams = teams.filter(t => t.player2_discord_id === null);
    const totalPlayers = fullTeams.length * 2 + openTeams.length;

    const description = state.closed
        ? `**Format:** Double Elimination — 2v2\n` +
          `**Best of:** ${tournament.best_of}\n\n` +
          (state.note ?? 'Registration is closed.')
        : `**Format:** Double Elimination — 2v2\n` +
          `**Best of:** ${tournament.best_of}\n\n` +
          `Sign up below to compete! You need to set your Meta username with \`/set-name\` before registering.\n\n` +
          `Create a team, join one that needs a partner, or invite a friend with \`/signup partner:@friend\`.\n\n` +
          `❓ New here? Run \`/help\` for a quick guide.`;

    const embed = new EmbedBuilder()
        .setTitle(`🏆 ${tournament.name}`)
        .setDescription(description)
        .setColor(state.closed ? '#95A5A6' : '#FFD700')
        .addFields(
            { name: '👥 Full Teams', value: `${fullTeams.length}`, inline: true },
            { name: '🔍 Looking for Partner', value: `${openTeams.length}`, inline: true },
            { name: '🎮 Total Players', value: `${totalPlayers}`, inline: true },
        )
        .setFooter({
            text: `Tournament ID: ${tournament.id} • Registration is ${state.closed ? 'closed' : 'open'}`,
        })
        .setTimestamp();

    if (fullTeams.length > 0) {
        const shown = fullTeams.slice(0, 15).map((t, i) => `${i + 1}. **${t.team_name}**`);
        if (fullTeams.length > 15) shown.push(`…and ${fullTeams.length - 15} more`);
        embed.addFields({ name: '✅ Registered Teams', value: shown.join('\n'), inline: false });
    }

    if (openTeams.length > 0 && !state.closed) {
        const shown = openTeams.slice(0, 10).map(t => `• **${t.team_name}** — <@${t.player1_discord_id}> (needs 1 more)`);
        if (openTeams.length > 10) shown.push(`…and ${openTeams.length - 10} more`);
        embed.addFields({ name: '🔎 Teams Looking for a Partner', value: shown.join('\n'), inline: false });
    }

    return embed;
}

export function buildRegistrationButtons(): ActionRowBuilder<ButtonBuilder> {
    return new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
            .setCustomId('tournament_register')
            .setLabel('🎮 Register')
            .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
            .setCustomId('tournament_view_teams')
            .setLabel('📋 View Teams')
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId('tournament_withdraw')
            .setLabel('🚪 Withdraw')
            .setStyle(ButtonStyle.Danger),
    );
}

// ── Check-In Embed ─────────────────────────────────────────────────────

export interface CheckInEmbedState {
    closed?: boolean;
    note?: string;
}

export function buildCheckInEmbed(
    tournament: TournamentRow,
    checkedIn: TeamRow[],
    waiting: TeamRow[],
    state: CheckInEmbedState = {},
): EmbedBuilder {
    const total = checkedIn.length + waiting.length;
    const teamList = (teams: TeamRow[]) => {
        const shown = teams.slice(0, 15).map(t => `• **${t.team_name}**`);
        if (teams.length > 15) shown.push(`…and ${teams.length - 15} more`);
        return shown.join('\n');
    };

    const embed = new EmbedBuilder()
        .setTitle(`📣 ${tournament.name} — Check In`)
        .setColor(state.closed ? '#95A5A6' : '#FFD700')
        .setDescription(
            state.closed
                ? (state.note ?? 'Check-in is closed.')
                : `**${checkedIn.length}/${total}** teams checked in — ` +
                  `either player can click the button for the whole team.\n` +
                  `-# Teams that haven't checked in when staff start the bracket are removed.`
        );

    if (checkedIn.length > 0) {
        embed.addFields({ name: `✅ Checked In (${checkedIn.length})`, value: teamList(checkedIn), inline: true });
    }
    if (waiting.length > 0) {
        embed.addFields({ name: `⏳ Waiting (${waiting.length})`, value: teamList(waiting), inline: true });
    }

    return embed;
}

export function buildCheckInButton(): ActionRowBuilder<ButtonBuilder> {
    return new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
            .setCustomId('tournament_checkin')
            .setLabel('✅ Check In')
            .setStyle(ButtonStyle.Success),
    );
}

// ── Match Found Embed ──────────────────────────────────────────────────

export function buildMatchFoundEmbed(
    matchId: number,
    team1: TeamRow,
    team2: TeamRow,
    arenaKey: string,
    team1Players: string[],
    team2Players: string[],
    bestOf: number,
): EmbedBuilder {
    const arenaName = ARENA_DISPLAY[arenaKey] ?? arenaKey;
    const roster = (players: string[]) =>
        players.filter(p => p.length > 0).join(', ') || '—';

    // Kept to a title + three lines: this fires for every match of the event,
    // so a field grid pushes everything else out of the channel.
    return new EmbedBuilder()
        .setTitle(`⚔️ Match #${matchId} · Bo${bestOf} · ${arenaName}`)
        .setColor('#FF6B35')
        .setDescription(
            `🔵 **${team1.team_name}** — ${roster(team1Players)}\n` +
            `🟠 **${team2.team_name}** — ${roster(team2Players)}\n` +
            `-# Head to the arena — results are detected automatically. ` +
            `No round in ${MATCH_FORFEIT_MINUTES} min may be forfeited. ` +
            `Can't get in? Check \`/set-name\`.`
        );
}

// ── Match Result Embed ─────────────────────────────────────────────────

export function buildMatchResultEmbed(
    winnerTeam: TeamRow,
    loserTeam: TeamRow,
    scoresCsv: string,
    arenaKey: string,
    matchId: number,
): EmbedBuilder {
    const arenaName = ARENA_DISPLAY[arenaKey] ?? arenaKey;

    return new EmbedBuilder()
        .setColor('#00FF7F')
        .setDescription(
            `🏁 **${winnerTeam.team_name}** def. ${loserTeam.team_name} — **${scoresCsv || 'N/A'}**\n` +
            `-# Match #${matchId} · ${arenaName}`
        );
}

// ── Tournament Complete Embed ──────────────────────────────────────────

export function buildChampionEmbed(
    tournament: TournamentRow,
    champion: TeamRow,
    runnerUp?: TeamRow,
): EmbedBuilder {
    const embed = new EmbedBuilder()
        .setTitle('🏆 TOURNAMENT COMPLETE 🏆')
        .setColor('#FFD700')
        .setDescription(`**${tournament.name}** has concluded!`)
        .addFields(
            { name: '🥇 Champion', value: `**${champion.team_name}**`, inline: true },
        )
        .setTimestamp();

    if (runnerUp) {
        embed.addFields({ name: '🥈 Runner Up', value: runnerUp.team_name, inline: true });
    }

    return embed;
}

// ── Bracket Summary Embed ──────────────────────────────────────────────

export function buildBracketSummaryEmbed(
    tournament: TournamentRow,
    matches: MatchRow[],
    teamMap: Map<number, TeamRow>,
): EmbedBuilder {
    const embed = new EmbedBuilder()
        .setTitle(`📊 ${tournament.name} — Bracket`)
        .setColor('#5865F2')
        .setTimestamp();

    if (tournament.challonge_url) {
        embed.setURL(tournament.challonge_url);
        embed.setDescription(`[🔗 View full bracket on Challonge](${tournament.challonge_url})`);
    }

    // Group matches by round
    const byRound = new Map<number, MatchRow[]>();
    for (const m of matches) {
        const arr = byRound.get(m.round) || [];
        arr.push(m);
        byRound.set(m.round, arr);
    }

    const sortedRounds = [...byRound.keys()].sort((a, b) => a - b);

    for (const round of sortedRounds) {
        const roundMatches = byRound.get(round)!;
        const roundLabel = round > 0 ? `Winners Round ${round}` : `Losers Round ${Math.abs(round)}`;

        const lines = roundMatches.slice(0, 8).map(m => {
            const t1 = m.team1_id ? teamMap.get(m.team1_id) : null;
            const t2 = m.team2_id ? teamMap.get(m.team2_id) : null;
            const t1Name = t1?.team_name ?? 'TBD';
            const t2Name = t2?.team_name ?? 'TBD';

            const statusIcon = m.status === 'completed' ? '✅' : m.status === 'active' ? '🔴 LIVE' : '⏳';
            const score = m.scores_csv || '';

            if (m.status === 'completed') {
                const winnerName = m.winner_team_id ? teamMap.get(m.winner_team_id)?.team_name ?? '?' : '?';
                return `${statusIcon} ~~${t1Name === winnerName ? t2Name : t1Name}~~ vs **${winnerName}** ${score}`;
            }

            return `${statusIcon} ${t1Name} vs ${t2Name}`;
        });

        if (lines.length > 0) {
            embed.addFields({ name: roundLabel, value: lines.join('\n'), inline: false });
        }
    }

    return embed;
}

// ── Tournament Status Embed ────────────────────────────────────────────

export function buildTournamentStatusEmbed(
    tournament: TournamentRow,
    teamCount: number,
    activeMatchCount: number,
    completedMatchCount: number,
    totalMatchCount: number,
): EmbedBuilder {
    const statusEmoji: Record<string, string> = {
        draft: '📝',
        registration: '📋',
        closed: '🔒',
        checkin: '📣',
        active: '🔴',
        paused: '⏸️',
        completed: '✅',
        cancelled: '❌',
    };

    return new EmbedBuilder()
        .setTitle(`${statusEmoji[tournament.status] ?? '❓'} ${tournament.name}`)
        .setColor(tournament.status === 'active' ? '#FF0000' : '#5865F2')
        .addFields(
            { name: 'Status', value: tournament.status.toUpperCase(), inline: true },
            { name: 'Format', value: `Double Elimination • 2v2 • Bo${tournament.best_of}`, inline: true },
            { name: 'Teams', value: `${teamCount}`, inline: true },
            { name: 'Matches', value: `${completedMatchCount}/${totalMatchCount} complete`, inline: true },
            { name: 'Active', value: `${activeMatchCount} live`, inline: true },
            { name: 'Station', value: tournament.station_name ?? 'Not set', inline: true },
        )
        .setTimestamp();
}
