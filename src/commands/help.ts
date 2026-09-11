import {
    SlashCommandBuilder,
    ChatInputCommandInteraction,
    EmbedBuilder,
} from 'discord.js';
import { isStaff } from '../services/StaffService';
import { MATCH_FORFEIT_MINUTES } from '../utils/embeds';

export const data = new SlashCommandBuilder()
    .setName('help')
    .setDescription('How to use the tournament bot')
    .addStringOption(option =>
        option
            .setName('topic')
            .setDescription('What do you want help with?')
            .setRequired(false)
            .addChoices(
                { name: 'Getting started / signing up', value: 'signup' },
                { name: 'Playing your matches', value: 'matches' },
                { name: 'Teams: partners, invites, withdrawing', value: 'teams' },
                { name: 'Staff: running a tournament', value: 'staff' },
            )
    );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const topic = interaction.options.getString('topic');

    switch (topic) {
        case 'signup': return reply(interaction, buildSignupEmbed());
        case 'matches': return reply(interaction, buildMatchesEmbed());
        case 'teams': return reply(interaction, buildTeamsEmbed());
        case 'staff': {
            const member = interaction.guild?.members.cache.get(interaction.user.id);
            if (!(await isStaff(interaction.user.id, member))) {
                await interaction.reply({ content: '❌ The staff guide is only visible to staff.', ephemeral: true });
                return;
            }
            return reply(interaction, buildStaffEmbed());
        }
        default: return reply(interaction, buildOverviewEmbed());
    }
}

async function reply(interaction: ChatInputCommandInteraction, embed: EmbedBuilder): Promise<void> {
    await interaction.reply({ embeds: [embed], ephemeral: true });
}

// ── Overview ────────────────────────────────────────────────────────────

function buildOverviewEmbed(): EmbedBuilder {
    return new EmbedBuilder()
        .setTitle('📖 Tournament Bot — Quick Guide')
        .setColor('#5865F2')
        .setDescription(
            'This bot runs 2v2 double-elimination Orion Drift tournaments. ' +
            'Everything below is also available in detail via `/help topic:<...>`.'
        )
        .addFields(
            {
                name: '1️⃣ Before anything: link your Meta name',
                value:
                    'Run `/set-name <your_meta_username>` — **exactly** as it appears in game. ' +
                    'This is what gets you through the arena whitelist. A typo means you can\'t enter your matches!',
                inline: false,
            },
            {
                name: '2️⃣ Sign up',
                value:
                    '`/signup` — create a team, join one looking for a partner, or use ' +
                    '`/signup partner:@friend` to invite a specific teammate. ' +
                    'You can also use the **Register** button on the tournament post.',
                inline: false,
            },
            {
                name: '3️⃣ Play',
                value:
                    'When your match is ready you\'ll get **pinged in the results channel** (and DM\'d). ' +
                    'Head to the arena shown — only your match\'s four players can enter. ' +
                    'The bot detects the result automatically; no need to report scores.',
                inline: false,
            },
            {
                name: '🔎 Useful commands',
                value:
                    '`/my-matches` — your upcoming & past matches\n' +
                    '`/bracket` — bracket summary + Challonge link\n' +
                    '`/withdraw` — leave the tournament (while registration is open)',
                inline: false,
            },
        )
        .setFooter({ text: 'More detail: /help topic:signup • matches • teams' })
        .setTimestamp();
}

// ── Signing up ──────────────────────────────────────────────────────────

function buildSignupEmbed(): EmbedBuilder {
    return new EmbedBuilder()
        .setTitle('📝 Help — Getting Started & Signing Up')
        .setColor('#FFD700')
        .addFields(
            {
                name: 'Step 1: /set-name (required)',
                value:
                    'Link your Meta username with `/set-name <username>` before registering. ' +
                    '⚠️ It must match your in-game name **exactly** (capitalization included) — ' +
                    'it\'s used to whitelist you into arenas. No commas allowed.\n' +
                    'Fix a typo by running `/set-name` again — but do it **before** your match is assigned.',
                inline: false,
            },
            {
                name: 'Step 2: /signup',
                value:
                    '• **No open teams?** You\'ll be asked for a team name — you become an open team waiting for a partner.\n' +
                    '• **Teams looking for a partner?** Pick one from the menu to join instantly, or create your own.\n' +
                    '• **Have a teammate already?** Use `/signup partner:@friend` — they\'ll get an Accept/Decline invite. ' +
                    'They need to run `/set-name` first!',
                inline: false,
            },
            {
                name: 'When registration closes',
                value:
                    'Teams still missing a partner are removed (you\'ll get a DM if that happens to you). ' +
                    'Only full 2-player teams enter the bracket.',
                inline: false,
            },
        )
        .setTimestamp();
}

// ── Matches ─────────────────────────────────────────────────────────────

