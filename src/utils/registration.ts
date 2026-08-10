import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonInteraction,
    ButtonStyle,
    ChatInputCommandInteraction,
    EmbedBuilder,
    ModalBuilder,
    ModalSubmitInteraction,
    StringSelectMenuBuilder,
    RepliableInteraction,
    StringSelectMenuInteraction,
    TextInputBuilder,
    TextInputStyle,
    User,
} from 'discord.js';
import type { TournamentClient } from '../index';
import { TeamRow, TournamentRow } from '../services/Database';
import { addAttendeeRole, removeAttendeeRole } from './attendeeRole';

// Custom IDs owned by this module:
//   register_team_select                          — create/join select menu
//   create_team_modal                             — team name modal (solo create)
//   create_team_modal:<partnerId>                 — team name modal (with partner invite)
//   team_invite:accept:<teamId>:<inviteeId>       — partner invite buttons
//   team_invite:decline:<teamId>:<inviteeId>
//   tournament_checkin                            — pre-start check-in button

type RegistrationEntry = ChatInputCommandInteraction | ButtonInteraction;

// ── Entry point (shared by /signup and the Register button) ────────────

export async function startRegistrationFlow(interaction: RegistrationEntry, partner?: User | null): Promise<void> {
    const client = interaction.client as TournamentClient;

    if (await blockedByBlacklist(interaction)) return;

    const player = client.database.getPlayer(interaction.user.id);
    if (!player) {
        await interaction.reply({
            content: '❌ You need to set your Meta username first!\n\nUse `/set-name <your_meta_username>` then come back and register.',
            ephemeral: true,
        });
        return;
    }

    const tournament = client.database.getRegistrationTournament();
    if (!tournament) {
        await interaction.reply({ content: '❌ No tournament is currently accepting registrations.', ephemeral: true });
        return;
    }

    const existingTeam = client.database.getTeamByPlayer(tournament.id, interaction.user.id);
    if (existingTeam) {
        const partnerInfo = existingTeam.player2_discord_id
            ? `Teammate: **${client.database.getPlayer(otherMemberId(existingTeam, interaction.user.id)!)?.meta_username ?? 'Unknown'}**`
            : '⏳ Waiting for a partner to join...';

        await interaction.reply({
            embeds: [
                new EmbedBuilder()
                    .setTitle('✅ Already Registered')
                    .setColor('#00FF7F')
                    .setDescription(`You're on team **${existingTeam.team_name}**.\n${partnerInfo}`)
                    .setTimestamp(),
            ],
            ephemeral: true,
        });
        return;
    }

    // Partner invite path: validate the partner, then go straight to the team name modal
    if (partner) {
        if (partner.bot) {
            await interaction.reply({ content: '❌ You can\'t team up with a bot.', ephemeral: true });
            return;
        }
        if (partner.id === interaction.user.id) {
            await interaction.reply({ content: '❌ You can\'t invite yourself — pick a partner.', ephemeral: true });
            return;
        }
        if (client.database.isBlacklisted(partner.id)) {
            await interaction.reply({
                content: `❌ **${partner.username}** is blacklisted from tournaments and can't be invited.`,
                ephemeral: true,
            });
            return;
        }
        const partnerPlayer = client.database.getPlayer(partner.id);
        if (!partnerPlayer) {
            await interaction.reply({
                content: `❌ **${partner.username}** hasn't linked their Meta username yet. Ask them to run \`/set-name\` first, then invite them again.`,
                ephemeral: true,
            });
            return;
        }
        const partnerTeam = client.database.getTeamByPlayer(tournament.id, partner.id);
        if (partnerTeam) {
            await interaction.reply({
                content: `❌ **${partnerPlayer.meta_username}** is already on team **${partnerTeam.team_name}**.`,
                ephemeral: true,
            });
            return;
        }

        await interaction.showModal(buildTeamNameModal(partner.id));
        return;
    }

    // No partner given: offer to join an open team, or create a new one
    const openTeams = client.database.getOpenTeams(tournament.id);

    if (openTeams.length === 0) {
        await interaction.showModal(buildTeamNameModal());
        return;
    }

    const options = [
        {
            label: '🆕 Create a new team',
            description: 'Start a new team and wait for a partner',
            value: 'create_new',
        },
        ...openTeams.slice(0, 24).map(t => {
            const leader = client.database.getPlayer(t.player1_discord_id);
            return {
                label: `Join: ${t.team_name}`.slice(0, 100),
                description: `Created by ${leader?.meta_username ?? 'Unknown'}`.slice(0, 100),
                value: `join_${t.id}`,
            };
        }),
    ];

    const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId('register_team_select')
            .setPlaceholder('Create a team or join an existing one...')
            .addOptions(options),
    );

    await interaction.reply({
        embeds: [
            new EmbedBuilder()
                .setTitle(`🎮 Register — ${tournament.name}`)
                .setColor('#FFD700')
                .setDescription(
                    `Welcome **${player.meta_username}**!\n\n` +
                    `There are **${openTeams.length}** team(s) looking for a partner.\n` +
                    `Create your own team or join one below.\n\n` +
                    `💡 Tip: use \`/signup partner:@friend\` to invite a specific teammate.`
                ),
        ],
        components: [row],
        ephemeral: true,
    });
}

