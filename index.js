import dotenv from 'dotenv';
dotenv.config();

import {
  Client,
  GatewayIntentBits,
  Partials,
  REST,
  Routes,
  SlashCommandBuilder,
  EmbedBuilder,
  PermissionFlagsBits,
} from 'discord.js';
import { getAdminDb } from './lib/firebase.js';
import initModmail from './modmail.js';
import initAI from './ai-handler.js';
import initReminders from './reminders.js';
import initBump from './bump.js';
import initKeywords, { getKeywordSlashCommand } from './keywords.js';

// ── Startup env check ────────────────────────────────────────────────────────
const REQUIRED_ENV = [
  'BOT_TOKEN',
  'GUILD_ID',
  'STAFF_ROLE_ID',
  'MODMAIL_TRANSCRIPTS_CHANNEL_ID',
  'ALVEY_AI_BRAIN_URL',
  'FIREBASE_SERVICE_ACCOUNT_JSON',
];
const missing = REQUIRED_ENV.filter((k) => !process.env[k]);
if (missing.length) {
  console.error('[Alvey Bot] Missing required env vars:', missing.join(', '));
  process.exit(1);
}

// ── Slash command definitions ────────────────────────────────────────────────
const commands = [
  new SlashCommandBuilder()
    .setName('help')
    .setDescription('Learn how to use the Alvey bot'),
  new SlashCommandBuilder()
    .setName('staffhelp')
    .setDescription('Staff command reference'),
  new SlashCommandBuilder()
    .setName('remindme')
    .setDescription('Set a reminder')
    .addStringOption((opt) =>
      opt.setName('message').setDescription('What to remind you about').setRequired(true)
    )
    .addIntegerOption((opt) =>
      opt
        .setName('minutes')
        .setDescription('How many minutes from now (1–10080)')
        .setRequired(true)
        .setMinValue(1)
        .setMaxValue(10080)
    ),
  new SlashCommandBuilder()
    .setName('bumpleaderboard')
    .setDescription('Show who has bumped the server the most'),
  new SlashCommandBuilder()
    .setName('bumpedit')
    .setDescription('Edit a user\'s bump count (staff only)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addUserOption(opt => opt.setName('user').setDescription('The user to edit').setRequired(true))
    .addIntegerOption(opt => opt.setName('count').setDescription('New bump count').setRequired(true).setMinValue(0)),
  getKeywordSlashCommand(),
].map((cmd) => cmd.toJSON());

// ── Discord client ────────────────────────────────────────────────────────────
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers,
  ],
  partials: [Partials.Channel, Partials.Message],
});

// ── Ready ─────────────────────────────────────────────────────────────────────
client.once('ready', async () => {
  console.log(`[Alvey Bot] Ready as ${client.user.tag}`);

  // Register slash commands
  try {
    const rest = new REST({ version: '10' }).setToken(process.env.BOT_TOKEN);
    await rest.put(
      Routes.applicationGuildCommands(client.user.id, process.env.GUILD_ID),
      { body: commands }
    );
    console.log('[Alvey Bot] Slash commands registered.');
  } catch (err) {
    console.error('[Alvey Bot] Failed to register slash commands:', err);
  }

  // Validate Firebase connection
  try {
    getAdminDb();
    console.log('[Alvey Bot] Firebase connected.');
  } catch (err) {
    console.error('[Alvey Bot] Firebase connection failed:', err);
    process.exit(1);
  }

  // Wire modules
  const adminDb = getAdminDb();
  initModmail({ client, adminDb });
  initAI({ client, adminDb });
  initReminders({ client, adminDb });
  initBump({ client, adminDb });
  initKeywords({ client, adminDb });
});

// ── Slash command interactions ────────────────────────────────────────────────
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  if (interaction.commandName === 'help') {
    const embed = new EmbedBuilder()
      .setTitle('Alvey Bot — Help')
      .setColor(0x5865f2)
      .addFields(
        {
          name: '🤖 AI Assistant',
          value: `Ask questions in <#${process.env.AI_CHANNEL_ID || 'the AI channel'}> or @mention me anywhere. I can help you find a tutor, answer questions about Alvey, and more.`,
        },
        {
          name: '📬 Modmail',
          value: 'Send me a direct message to open a private support thread with staff.',
        },
        {
          name: '⏰ Reminders',
          value: 'Use `/remindme` to set a reminder. I\'ll DM you when it\'s time.',
        },
        {
          name: '⬆️ Bump Leaderboard',
          value: 'Use `/bumpleaderboard` to see who has bumped the server the most.',
        }
      );
    await interaction.reply({ embeds: [embed] });
    return;
  }

  if (interaction.commandName === 'staffhelp') {
    const staffRoles = (process.env.STAFF_ROLE_ID || '').split(',').map((r) => r.trim()).filter(Boolean);
    const hasStaffRole = interaction.member?.roles?.cache?.some((r) => staffRoles.includes(r.id));
    if (!hasStaffRole) {
      await interaction.reply({ content: 'This command is for staff only.', ephemeral: true });
      return;
    }
    const embed = new EmbedBuilder()
      .setTitle('Alvey Bot — Staff Reference')
      .setColor(0xed4245)
      .addFields(
        {
          name: 'Modmail',
          value:
            '• Messages in a modmail channel are forwarded to the user\'s DM automatically.\n• Click **End chat** in the sticky message to close a thread (prompts for a reason).\n• Transcripts are posted to the transcripts channel on close.',
        },
        {
          name: 'Reminders',
          value: 'Users set their own reminders via `/remindme`. No staff action needed.',
        },
        {
          name: 'Keywords',
          value: '`/keyword set trigger:word response:text` — add a trigger\n`/keyword remove trigger:word` — remove one\n`/keyword list` — see all active triggers',
        }
      );
    await interaction.reply({ embeds: [embed], ephemeral: true });
    return;
  }

  // /remindme is handled by the reminders module
});

// ── Global error handlers ─────────────────────────────────────────────────────
process.on('uncaughtException', (err) => {
  console.error('[Alvey Bot] Uncaught exception:', err);
  notifyStaffError(`Uncaught exception: ${err.message}`).catch(() => {});
});
process.on('unhandledRejection', (reason) => {
  console.error('[Alvey Bot] Unhandled rejection:', reason);
  notifyStaffError(`Unhandled rejection: ${reason}`).catch(() => {});
});

async function notifyStaffError(msg) {
  const channelId = process.env.STAFF_CHAT_ID;
  if (!channelId) return;
  try {
    const ch = await client.channels.fetch(channelId);
    if (ch?.isTextBased()) await ch.send(`⚠️ **Bot Error:** ${msg}`);
  } catch (_) {}
}

client.login(process.env.BOT_TOKEN);
