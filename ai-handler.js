/**
 * ai-handler.js — Alvey Discord Bot
 * AI assistant backed by the Alvey AI Brain.
 * Responds ONLY when @mentioned — anywhere in the server or in DMs.
 * The AI_CHANNEL_ID env var is kept for reference but no longer triggers auto-replies.
 */

const conversationHistories = new Map();
const MAX_HISTORY = 20;

function getHistory(userId) {
  if (!conversationHistories.has(userId)) conversationHistories.set(userId, []);
  return conversationHistories.get(userId);
}

function appendToHistory(userId, userContent, assistantContent) {
  const history = getHistory(userId);
  while (history.length + 2 > MAX_HISTORY) history.splice(0, 2);
  history.push({ role: 'user', content: userContent });
  history.push({ role: 'assistant', content: assistantContent });
}

export default function initAI({ client, adminDb, config = {} }) {
  client.on('messageCreate', async (message) => {
    try {
      if (message.author.bot) return;

      // Only respond when explicitly @mentioned
      const isMentioned = client.user && message.mentions.has(client.user);
      if (!isMentioned) return;

      // Strip all mentions and trim
      const userContent = message.content.replace(/<@!?\d+>/g, '').trim();
      if (!userContent) return;

      // Check Firestore feature flag
      try {
        const snap = await adminDb.doc('platform_settings/ai_config').get();
        if (snap.exists) {
          const cfg = snap.data();
          if (cfg.enabled === false || cfg.discord_bot_enabled === false) {
            await message.reply(cfg.disabled_message || 'The Alvey AI Assistant is currently unavailable.');
            return;
          }
        }
      } catch (err) {
        console.error('[ai-handler] Firestore config check failed:', err.message);
        // Continue — treat as enabled if the check fails
      }

      await message.channel.sendTyping().catch(() => {});

      const userId = message.author.id;
      const history = getHistory(userId);
      const messages = [...history, { role: 'user', content: userContent }];

      const response = await fetch(process.env.ALVEY_AI_BRAIN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages, channel: 'discord' }),
      });

      if (!response.ok) {
        const errBody = await response.text().catch(() => '(unreadable)');
        console.error(`[ai-handler] AI brain returned ${response.status}: ${errBody}`);
        await message.reply(`There was an error reaching the AI (status ${response.status}). Try again shortly or contact support@alvey.study.`);
        return;
      }

      let data;
      try {
        data = await response.json();
      } catch (err) {
        console.error('[ai-handler] Failed to parse AI brain response:', err);
        await message.reply('Got a bad response from the AI. Try again shortly.');
        return;
      }

      const assistantText = data.text;
      if (!assistantText) {
        console.error('[ai-handler] AI brain response missing text field:', data);
        await message.reply('The AI returned an empty response. Try again shortly.');
        return;
      }

      appendToHistory(userId, userContent, assistantText);

      // Reply with embeds suppressed — links stay clickable but don't expand into previews
      await message.reply({ content: assistantText, allowedMentions: { repliedUser: true }, flags: [4096] });

    } catch (err) {
      console.error('[ai-handler] Unhandled error:', err.message || err, err.stack || '');
      try {
        await message.reply(`Error: ${err.message || 'unknown'}. Try again or contact support@alvey.study.`);
      } catch { /* can't reply */ }
    }
  });

  console.log('[ai-handler] AI assistant initialized (mention-only mode).');
}
