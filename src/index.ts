import dotenv from 'dotenv';
dotenv.config();

import {
    Client,
    GatewayIntentBits,
    Collection,
    REST,
    Routes,
    EmbedBuilder,
    StringSelectMenuInteraction,
    Partials,
} from 'discord.js';
import fs from 'fs';
import path from 'path';

import { TournamentService } from './services/TournamentService';
import { DatabaseService } from './services/Database';
import { TournamentEngine } from './services/TournamentEngine';
import { ScorePoller } from './services/ScorePoller';
import {
    startRegistrationFlow,
    handleRegisterSelect,
    handleCreateTeamModal,
    handleInviteButton,
    handleCheckInButton,
    withdrawPlayer,
} from './utils/registration';

export class TournamentClient extends Client {
    public commands = new Collection<string, any>();
    public tournament = new TournamentService(); // backward compat for whitelist commands
    public database!: DatabaseService;
    public engine!: TournamentEngine;
    public poller!: ScorePoller;

    constructor() {
        super({
            intents: [
                GatewayIntentBits.Guilds,
                GatewayIntentBits.GuildMembers,
            ],
            partials: [Partials.Channel],
        });
    }
}

const client = new TournamentClient();
const commands: any[] = [];
const commandsPath = path.join(__dirname, 'commands');

if (fs.existsSync(commandsPath)) {
    const commandFiles = fs.readdirSync(commandsPath).filter(f => f.endsWith('.js') || f.endsWith('.ts'));
    for (const file of commandFiles) {
        const filePath = path.join(commandsPath, file);
        const command = require(filePath);
        if ('data' in command && 'execute' in command) {
            client.commands.set(command.data.name, command);
            commands.push(command.data.toJSON());
        }
    }
}

async function registerCommands(): Promise<void> {
    if (commands.length === 0) return;

    const token = process.env.DISCORD_TOKEN;
    if (!token) {
        console.error('[Commands] DISCORD_TOKEN is missing.');
        return;
    }

    const rest = new REST({ version: '10' }).setToken(token);
    try {
        const guildId = process.env.GUILD_ID;
        const clientId = process.env.CLIENT_ID;
        if (!clientId) return;

        if (guildId) {
            console.log(`[Commands] Registering ${commands.length} commands to guild ${guildId}...`);
            await rest.put(Routes.applicationGuildCommands(clientId, guildId), { body: commands });
        } else {
            console.log(`[Commands] Registering ${commands.length} global commands...`);
            await rest.put(Routes.applicationCommands(clientId), { body: commands });
        }
        console.log('[Commands] Registration complete.');
    } catch (error) {
        console.error('[Commands] Registration failed:', error);
    }
}

// ── Slash Command Handler ──────────────────────────────────────────────

client.on('interactionCreate', async interaction => {
    if (!interaction.isChatInputCommand()) return;

    const command = client.commands.get(interaction.commandName);
    if (!command) return;

    try {
        await command.execute(interaction);
    } catch (error) {
        console.error(`[Bot] Error executing /${interaction.commandName}:`, error);
        const errMsg = { content: 'There was an error executing this command.', ephemeral: true };
        try {
            if (interaction.replied || interaction.deferred) {
                await interaction.followUp(errMsg);
            } else {
                await interaction.reply(errMsg);
            }
        } catch { }
    }
});

// ── Button Interaction Handler ─────────────────────────────────────────

client.on('interactionCreate', async interaction => {
    if (!interaction.isButton()) return;

    const customId = interaction.customId;

    try {
        if (customId.startsWith('team_invite:')) {
            await handleInviteButton(interaction);
            return;
        }

        switch (customId) {
            case 'tournament_register':
                await startRegistrationFlow(interaction);
                break;
            case 'tournament_view_teams':
                await handleViewTeams(interaction);
                break;
            case 'tournament_withdraw':
                await withdrawPlayer(interaction);
                break;
            case 'tournament_checkin':
                await handleCheckInButton(interaction);
                break;
        }
    } catch (error) {
        console.error('[Bot] Error handling button interaction:', error);
        try {
            if (!interaction.replied && !interaction.deferred) {
                await interaction.reply({ content: 'Something went wrong.', ephemeral: true });
            }
        } catch {}
    }
});