function buildMatchesEmbed(): EmbedBuilder {
    return new EmbedBuilder()
        .setTitle('⚔️ Help — Playing Your Matches')
        .setColor('#FF6B35')
        .addFields(
            {
                name: 'When is my match?',
                value:
                    'Matches are assigned automatically as arenas free up. When yours is ready, ' +
                    'you\'ll be **pinged in the results channel** with the arena name, and DM\'d if your DMs are open. ' +
                    '`/my-matches` shows your current and past matches any time.',
                inline: false,
            },
            {
                name: 'Getting into the arena',
                value:
                    'Go to the arena named in your match post — it\'s whitelisted so **only the four players ' +
                    'in the match can enter**. If the arena won\'t let you in, your Meta name probably doesn\'t match ' +
                    'your `/set-name` — tell a staff member right away.',
                inline: false,
            },
            {
                name: 'Scores & advancing',
                value:
                    'The bot detects the match result automatically — **no score reporting needed**. ' +
                    'Results lock in after a short countdown (posted in the results channel) — if you have to ' +
                    'redo the last point, just replay it: the new result replaces the old one automatically. ' +
                    'It\'s double elimination: one loss sends you to the losers bracket, you\'re only out after two. ' +
                    'Watch `/bracket` or Challonge to follow along.\n' +
                    `⏰ **Forfeit rule:** if no round is recorded within ${MATCH_FORFEIT_MINUTES} minutes of your match being called, staff may award a forfeit — so head to your arena promptly!`,
                inline: false,
            },
            {
                name: 'Something went wrong?',
                value:
                    'Result not detected, wrong winner recorded, or a no-show opponent? ' +
                    'Ping staff — they can record results manually with `/force-result`.',
                inline: false,
            },
        )
        .setTimestamp();
}

// ── Teams ───────────────────────────────────────────────────────────────

function buildTeamsEmbed(): EmbedBuilder {
    return new EmbedBuilder()
        .setTitle('🤝 Help — Teams, Partners & Withdrawing')
        .setColor('#00FF7F')
        .addFields(
            {
                name: 'Inviting a specific partner',
                value:
                    '`/signup partner:@friend` creates your team and posts an invite only they can accept. ' +
                    'If they decline (or haven\'t accepted yet), your team stays open — anyone can still fill the slot.',
                inline: false,
            },
            {
                name: 'Joining an open team',
                value:
                    'Run `/signup` and pick a team from the "looking for a partner" list. ' +
                    'The team creator gets notified when you join. First come, first served!',
                inline: false,
            },
            {
                name: 'Withdrawing',
                value:
                    '`/withdraw` (or the Withdraw button on the tournament post) removes you while registration is open. ' +
                    'If you leave a full team, your teammate is notified and the team reopens for a new partner. ' +
                    '⚠️ Once registration closes, you can\'t withdraw yourself — talk to staff.',
                inline: false,
            },
            {
                name: 'One team per player',
                value: 'You can only be on one team per tournament. To switch teams, `/withdraw` first, then sign up again.',
                inline: false,
            },
        )
        .setTimestamp();
}

// ── Staff ───────────────────────────────────────────────────────────────

function buildStaffEmbed(): EmbedBuilder {
    return new EmbedBuilder()
        .setTitle('🛠️ Help — Running a Tournament (Staff)')
        .setColor('#E74C3C')
        .addFields(
            {
                name: 'Event-day flow',
                value:
                    '1. `/tournament create name:<name>` — makes the Challonge bracket\n' +
                    '2. `/tournament open` — posts the registration embed **in the current channel**\n' +
                    '3. `/tournament close` — optional: locks signups early, removes incomplete teams\n' +
                    '4. `/preflight` — run this before you start: API key, bracket, rosters, ' +
                    'missing/invalid Meta names, and leftover arena whitelists, in one answer\n' +
                    '5. `/tournament checkin` — ~15 min before start: pings everyone and posts a Check In ' +
                    'button. Either teammate can click. `team:<name>` checks someone in manually.\n' +
                    '6. `/tournament start` — pick fleet → station → arenas. **Removes any team that ' +
                    'never checked in.** Run it **in the channel where match announcements should go** — ' +
                    'that channel becomes the results channel.',
                inline: false,
            },
            {
                name: 'During the event',
                value:
                    '`/tournament status` — live overview with active matches\n' +
                    '`/force-result match:<id> winner:<team>` — record a result manually (no-shows, missed detection). ' +
                    'Works on **already-completed** matches too: the bracket is reopened on Challonge and anything ' +
                    'the wrong result advanced is rolled back and re-assigned.\n' +
                    '`/blacklist add user:@x reason:<why>` — ban a player from all tournaments (also pulls them out ' +
                    'of the current one); `/blacklist remove` / `list`\n' +
                    '`/tournament pause` / `resume` — stop/restart score polling\n' +
                    '`/verify` — check what\'s actually whitelisted on a station',
                inline: false,
            },
            {
                name: 'Good to know',
                value:
                    '• Detected results lock in after a grace window (default 2 min) so redone points ' +
                    'auto-correct; `/force-result` locks in immediately.\n' +
                    '• More arenas selected at start = more simultaneous matches.\n' +
                    '• Whitelists only touch the arenas you selected; they clear automatically per match and at the end.\n' +
                    '• `/tournament fleet-info` shows the configured fleet and its stations.\n' +
                    '• Bot restarts are safe mid-tournament: polling resumes and results aren\'t double-counted.\n' +
                    '• `/clear-all` nukes whitelists on every station in the fleet — end-of-event reset.\n' +
                    '• `/tournament cleanup` — after the event, deletes the bot\'s match messages from the results channel.',
                inline: false,
            },
        )
        .setTimestamp();
}
