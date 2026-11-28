import dotenv from 'dotenv';
dotenv.config();

import { Client, GatewayIntentBits, Partials } from 'discord.js';
import { getAdminDb } from './lib/firebase.js';
import initModmail from './modmail.js';
import initAI from './ai-handler.js';
import initReminders from './reminders.js';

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
  const adminDb = getAdminDb();
  console.log(`[Alvey Bot] Ready as ${client.user.tag}`);

  initModmail({ client, adminDb });
  initAI({ client, adminDb });
  initReminders({ client, adminDb });

  // TODO: register slash commands (populated in task 5)
});

client.login(process.env.BOT_TOKEN);