// ── Select menu: create new team or join an open one ───────────────────

export async function handleRegisterSelect(interaction: StringSelectMenuInteraction): Promise<void> {
    const client = interaction.client as TournamentClient;
    const choice = interaction.values[0];

    // Re-checked here (and in the modal/invite handlers): the menu may have been
    // opened before staff blacklisted them, and custom IDs survive restarts.
    if (await blockedByBlacklist(interaction)) return;

    const tournament = client.database.getRegistrationTournament();
    if (!tournament) {
        await interaction.update({ content: '❌ Registration is closed.', embeds: [], components: [] });
        return;
    }

    if (choice === 'create_new') {
        await interaction.showModal(buildTeamNameModal());
        return;
    }

    if (!choice.startsWith('join_')) return;

    // Recheck: user may have registered elsewhere since the menu was shown
    const existing = client.database.getTeamByPlayer(tournament.id, interaction.user.id);
    if (existing) {
        await interaction.update({
            content: `✅ You're already on team **${existing.team_name}**.`,
            embeds: [],
            components: [],
        });
        return;
    }

    const teamId = parseInt(choice.replace('join_', ''), 10);
    const joined = client.database.joinTeam(teamId, interaction.user.id);
    if (!joined) {
        await interaction.update({ content: '❌ That team is no longer available.', embeds: [], components: [] });
        return;
    }

    const team = client.database.getTeam(teamId)!;
    const leader = client.database.getPlayer(team.player1_discord_id);
    const player = client.database.getPlayer(interaction.user.id);

    await addAttendeeRole(client, interaction.user.id);

    await interaction.update({
        embeds: [
            new EmbedBuilder()
                .setTitle('✅ Joined Team!')
                .setColor('#00FF7F')
                .addFields(
                    { name: 'Team', value: `**${team.team_name}**`, inline: true },
                    { name: 'Teammate', value: leader?.meta_username ?? 'Unknown', inline: true },
                    { name: 'Tournament', value: tournament.name, inline: true },
                )
                .setTimestamp(),
        ],
        components: [],
    });

    await notifyUser(
        client,
        team.player1_discord_id,
        `🎉 **${player?.meta_username ?? interaction.user.username}** has joined your team **${team.team_name}**! Your team is now complete.`,
    );

    await client.engine.updateRegistrationEmbed(tournament.id);
}

// ── Team name modal (solo create or partner invite) ────────────────────

