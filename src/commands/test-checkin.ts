import {
    SlashCommandBuilder,
    ChatInputCommandInteraction,
    EmbedBuilder,
    TextChannel,
} from 'discord.js';
import { isStaff } from '../services/StaffService';
import { TournamentClient } from '../index';

export const data = new SlashCommandBuilder()
    .setName('test-checkin')
    .setDescription('[Dev] Seed a disposable tournament with dummy teams and open the check-in window')
    .addIntegerOption(opt =>
        opt.setName('teams')
            .setDescription('How many teams to seed, including yours (default: 4)')
            .setMinValue(2)
            .setMaxValue(16)
            .setRequired(false)
    )
    .addUserOption(opt =>
        opt.setName('partner')
            .setDescription('Real Discord user as your teammate (default: a placeholder ID)')
            .setRequired(false)
    );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const client = interaction.client as TournamentClient;
    const member = interaction.guild?.members.cache.get(interaction.user.id);

    const authorized = await isStaff(interaction.user.id, member);
    if (!authorized) {
        await interaction.reply({ content: '❌ You do not have permission to use this command.', ephemeral: true });
        return;
    }

    await interaction.deferReply({ ephemeral: true });

    const teamCount = interaction.options.getInteger('teams') ?? 4;
    const partnerId = interaction.options.getUser('partner')?.id;

    if (partnerId === interaction.user.id) {
        await interaction.editReply('❌ Pick someone else as your partner.');
        return;
    }

    // teams.player{1,2}_discord_id are FKs into players — real users must already
    // exist there, and we must not setPlayer over their real Meta name.
    const missing = [interaction.user.id, ...(partnerId ? [partnerId] : [])]
        .filter(id => !client.database.getPlayer(id));
    if (missing.length > 0) {
        await interaction.editReply(
            `❌ These players haven't run \`/set-name\` yet: ${missing.map(id => `<@${id}>`).join(', ')}`
        );
        return;
    }

    // Real Challonge bracket so `/tournament start` works afterwards and you can
    // watch the no-show cull run for real.
    const tournament = await client.engine.createTournament(
        `TEST CHECKIN ${new Date().toISOString()}`,
        1,
        interaction.user.id,
    );

    // ponytail: dummy members are unroutable snowflake-shaped IDs — pings and DMs
    // to them silently no-op, which is exactly the no-show case we want to test.
    let dummySeq = 0;
    const dummyId = () => {
        const id = `90000000000000${String(dummySeq++).padStart(4, '0')}`;
        client.database.setPlayer(id, `TestDummy${dummySeq}`); // satisfies the players FK
        return id;
    };

    const yourTeam = client.database.createTeam(tournament.id, 'Your Test Team', interaction.user.id);
    client.database.joinTeam(yourTeam.id, partnerId ?? dummyId());

    for (let i = 2; i <= teamCount; i++) {
        const team = client.database.createTeam(tournament.id, `Dummy Team ${i}`, dummyId());
        client.database.joinTeam(team.id, dummyId());
    }

    await client.engine.openCheckIn(tournament.id, interaction.channel as TextChannel);

    const embed = new EmbedBuilder()
        .setTitle('🧪 Test Check-In Opened')
        .setColor('#00FF7F')
        .setDescription(
            `Seeded **${teamCount}** teams on tournament \`${tournament.id}\` and opened check-in above.\n\n` +
            `**Try:**\n` +
            `• Hit **Check In** as yourself — the embed should move *Your Test Team* to checked-in.\n` +
            `• Hit it again — you should get the "already checked in" reply, no double count.\n` +
            `• \`/tournament checkin tournament:${tournament.id} team:Dummy Team 2\` — staff override.\n` +
            `• \`/tournament start tournament:${tournament.id}\` — the unchecked dummies get dropped.\n\n` +
            `⚠️ While this is live, \`/tournament\` and \`/bracket\` without a \`tournament\` ID default to it. ` +
            `Clean up with \`/tournament cancel tournament:${tournament.id}\`.`
        )
        .setTimestamp();

    await interaction.editReply({ embeds: [embed] });
}
