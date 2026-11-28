/**
 * modmail.js — Alvey Discord Bot
 * Clean-room modmail system backed by Firestore.
 * Node 20+, discord.js v14, firebase-admin v13
 */

import { FieldValue } from 'firebase-admin/firestore';
import {
  ChannelType,
  ButtonStyle,
  ButtonBuilder,
  ActionRowBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  EmbedBuilder,
} from 'discord.js';

// In-memory cooldown map: userId -> timestamp of last thread creation
const creationCooldown = new Map();
const COOLDOWN_MS = 120_000;

export default function initModmail({ client, adminDb, config = {} }) {
  if (!client) throw new Error('initModmail: client is required');
  if (!adminDb) throw new Error('initModmail: adminDb is required');

  const GUILD_ID = process.env.GUILD_ID;
  const STAFF_ROLE_IDS = (process.env.STAFF_ROLE_ID || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const MODMAIL_CATEGORY_ID = process.env.MODMAIL_CATEGORY_ID;
  const MODMAIL_TRANSCRIPTS_CHANNEL_ID = process.env.MODMAIL_TRANSCRIPTS_CHANNEL_ID;
  const STAFF_CHAT_ID = process.env.STAFF_CHAT_ID || null;

  if (!GUILD_ID || !STAFF_ROLE_IDS.length || !MODMAIL_TRANSCRIPTS_CHANNEL_ID) {
    throw new Error(
      'initModmail: missing required env vars — GUILD_ID, STAFF_ROLE_ID, MODMAIL_TRANSCRIPTS_CHANNEL_ID'
    );
  }
  if (!MODMAIL_CATEGORY_ID) {
    console.warn('[Modmail] MODMAIL_CATEGORY_ID not set — modmail channels will be created without a category.');
  }

  // ── Firestore helpers ────────────────────────────────────────────────────────

  async function getNextTicketNumber() {
    const metaRef = adminDb.doc('discord_modmail_meta/counter');
    const snap = await metaRef.get();
    const current = snap.exists ? (snap.data().nextId ?? 1) : 1;
    await metaRef.set({ nextId: current + 1 });
    return current;
  }

  async function findOpenThread(userId) {
    const snap = await adminDb
      .collection('discord_modmail')
      .where('userId', '==', userId)
      .where('closed', '==', false)
      .limit(1)
      .get();
    return snap.empty ? null : snap.docs[0].data();
  }

  // ── Channel helpers ──────────────────────────────────────────────────────────

  function channelName(username, userId) {
    const slug = String(username || 'user')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 70);
    const last4 = String(userId).slice(-4);
    return `modmail-${slug}-${last4}`;
  }

  async function createThreadChannel(guild, userId, username, ticketNumber) {
    const overwrites = [
      { id: guild.roles.everyone.id, deny: ['ViewChannel'] },
      {
        id: client.user.id,
        allow: ['ViewChannel', 'SendMessages', 'ManageMessages', 'ReadMessageHistory'],
      },
    ];
    for (const rid of STAFF_ROLE_IDS) {
      overwrites.push({
        id: rid,
        allow: ['ViewChannel', 'SendMessages', 'ReadMessageHistory'],
      });
    }

    return guild.channels.create({
      name: channelName(username, userId),
      type: ChannelType.GuildText,
      parent: MODMAIL_CATEGORY_ID,
      permissionOverwrites: overwrites,
    });
  }

  // ── Sticky message ───────────────────────────────────────────────────────────

  async function postSticky(channel, userId, username, ticketNumber, channelId) {
    const closeBtn = new ButtonBuilder()
      .setCustomId(`mm_close|${channelId}`)
      .setLabel('End chat')
      .setStyle(ButtonStyle.Danger);

    const row = new ActionRowBuilder().addComponents(closeBtn);

    return channel.send({
      content: `📬 **Modmail — Ticket #${ticketNumber}**\nUser: <@${userId}> (\`${username}\`)\nReply here to message the user. Click **End chat** to close this thread.`,
      components: [row],
    });
  }

  // ── Transcript ───────────────────────────────────────────────────────────────

  async function buildAndPostTranscript(channel, threadData, reason) {
    const guild = await client.guilds.fetch(GUILD_ID).catch(() => null);
    if (!guild) return;

    const transcriptChannel = await guild.channels
      .fetch(MODMAIL_TRANSCRIPTS_CHANNEL_ID)
      .catch(() => null);
    if (!transcriptChannel) {
      console.warn('[modmail] Transcript channel not found:', MODMAIL_TRANSCRIPTS_CHANNEL_ID);
      return;
    }

    // Fetch messages from the channel (up to 100; sufficient for typical threads)
    const messages = await channel.messages
      .fetch({ limit: 100 })
      .catch(() => null);

    const lines = [];
    if (messages) {
      const sorted = [...messages.values()].sort((a, b) => a.createdTimestamp - b.createdTimestamp);
      for (const msg of sorted) {
        if (msg.author.bot && msg.components.length) continue; // skip sticky/button messages
        const time = new Date(msg.createdTimestamp).toISOString();
        lines.push(`[${time}] ${msg.author.tag}: ${msg.content || '(no text)'}`);
        if (msg.attachments.size) {
          msg.attachments.forEach((att) => lines.push(`  Attachment: ${att.url}`));
        }
      }
    }

    const embed = new EmbedBuilder()
      .setTitle(`Modmail Transcript — Ticket #${threadData.shortId}`)
      .setColor(0x5865f2)
      .addFields(
        { name: 'User', value: `<@${threadData.userId}> (\`${threadData.userId}\`)`, inline: true },
        { name: 'Ticket #', value: String(threadData.shortId), inline: true },
        { name: 'Closed', value: new Date().toUTCString(), inline: false },
        { name: 'Closure Reason', value: reason || '(none provided)', inline: false }
      )
      .setFooter({ text: `Channel: ${channel.name}` });

    await transcriptChannel.send({ embeds: [embed] }).catch(() => {});

    if (lines.length) {
      const full = lines.join('\n');
      // Send in chunks of ≤1900 chars to stay under Discord's 2000-char limit
      for (let i = 0; i < full.length; i += 1900) {
        await transcriptChannel.send(`\`\`\`\n${full.slice(i, i + 1900)}\n\`\`\``).catch(() => {});
      }
    }
  }

  // ── Close thread ─────────────────────────────────────────────────────────────

  async function closeThread(channel, threadData, reason) {
    // Post transcript
    await buildAndPostTranscript(channel, threadData, reason);

    // DM the user
    const user = await client.users.fetch(threadData.userId).catch(() => null);
    if (user) {
      await user
        .send(
          `Your support thread (Ticket #${threadData.shortId}) has been closed by staff.\n**Reason:** ${reason || '(none provided)'}`
        )
        .catch(() => {});
    }

    // Update Firestore
    await adminDb
      .collection('discord_modmail')
      .doc(channel.id)
      .update({
        closed: true,
        closedAt: FieldValue.serverTimestamp(),
        closureReason: reason || '',
      })
      .catch(() => {});

    // Delete the channel
    await channel.delete('Modmail closed by staff').catch(() => {});
  }

  // ── Handle incoming DM ───────────────────────────────────────────────────────

  async function handleUserDm(message) {
    const userId = message.author.id;

    // Cooldown check
    const lastCreated = creationCooldown.get(userId);
    if (lastCreated && Date.now() - lastCreated < COOLDOWN_MS) {
      // Thread was recently created — just forward (the thread exists)
      // Fall through to the existing-thread forwarding below
    }

    const existing = await findOpenThread(userId);

    if (existing) {
      // Forward to existing thread channel
      const channel = await client.channels.fetch(existing.channelId).catch(() => null);
      if (!channel) {
        await message.react('❌').catch(() => {});
        return;
      }
      const content = message.content || '';
      const files = [...message.attachments.values()].map((a) => a.url);
      await channel
        .send({
          content: `📨 **${message.author.tag}:** ${content}`,
          files: files.length ? files : undefined,
        })
        .then(() => message.react('✅').catch(() => {}))
        .catch(() => message.react('❌').catch(() => {}));
      return;
    }

    // Cooldown guard: don't create a duplicate if thread was just made
    if (lastCreated && Date.now() - lastCreated < COOLDOWN_MS) {
      await message
        .reply('Your support thread is being set up. Please wait a moment.')
        .catch(() => {});
      return;
    }

    // Create new thread
    creationCooldown.set(userId, Date.now());

    const guild = await client.guilds.fetch(GUILD_ID).catch(() => null);
    if (!guild) {
      await message.react('❌').catch(() => {});
      return;
    }

    let member = null;
    try {
      member = await guild.members.fetch(userId);
    } catch {
      // user may not be in the guild — that's fine, proceed anyway
    }

    const username = message.author.username;

    let ticketNumber;
    try {
      ticketNumber = await getNextTicketNumber();
    } catch (err) {
      console.error('[modmail] Failed to get ticket number:', err);
      await message.react('❌').catch(() => {});
      return;
    }

    let channel;
    try {
      channel = await createThreadChannel(guild, userId, username, ticketNumber);
    } catch (err) {
      console.error('[modmail] Failed to create thread channel:', err);
      await message.react('❌').catch(() => {});
      return;
    }

    // Save to Firestore
    await adminDb
      .collection('discord_modmail')
      .doc(channel.id)
      .set({
        userId,
        channelId: channel.id,
        createdAt: FieldValue.serverTimestamp(),
        messages: [],
        stickyMessageId: null,
        dmControlMessageId: null,
        shortId: ticketNumber,
        closed: false,
      })
      .catch((err) => console.error('[modmail] Firestore write failed:', err));

    // DM confirmation
    await message.author
      .send(`✅ Your support thread has been created. A staff member will be with you shortly. Ticket #${ticketNumber}`)
      .catch(() => {});

    // Post sticky in new channel
    const sticky = await postSticky(channel, userId, username, ticketNumber, channel.id).catch(
      () => null
    );

    if (sticky) {
      await adminDb
        .collection('discord_modmail')
        .doc(channel.id)
        .update({ stickyMessageId: sticky.id })
        .catch(() => {});
    }

    // Forward the triggering message to the channel
    const content = message.content || '';
    const files = [...message.attachments.values()].map((a) => a.url);
    await channel
      .send({
        content: `📨 **${username}:** ${content}`,
        files: files.length ? files : undefined,
      })
      .then(() => message.react('✅').catch(() => {}))
      .catch(() => message.react('❌').catch(() => {}));

    // Notify staff chat if configured
    if (STAFF_CHAT_ID) {
      const staffChannel = await client.channels.fetch(STAFF_CHAT_ID).catch(() => null);
      if (staffChannel) {
        await staffChannel
          .send(`📬 New modmail thread opened — Ticket #${ticketNumber} — <@${userId}> — ${channel}`)
          .catch(() => {});
      }
    }
  }

  // ── Handle staff reply in modmail channel ────────────────────────────────────

  async function handleStaffMessage(message) {
    const channelId = message.channel.id;

    const snap = await adminDb
      .collection('discord_modmail')
      .doc(channelId)
      .get()
      .catch(() => null);

    if (!snap || !snap.exists) return;
    const threadData = snap.data();
    if (threadData.closed) return;

    const user = await client.users.fetch(threadData.userId).catch(() => null);
    if (!user) {
      await message.react('❌').catch(() => {});
      return;
    }

    const content = message.content || '';
    const files = [...message.attachments.values()].map((a) => a.url);

    await user
      .send({
        content: `📨 **Staff reply:** ${content}`,
        files: files.length ? files : undefined,
      })
      .then(() => message.react('✅').catch(() => {}))
      .catch(() => message.react('❌').catch(() => {}));
  }

  // ── messageCreate listener ───────────────────────────────────────────────────

  client.on('messageCreate', async (message) => {
    if (message.author.bot) return;

    // DM from a user
    if (!message.guild && message.channel.type === ChannelType.DM) {
      await handleUserDm(message).catch((err) =>
        console.error('[modmail] handleUserDm error:', err)
      );
      return;
    }

    // Message inside a guild channel — check if it's a modmail thread
    if (message.guild && message.guild.id === GUILD_ID) {
      // Only process channels that are inside the modmail category
      if (
        message.channel.parentId === MODMAIL_CATEGORY_ID &&
        message.channel.type === ChannelType.GuildText
      ) {
        await handleStaffMessage(message).catch((err) =>
          console.error('[modmail] handleStaffMessage error:', err)
        );
      }
    }
  });

  // ── interactionCreate listener ───────────────────────────────────────────────

  client.on('interactionCreate', async (interaction) => {
    // "End chat" button
    if (interaction.isButton() && interaction.customId?.startsWith('mm_close|')) {
      const channelId = interaction.customId.split('|')[1];

      const modal = new ModalBuilder()
        .setCustomId(`mm_close_modal|${channelId}`)
        .setTitle('Close Support Thread');

      const reasonInput = new TextInputBuilder()
        .setCustomId('closure_reason')
        .setLabel('Reason for closing (optional)')
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(false)
        .setMaxLength(500);

      modal.addComponents(new ActionRowBuilder().addComponents(reasonInput));

      await interaction.showModal(modal).catch((err) =>
        console.error('[modmail] showModal error:', err)
      );
      return;
    }

    // Modal submit — close thread
    if (interaction.isModalSubmit() && interaction.customId?.startsWith('mm_close_modal|')) {
      const channelId = interaction.customId.split('|')[1];
      const reason =
        interaction.fields.getTextInputValue('closure_reason')?.trim() || '';

      await interaction.deferReply({ ephemeral: true }).catch(() => {});

      const snap = await adminDb
        .collection('discord_modmail')
        .doc(channelId)
        .get()
        .catch(() => null);

      if (!snap || !snap.exists) {
        await interaction
          .followUp({ content: 'Thread not found in database.', ephemeral: true })
          .catch(() => {});
        return;
      }

      const threadData = snap.data();
      if (threadData.closed) {
        await interaction
          .followUp({ content: 'This thread is already closed.', ephemeral: true })
          .catch(() => {});
        return;
      }

      const channel = await client.channels.fetch(channelId).catch(() => null);
      if (!channel) {
        // Channel already gone — just mark closed in Firestore
        await adminDb
          .collection('discord_modmail')
          .doc(channelId)
          .update({ closed: true, closedAt: FieldValue.serverTimestamp(), closureReason: reason })
          .catch(() => {});
        await interaction
          .followUp({ content: 'Channel not found; thread marked as closed.', ephemeral: true })
          .catch(() => {});
        return;
      }

      await interaction
        .followUp({ content: 'Closing thread…', ephemeral: true })
        .catch(() => {});

      await closeThread(channel, threadData, reason).catch((err) =>
        console.error('[modmail] closeThread error:', err)
      );
    }
  });

  console.log('[modmail] Modmail system initialized.');
}
