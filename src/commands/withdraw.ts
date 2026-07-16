import {
    SlashCommandBuilder,
    ChatInputCommandInteraction,
} from 'discord.js';
import { withdrawPlayer } from '../utils/registration';

export const data = new SlashCommandBuilder()
    .setName('withdraw')
    .setDescription('Withdraw from the current tournament');

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await withdrawPlayer(interaction);
}
