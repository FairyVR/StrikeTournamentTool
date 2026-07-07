import dotenv from 'dotenv';
dotenv.config();

import { REST, Routes } from 'discord.js';

const token = process.env.DISCORD_TOKEN;
const clientId = process.env.CLIENT_ID;
const guildId = process.env.GUILD_ID;

if (!token || !clientId) {
    console.error('Missing DISCORD_TOKEN or CLIENT_ID in .env');
    process.exit(1);
}

const rest = new REST({ version: '10' }).setToken(token);

(async () => {
    if (guildId) {
        console.log(`Clearing guild commands for ${guildId}...`);
        await rest.put(Routes.applicationGuildCommands(clientId, guildId), { body: [] });
        console.log('Guild commands cleared.');
    }

    console.log('Clearing global commands...');
    await rest.put(Routes.applicationCommands(clientId), { body: [] });
    console.log('Global commands cleared.');

    console.log('All commands cleared.');
})();
