import dotenv from 'dotenv';
dotenv.config();

import { Client, GatewayIntentBits, Partials } from 'discord.js';
import { getAdminDb } from './lib/firebase.js';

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

client.once('ready', async () => {
  // Validate Firebase connection
  getAdminDb();
  console.log(`[Alvey Bot] Ready as ${client.user.tag}`);

  // TODO: register slash commands (populated in task 5)
  // TODO: wire modules (modmail, ai-handler, reminders) — populated in task 5
});

client.login(process.env.BOT_TOKEN);