// ── Select Menu Interaction Handler ────────────────────────────────────

client.on('interactionCreate', async interaction => {
    if (!interaction.isStringSelectMenu()) return;

    const customId = interaction.customId;

    try {
        if (customId === 'register_team_select') {
            await handleRegisterSelect(interaction as StringSelectMenuInteraction);
        }
    } catch (error) {
        console.error('[Bot] Error handling select menu:', error);
    }
});

// ── Modal Interaction Handler ──────────────────────────────────────────

client.on('interactionCreate', async interaction => {
    if (!interaction.isModalSubmit()) return;

    try {
        if (interaction.customId.startsWith('create_team_modal')) {
            await handleCreateTeamModal(interaction);
        }
    } catch (error) {
        console.error('[Bot] Error handling modal:', error);
    }
});

// ── Button Handlers ────────────────────────────────────────────────────

async function handleViewTeams(interaction: any): Promise<void> {
    const tournament = client.database.getRegistrationTournament() ?? client.database.getActiveTournament();
    if (!tournament) {
        await interaction.reply({ content: 'No active tournament.', ephemeral: true });
        return;
    }

    const teams = client.database.getTeamsByTournament(tournament.id);

    if (teams.length === 0) {
        await interaction.reply({ content: 'No teams registered yet.', ephemeral: true });
        return;
    }

    const lines = teams.map((t, i) => {
        const p1 = client.database.getPlayer(t.player1_discord_id);
        const p2 = t.player2_discord_id ? client.database.getPlayer(t.player2_discord_id) : null;
        const status = p2 ? '✅' : '🔍';
        const p2Name = p2 ? p2.meta_username : '_looking for partner_';
        return `${status} **${t.team_name}** — ${p1?.meta_username ?? '?'} & ${p2Name}`;
    });

    const embed = new EmbedBuilder()
        .setTitle(`📋 Teams — ${tournament.name}`)
        .setColor('#5865F2')
        .setDescription(lines.join('\n'))
        .setFooter({ text: `${teams.length} teams total` })
        .setTimestamp();

    await interaction.reply({ embeds: [embed], ephemeral: true });
}

// ── Startup ────────────────────────────────────────────────────────────

client.once('ready', async (c) => {
    console.log(`[Bot] Logged in as ${c.user.tag}`);

    // Initialize services
    try {
        client.database = new DatabaseService();
        console.log('[Bot] Database initialized.');
    } catch (err) {
        console.error('[Bot] Failed to initialize database:', err);
        return;
    }

    client.engine = new TournamentEngine(client.database, client);
    client.poller = new ScorePoller(client.database, client.engine);
    console.log('[Bot] Tournament engine and score poller initialized.');

    // Register commands
    await registerCommands();

    // Resume polling if there's an active tournament
    const activeTournament = client.database.getActiveTournament();
    if (activeTournament && activeTournament.status === 'active') {
        client.poller.start();
        console.log(`[Bot] Resumed score polling for active tournament: ${activeTournament.name}`);
    }

    c.user.setActivity('Tournament Mode', { type: 0 });
    console.log('[Bot] Ready.');
});

// ── Error Handling ─────────────────────────────────────────────────────

client.on('error', error => console.error('[Bot] Client error:', error));
process.on('unhandledRejection', error => console.error('[Bot] Unhandled rejection:', error));
process.on('uncaughtException', error => console.error('[Bot] Uncaught exception:', error));

function handleShutdown(signal: string): void {
    console.log(`[Bot] Shutting down (${signal})...`);
    client.poller?.stop();
    client.database?.close();
    client.destroy();
    process.exit(0);
}

process.on('SIGINT', () => handleShutdown('SIGINT'));
process.on('SIGTERM', () => handleShutdown('SIGTERM'));

if (process.env.DISCORD_TOKEN) {
    client.login(process.env.DISCORD_TOKEN);
} else {
    console.error('[Bot] DISCORD_TOKEN is missing in .env');
}
