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
    const playerList = (players: string[]) =>
        players.filter(p => p.length > 0).map(p => `• ${p}`).join('\n') || '—';

    return new EmbedBuilder()
        .setTitle('⚔️ Match Ready!')
        .setColor('#FF6B35')
        .setFooter({ text: `⏰ Forfeit rule: if no round is recorded within ${MATCH_FORFEIT_MINUTES} minutes, staff may award a forfeit.` })
        .addFields(
            {
                name: `🔵 ${team1.team_name}`,
                value: playerList(team1Players),
                inline: true,
            },
            {
                name: 'VS',
                value: '⚡',
                inline: true,
            },
            {
                name: `🟠 ${team2.team_name}`,
                value: playerList(team2Players),
                inline: true,
            },
            {
                name: '🏟️ Arena',
                value: arenaName,
                inline: true,
            },
            {
                name: '🎯 Best of',
                value: `${bestOf}`,
                inline: true,
            },
            {
                name: '🆔 Match',
                value: `#${matchId}`,
                inline: true,
            },
        )
        .setDescription(
            'Head to the arena! The bot will detect the match result automatically.\n' +
            '-# Can\'t enter the arena? Your Meta name may not match `/set-name` — tell staff. More: `/help topic:Playing your matches`'
        )
        .setTimestamp();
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
        .setTitle('🏁 Match Complete!')
        .setColor('#00FF7F')
        .addFields(
            {
                name: '🏆 Winner',
                value: `**${winnerTeam.team_name}**`,
                inline: true,
            },
            {
                name: '💀 Defeated',
                value: loserTeam.team_name,
                inline: true,
            },
            {
                name: '📊 Score',
                value: scoresCsv || 'N/A',
                inline: true,
            },
            {
                name: '🏟️ Arena',
                value: arenaName,
                inline: true,
            },
            {
                name: '🆔 Match',
                value: `#${matchId}`,
                inline: true,
            },
        )
        .setTimestamp();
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
