import {
    SlashCommandBuilder,
    ChatInputCommandInteraction,
} from 'discord.js';
import { startRegistrationFlow } from '../utils/registration';

export const data = new SlashCommandBuilder()
    .setName('signup')
    .setDescription('Sign up for the current tournament')
    .addUserOption(option =>
        option
            .setName('partner')
            .setDescription('Invite a specific teammate (they get an accept/decline prompt)')
            .setRequired(false)
    );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const partner = interaction.options.getUser('partner');
    await startRegistrationFlow(interaction, partner);
}