export async function handleCreateTeamModal(interaction: ModalSubmitInteraction): Promise<void> {
    const client = interaction.client as TournamentClient;
    const partnerId = interaction.customId.includes(':') ? interaction.customId.split(':')[1] : null;

    if (await blockedByBlacklist(interaction)) return;

    const teamName = interaction.fields.getTextInputValue('team_name_input').trim();
    if (!teamName || teamName.length > 32) {
        await interaction.reply({ content: '❌ Invalid team name (1-32 characters).', ephemeral: true });
        return;
    }
    // Team names appear in comma-separated arena whitelists
    if (teamName.includes(',')) {
        await interaction.reply({ content: '❌ Team names can\'t contain commas.', ephemeral: true });
        return;
    }

    const tournament = client.database.getRegistrationTournament();
    if (!tournament) {
        await interaction.reply({ content: '❌ Registration is closed.', ephemeral: true });
        return;
    }

    const existing = client.database.getTeamByPlayer(tournament.id, interaction.user.id);
    if (existing) {
        await interaction.reply({ content: `✅ You're already on team **${existing.team_name}**.`, ephemeral: true });
        return;
    }

    const team = client.database.createTeam(tournament.id, teamName, interaction.user.id);
    const player = client.database.getPlayer(interaction.user.id);

    await addAttendeeRole(client, interaction.user.id);

    // Partner invite: post a public message pinging the partner with accept/decline
    if (partnerId) {
        const partnerTeam = client.database.getTeamByPlayer(tournament.id, partnerId);
        if (partnerTeam) {
            await interaction.reply({
                content:
                    `⚠️ Your team **${teamName}** was created, but your partner just joined **${partnerTeam.team_name}**, ` +
                    `so no invite was sent. Your team is open for anyone to join.`,
                ephemeral: true,
            });
            await client.engine.updateRegistrationEmbed(tournament.id);
            return;
        }

        const delivery = await sendInvite(interaction, client, tournament, team, partnerId, player?.meta_username);
        const deliveryNote =
            delivery === 'dm'
                ? `📬 <@${partnerId}> has been sent a DM invite — they need to accept it to complete the team.`
                : delivery === 'channel'
                    ? `⚠️ <@${partnerId}> has DMs disabled, so the invite was posted in this channel instead — they need to accept it to complete the team.`
                    : `⚠️ I couldn't DM <@${partnerId}> or post in this channel. Ask them to run \`/signup\` and join **${teamName}** from the team list.`;

        await interaction.reply({
            embeds: [
                new EmbedBuilder()
                    .setTitle('✅ Team Created!')
                    .setColor('#00FF7F')
                    .setDescription(`Your team **${teamName}** has been created!\n\n${deliveryNote}`)
                    .addFields({ name: 'Tournament', value: tournament.name, inline: true })
                    .setTimestamp(),
            ],
            ephemeral: true,
        });
        await client.engine.updateRegistrationEmbed(tournament.id);
        return;
    }

    await interaction.reply({
        embeds: [
            new EmbedBuilder()
                .setTitle('✅ Team Created!')
                .setColor('#00FF7F')
                .setDescription(
                    `Your team **${teamName}** has been created!\n\n` +
                    `Waiting for a partner to join your team...`
                )
                .addFields(
                    { name: 'Tournament', value: tournament.name, inline: true },
                    { name: 'Meta Name', value: player?.meta_username ?? 'Unknown', inline: true },
                )
                .setTimestamp(),
        ],
        ephemeral: true,
    });

    await client.engine.updateRegistrationEmbed(tournament.id);
}

// ── Partner invite buttons ──────────────────────────────────────────────

