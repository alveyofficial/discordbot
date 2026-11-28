/**
 * keywords.js — Alvey Discord Bot
 * Keyword auto-responder. Staff set trigger→response pairs via /keyword.
 * Supports multiple keywords. Stored in Firestore: discord_keywords/{keyword}
 * Fires on any non-bot message in any guild channel.
 */

import { EmbedBuilder, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';

// In-memory cache so we're not hitting Firestore on every message
let keywordCache = null; // Map<triggerLower, response>
let cacheLoaded = false;

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function messageMatchesTrigger(content, trigger) {
  const haystack = String(content || '');
  const needle = String(trigger || '').trim();
  if (!haystack || !needle) return false;
  // Word-boundary match for plain words, substring match for phrases with special chars
  if (/^[\w\s-]+$/i.test(needle)) {
    const pattern = new RegExp(
      `(^|[^\\p{L}\\p{N}_])${escapeRegExp(needle)}([^\\p{L}\\p{N}_]|$)`,
      'iu'
    );
    return pattern.test(haystack);
  }
  return haystack.toLowerCase().includes(needle.toLowerCase());
}

export default function initKeywords({ client, adminDb }) {
  const col = adminDb.collection('discord_keywords');

  async function loadCache() {
    try {
      const snap = await col.get();
      keywordCache = new Map();
      snap.docs.forEach(doc => {
        keywordCache.set(doc.id.toLowerCase(), doc.data().response || '');
      });
      cacheLoaded = true;
    } catch (err) {
      console.error('[Keywords] Failed to load keyword cache:', err.message);
      keywordCache = new Map();
      cacheLoaded = true;
    }
  }

  // Load on init
  loadCache();

  // ── Watch messages ──────────────────────────────────────────────────────────
  client.on('messageCreate', async (message) => {
    try {
      if (message.author.bot) return;
      if (!message.guild) return; // ignore DMs
      if (!cacheLoaded || !keywordCache || keywordCache.size === 0) return;

      for (const [trigger, response] of keywordCache.entries()) {
        if (messageMatchesTrigger(message.content, trigger)) {
          await message.channel.send({ content: response.substring(0, 2000) }).catch(() => {});
          break; // only fire the first match per message
        }
      }
    } catch (err) {
      console.error('[Keywords] messageCreate error:', err.message);
    }
  });

  // ── Slash command interactions ───────────────────────────────────────────────
  client.on('interactionCreate', async (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    if (interaction.commandName !== 'keyword') return;

    // Staff only
    const staffRoles = (process.env.STAFF_ROLE_ID || '').split(',').map(r => r.trim()).filter(Boolean);
    const isStaff = interaction.member?.roles?.cache?.some(r => staffRoles.includes(r.id));
    if (!isStaff) {
      return interaction.reply({ content: 'Only staff can manage keyword triggers.', ephemeral: true });
    }

    const sub = interaction.options.getSubcommand();

    if (sub === 'set') {
      const trigger = interaction.options.getString('trigger', true).trim().toLowerCase().substring(0, 100);
      const response = interaction.options.getString('response', true).trim().substring(0, 2000);

      if (!trigger) return interaction.reply({ content: 'Trigger cannot be empty.', ephemeral: true });
      if (!response) return interaction.reply({ content: 'Response cannot be empty.', ephemeral: true });

      await col.doc(trigger).set({ response, createdAt: Date.now() }, { merge: true });
      await loadCache();
      return interaction.reply({ content: `✅ Keyword set: **${trigger}** → ${response}`, ephemeral: true });
    }

    if (sub === 'remove') {
      const trigger = interaction.options.getString('trigger', true).trim().toLowerCase();
      const snap = await col.doc(trigger).get();
      if (!snap.exists) {
        return interaction.reply({ content: `No keyword found for **${trigger}**.`, ephemeral: true });
      }
      await col.doc(trigger).delete();
      await loadCache();
      return interaction.reply({ content: `✅ Keyword **${trigger}** removed.`, ephemeral: true });
    }

    if (sub === 'list') {
      await loadCache();
      if (!keywordCache || keywordCache.size === 0) {
        return interaction.reply({ content: 'No keywords set.', ephemeral: true });
      }
      const lines = [...keywordCache.entries()].map(([t, r]) => `**${t}** → ${r.substring(0, 80)}${r.length > 80 ? '...' : ''}`);
      const embed = new EmbedBuilder()
        .setTitle('Keyword Triggers')
        .setDescription(lines.join('\n'))
        .setColor(0x5865f2);
      return interaction.reply({ embeds: [embed], ephemeral: true });
    }
  });

  console.log('[Keywords] Keyword responder initialized.');
}

export function getKeywordSlashCommand() {
  return new SlashCommandBuilder()
    .setName('keyword')
    .setDescription('Manage keyword auto-responses')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addSubcommand(sub =>
      sub.setName('set')
        .setDescription('Add or update a keyword trigger')
        .addStringOption(opt => opt.setName('trigger').setDescription('The word or phrase to watch for').setRequired(true))
        .addStringOption(opt => opt.setName('response').setDescription('What the bot sends when triggered').setRequired(true))
    )
    .addSubcommand(sub =>
      sub.setName('remove')
        .setDescription('Remove a keyword trigger')
        .addStringOption(opt => opt.setName('trigger').setDescription('The trigger to remove').setRequired(true))
    )
    .addSubcommand(sub =>
      sub.setName('list')
        .setDescription('List all active keyword triggers')
    );
}
