import { REST, Routes } from 'discord.js';
import dotenv from 'dotenv';
dotenv.config();

const token = process.env.DISCORD_TOKEN;
const clientId = process.env.CLIENT_ID;
const guildId = process.env.GUILD_ID;

if (!token || !clientId) {
    console.error("Missing DISCORD_TOKEN or CLIENT_ID in .env");
    process.exit(1);
}

const rest = new REST({ version: '10' }).setToken(token);

async function clearAll() {
    try {
        console.log('Clearing global commands...');
        await rest.put(Routes.applicationCommands(clientId!), { body: [] });
        console.log('Successfully cleared global commands.');

        if (guildId) {
            console.log(`Clearing guild commands for ${guildId}...`);
            await rest.put(Routes.applicationGuildCommands(clientId!, guildId), { body: [] });
            console.log('Successfully cleared guild commands.');
        }

        console.log('All clear! You can now start your bot normally to register the current commands.');
        console.log('Note: If commands still appear, press Ctrl+R (or Cmd+R on Mac) in Discord to clear your client cache.');
    } catch (err) {
        console.error(err);
    }
}

clearAll();