export async function handleInviteButton(interaction: ButtonInteraction): Promise<void> {
    const client = interaction.client as TournamentClient;
    // team_invite:<action>:<teamId>:<inviteeId>
    const [, action, teamIdRaw, inviteeId] = interaction.customId.split(':');
    const teamId = parseInt(teamIdRaw, 10);

    if (interaction.user.id !== inviteeId) {
        await interaction.reply({ content: '❌ This invite isn\'t for you.', ephemeral: true });
        return;
    }

    const team = client.database.getTeam(teamId);
    if (!team) {
        await interaction.update({
            embeds: [inviteResultEmbed('❌ Invite Expired', 'This team no longer exists.', '#95A5A6')],
            components: [],
        });
        return;
    }

    const tournament = client.database.getTournament(team.tournament_id);
    if (!tournament || tournament.status !== 'registration') {
        await interaction.update({
            embeds: [inviteResultEmbed('❌ Registration Closed', 'This tournament is no longer accepting registrations.', '#95A5A6')],
            components: [],
        });
        return;
    }

    if (action === 'decline') {
        await interaction.update({
            embeds: [
                inviteResultEmbed(
                    '🚫 Invite Declined',
                    `<@${inviteeId}> declined the invite to **${team.team_name}**.\nThe team is open for anyone to join.`,
                    '#E74C3C',
                ),
            ],
            components: [],
        });
        await notifyUser(client, team.player1_discord_id, `🚫 <@${inviteeId}> declined your invite to team **${team.team_name}**. Your team is still open for others to join.`);
        return;
    }

    // Accept
    if (await blockedByBlacklist(interaction)) return;

    const invitee = client.database.getPlayer(inviteeId);
    if (!invitee) {
        await interaction.reply({
            content: '❌ You need to set your Meta username first! Use `/set-name`, then click Accept again.',
            ephemeral: true,
        });
        return;
    }

    const existingTeam = client.database.getTeamByPlayer(tournament.id, inviteeId);
    if (existingTeam) {
        await interaction.update({
            embeds: [inviteResultEmbed('❌ Invite Void', `<@${inviteeId}> is already on team **${existingTeam.team_name}**.`, '#95A5A6')],
            components: [],
        });
        return;
    }

    const joined = client.database.joinTeam(teamId, inviteeId);
    if (!joined) {
        await interaction.update({
            embeds: [inviteResultEmbed('❌ Team Full', `**${team.team_name}** already found a partner.`, '#95A5A6')],
            components: [],
        });
        return;
    }

    const leader = client.database.getPlayer(team.player1_discord_id);

    await addAttendeeRole(client, inviteeId);

    await interaction.update({
        embeds: [
            inviteResultEmbed(
                '✅ Team Complete!',
                `**${team.team_name}** is locked in:\n• ${leader?.meta_username ?? 'Unknown'} (<@${team.player1_discord_id}>)\n• ${invitee.meta_username} (<@${inviteeId}>)`,
                '#00FF7F',
            ),
        ],
        components: [],
    });

    await notifyUser(client, team.player1_discord_id, `🎉 **${invitee.meta_username}** accepted your invite — team **${team.team_name}** is complete!`);
    await client.engine.updateRegistrationEmbed(tournament.id);
}

// ── Withdraw (shared by /withdraw and the Withdraw button) ─────────────

// ── Check-In ───────────────────────────────────────────────────────────

/**
 * Either teammate checking in marks the whole team present. No staff gate —
 * authorization is the team lookup: a non-participant has nothing to check in.
 */
export async function handleCheckInButton(interaction: ButtonInteraction): Promise<void> {
    const client = interaction.client as TournamentClient;

    const tournament = client.database.getCheckInTournament();
    if (!tournament) {
        await interaction.reply({ content: '❌ Check-in isn\'t open right now.', ephemeral: true });
        return;
    }

    const team = client.database.getTeamByPlayer(tournament.id, interaction.user.id);
    if (!team) {
        await interaction.reply({
            content: '❌ You\'re not on a team in this tournament, so there\'s nothing to check in.',
            ephemeral: true,
        });
        return;
    }

    const partnerId = otherMemberId(team, interaction.user.id);
    const partnerLine = partnerId ? `\nYour teammate <@${partnerId}> is covered too.` : '';

    if (!client.database.checkInTeam(team.id)) {
        await interaction.reply({
            content: `✅ **${team.team_name}** is already checked in — you're all set.`,
            ephemeral: true,
        });
        return;
    }

    await interaction.reply({
        embeds: [
            new EmbedBuilder()
                .setTitle('✅ Checked In')
                .setColor('#00FF7F')
                .setDescription(`**${team.team_name}** is checked in for **${tournament.name}**.${partnerLine}`)
                .setTimestamp(),
        ],
        ephemeral: true,
    });

    await client.engine.updateCheckInEmbed(tournament.id);
}

export async function withdrawPlayer(interaction: RegistrationEntry): Promise<void> {
    const client = interaction.client as TournamentClient;

    const tournament = client.database.getRegistrationTournament();
    if (!tournament) {
        await interaction.reply({ content: '❌ No tournament is currently accepting registrations.', ephemeral: true });
        return;
    }

    const team = client.database.getTeamByPlayer(tournament.id, interaction.user.id);
    if (!team) {
        await interaction.reply({ content: '❌ You are not registered for this tournament.', ephemeral: true });
        return;
    }

    const result = client.database.leaveTeam(team.id, interaction.user.id);

    await removeAttendeeRole(client, interaction.user.id);

    await interaction.reply({
        embeds: [
            new EmbedBuilder()
                .setTitle('🚪 Withdrawn')
                .setColor('#E74C3C')
                .setDescription(`You have been removed from **${tournament.name}**.`)
                .addFields({ name: 'Team', value: team.team_name, inline: true })
                .setTimestamp(),
        ],
        ephemeral: true,
    });

    if (result.remainingPartnerId) {
        const leaver = client.database.getPlayer(interaction.user.id);
        await notifyUser(
            client,
            result.remainingPartnerId,
            `⚠️ **${leaver?.meta_username ?? interaction.user.username}** withdrew from your team **${team.team_name}** ` +
            `in **${tournament.name}**. Your team is now looking for a partner again — others can join, or you can invite ` +
            `someone with \`/signup partner:@friend\` after withdrawing.`,
        );
    }

    await client.engine.updateRegistrationEmbed(tournament.id);
}

