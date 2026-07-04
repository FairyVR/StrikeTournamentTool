import dotenv from 'dotenv';
dotenv.config();

import { Client, GatewayIntentBits, Collection, REST, Routes, EmbedBuilder } from 'discord.js';
import fs from 'fs';
import path from 'path';

import { TournamentService } from './services/TournamentService';

export class TournamentClient extends Client {
    public commands = new Collection<string, any>();
    public tournament = new TournamentService();

    constructor() {
        super({
            intents: [
                GatewayIntentBits.Guilds,
                GatewayIntentBits.GuildMembers,
                GatewayIntentBits.GuildMessages,
                GatewayIntentBits.MessageContent,
            ],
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
            console.log(`[Commands] Clearing existing guild commands...`);
            await rest.put(Routes.applicationCommands(clientId), { body: [] });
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

client.once('ready', async (c) => {
    console.log(`[Bot] Logged in as ${c.user.tag}`);
    await registerCommands();
    c.user.setActivity('Tournament Mode', { type: 0 });
    console.log('[Bot] Ready.');
});

client.on('error', error => console.error('[Bot] Client error:', error));
process.on('unhandledRejection', error => console.error('[Bot] Unhandled rejection:', error));
process.on('uncaughtException', error => console.error('[Bot] Uncaught exception:', error));

function handleShutdown(signal: string): void {
    console.log(`[Bot] Shutting down (${signal})...`);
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
