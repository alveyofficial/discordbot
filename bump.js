/**
 * bump.js
 * Bump leaderboard module — tracks DISBOARD bumps and exposes /bumpleaderboard
 * Stores counts in Firestore: discord_bump/{userId} = { count, lastBump }
 */

import { EmbedBuilder } from 'discord.js';

const DISBOARD_BOT_ID = '302050872383242240';

export default function initBump({ client, adminDb }) {
  const BUMP_CHANNEL_ID = process.env.BUMP_CHANNEL_ID || null;
  const bumpCollection = adminDb.collection('discord_bump');

  // ── Track bumps from Disboard messages ──────────────────────────────────────
  client.on('messageCreate', async (message) => {
    try {
      if (message.author?.id !== DISBOARD_BOT_ID) return;

      // If a specific bump channel is configured, ignore messages elsewhere
      if (BUMP_CHANNEL_ID && String(message.channel.id) !== String(BUMP_CHANNEL_ID)) return;

      const content = (message.content?.toLowerCase() || '');
      const embedContent = message.embeds?.length > 0
        ? (message.embeds[0].description?.toLowerCase() || message.embeds[0].title?.toLowerCase() || '')
        : '';
      const all = content + ' ' + embedContent;

      const isBumpSuccess = all.includes('bump') && (
        all.includes('done') ||
        all.includes('success') ||
        all.includes('complete') ||
        all.includes('bumped') ||
        all.includes('thank')
      );
      if (!isBumpSuccess) return;

      // Determine who bumped
      let bumperId = null;
      if (message.interaction) {
        bumperId = message.interaction.user.id;
      } else if (message.mentions.users.size > 0) {
        bumperId = message.mentions.users.first().id;
      } else {
        try {
          const recent = await message.channel.messages.fetch({ limit: 10 });
          for (const [, msg] of recent) {
            if (msg.content?.toLowerCase().includes('/bump') && !msg.author.bot) {
              bumperId = msg.author.id;
              break;
            }
          }
        } catch (e) {
          console.warn('[Bump] Failed to fetch recent messages:', e.message);
        }
      }

      if (!bumperId) {
        console.warn('[Bump] Could not determine bumper from Disboard message.');
        return;
      }

      // Increment count in Firestore
      const ref = bumpCollection.doc(bumperId);
      const snap = await ref.get();
      const current = snap.exists ? (snap.data().count || 0) : 0;
      await ref.set({ count: current + 1, lastBump: Date.now() }, { merge: true });
      console.log(`[Bump] Tracked bump for ${bumperId} (total: ${current + 1})`);

      // React ⬆️ to confirm
      try { await message.react('⬆️'); } catch (_) {}
    } catch (err) {
      console.error('[Bump] messageCreate error:', err);
    }
  });

  // ── /bumpleaderboard and /bumpedit interactions ──────────────────────────────
  client.on('interactionCreate', async (interaction) => {
    if (!interaction.isChatInputCommand()) return;

    // ── /bumpedit ──────────────────────────────────────────────────────────────
    if (interaction.commandName === 'bumpedit') {
      const staffRoles = (process.env.STAFF_ROLE_ID || '').split(',').map(r => r.trim()).filter(Boolean);
      const isStaff = interaction.member?.roles?.cache?.some(r => staffRoles.includes(r.id));
      if (!isStaff) {
        return interaction.reply({ content: 'Only staff can edit bump counts.', ephemeral: true });
      }
      const target = interaction.options.getUser('user', true);
      const newCount = interaction.options.getInteger('count', true);
      await bumpCollection.doc(target.id).set({ count: newCount, lastBump: Date.now() }, { merge: true });
      return interaction.reply({ content: `✅ Set **${target.username}**'s bump count to **${newCount}**.`, ephemeral: true });
    }

    // ── /bumpleaderboard ───────────────────────────────────────────────────────
    if (interaction.commandName !== 'bumpleaderboard') return;

    try {
      const snap = await bumpCollection.orderBy('count', 'desc').limit(10).get();

      if (snap.empty) {
        return interaction.reply({ content: 'No bumps tracked yet! Use `/bump` to bump the server.', ephemeral: false });
      }

      const entries = snap.docs.map(d => ({ userId: d.id, count: d.data().count || 0 }));

      let text = '';
      for (let i = 0; i < entries.length; i++) {
        const { userId, count } = entries[i];
        const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `${i + 1}.`;
        let username;
        try {
          const user = await client.users.fetch(userId).catch(() => null);
          username = user ? user.username : `Unknown (${userId})`;
        } catch (_) {
          username = `<@${userId}>`;
        }
        text += `${medal} **${username}** — ${count} bump${count !== 1 ? 's' : ''}\n`;
      }

      const embed = new EmbedBuilder()
        .setTitle('⬆️ Bump Leaderboard')
        .setDescription(text || 'No bumps tracked yet!')
        .setColor(0x5865f2)
        .setTimestamp();

      await interaction.reply({ embeds: [embed] });
    } catch (err) {
      console.error('[Bump] /bumpleaderboard error:', err);
      await interaction.reply({ content: 'Failed to load leaderboard. Try again later.', ephemeral: true }).catch(() => {});
    }
  });
}