// ── Helpers ─────────────────────────────────────────────────────────────

/** Staff blacklist gate: replies with the reason and returns true when blocked. */
async function blockedByBlacklist(interaction: RepliableInteraction): Promise<boolean> {
    const client = interaction.client as TournamentClient;
    const entry = client.database.getBlacklistEntry(interaction.user.id);
    if (!entry) return false;

    await interaction.reply({
        content:
            `🚫 You are blacklisted from Strike tournaments${entry.reason ? `:\n> ${entry.reason}` : '.'}\n` +
            `Talk to staff if you think this is a mistake.`,
        ephemeral: true,
    });
    return true;
}

function buildTeamNameModal(partnerId?: string): ModalBuilder {
    return new ModalBuilder()
        .setCustomId(partnerId ? `create_team_modal:${partnerId}` : 'create_team_modal')
        .setTitle('Create Team')
        .addComponents(
            new ActionRowBuilder<TextInputBuilder>().addComponents(
                new TextInputBuilder()
                    .setCustomId('team_name_input')
                    .setLabel('Team Name')
                    .setStyle(TextInputStyle.Short)
                    .setMinLength(1)
                    .setMaxLength(32)
                    .setPlaceholder('Enter your team name...')
                    .setRequired(true),
            ),
        );
}

/**
 * Delivers a team invite: DM first (embed + Accept/Decline buttons),
 * falling back to a public channel post if the partner's DMs are closed.
 */
async function sendInvite(
    interaction: ModalSubmitInteraction,
    client: TournamentClient,
    tournament: TournamentRow,
    team: TeamRow,
    partnerId: string,
    inviterMetaName?: string,
): Promise<'dm' | 'channel' | 'failed'> {
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
            .setCustomId(`team_invite:accept:${team.id}:${partnerId}`)
            .setLabel('✅ Accept')
            .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
            .setCustomId(`team_invite:decline:${team.id}:${partnerId}`)
            .setLabel('🚫 Decline')
            .setStyle(ButtonStyle.Danger),
    );

    const embed = new EmbedBuilder()
        .setTitle('🤝 Team Invite')
        .setColor('#FFD700')
        .setDescription(
            `**${inviterMetaName ?? interaction.user.username}** (<@${interaction.user.id}>) invited you to join ` +
            `team **${team.team_name}** for **${tournament.name}**!`
        )
        .setFooter({ text: 'Accepting locks in the team • declining leaves it open for others' })
        .setTimestamp();

    // Preferred: DM the partner
    try {
        const partnerUser = await client.users.fetch(partnerId);
        await partnerUser.send({ embeds: [embed], components: [row] });
        return 'dm';
    } catch {
        // DMs closed — fall through to a channel post
    }

    const channel = interaction.channel;
    if (channel && 'send' in channel) {
        try {
            await channel.send({
                content: `<@${partnerId}>`,
                embeds: [embed],
                components: [row],
            });
            return 'channel';
        } catch (err) {
            console.error('[Registration] Failed to send invite message:', err);
        }
    }

    return 'failed';
}

function inviteResultEmbed(title: string, description: string, color: `#${string}`): EmbedBuilder {
    return new EmbedBuilder().setTitle(title).setDescription(description).setColor(color).setTimestamp();
}

function otherMemberId(team: TeamRow, discordId: string): string | null {
    if (team.player1_discord_id === discordId) return team.player2_discord_id;
    return team.player1_discord_id;
}

async function notifyUser(client: TournamentClient, discordId: string, message: string): Promise<void> {
    try {
        const user = await client.users.fetch(discordId);
        await user.send(message);
    } catch {
        // DMs closed — nothing else we can do here
    }
}
