/**
 * ai-handler.js — Alvey Discord Bot
 * AI assistant backed by the Alvey AI Brain, with Firestore config check.
 * Node 20+, discord.js v14, firebase-admin v13
 */

// Per-user conversation history: userId -> Array<{ role, content }>
const conversationHistories = new Map();
const MAX_HISTORY = 20;

function getHistory(userId) {
  if (!conversationHistories.has(userId)) {
    conversationHistories.set(userId, []);
  }
  return conversationHistories.get(userId);
}

function appendToHistory(userId, userContent, assistantContent) {
  const history = getHistory(userId);
  // If adding 2 entries would exceed the cap, drop the oldest pair first
  while (history.length + 2 > MAX_HISTORY) {
    history.splice(0, 2);
  }
  history.push({ role: 'user', content: userContent });
  history.push({ role: 'assistant', content: assistantContent });
}

export default function initAI({ client, adminDb, config = {} }) {
  client.on('messageCreate', async (message) => {
    try {
      // Ignore bots
      if (message.author.bot) return;

      const inAiChannel =
        process.env.AI_CHANNEL_ID && message.channel.id === process.env.AI_CHANNEL_ID;
      const isMentioned =
        client.user && message.mentions.has(client.user);

      if (!inAiChannel && !isMentioned) return;

      // Strip bot mention and surrounding whitespace
      const userContent = message.content
        .replace(/<@!?\d+>/g, '')
        .trim();

      // Ignore empty messages
      if (!userContent) return;

      // Check Firestore feature flag
      try {
        const aiConfigSnap = await adminDb.doc('platform_settings/ai_config').get();
        if (aiConfigSnap.exists) {
          const aiConfig = aiConfigSnap.data();
          if (aiConfig.enabled === false || aiConfig.discord_bot_enabled === false) {
            await message.reply(
              aiConfig.disabled_message || 'The Alvey AI Assistant is currently unavailable.'
            );
            return;
          }
        }
      } catch (err) {
        console.error('[ai-handler] Firestore config check failed:', err);
        // Continue — treat as enabled if the check fails
      }

      // Show typing indicator
      await message.channel.sendTyping().catch(() => {});

      const userId = message.author.id;
      const history = getHistory(userId);

      // Build the message array to send: existing history + new user message
      const messages = [...history, { role: 'user', content: userContent }];

      // Call the AI brain
      const response = await fetch(process.env.ALVEY_AI_BRAIN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages, channel: 'discord' }),
      });

      if (!response.ok) {
        const errBody = await response.text().catch(() => '(unreadable)');
        console.error(`[ai-handler] AI brain returned ${response.status}: ${errBody}`);
        await message.reply(`Sorry, I ran into an issue (status ${response.status}). Please try again shortly.`);
        return;
      }

      let data;
      try {
        data = await response.json();
      } catch (err) {
        console.error('[ai-handler] Failed to parse AI brain response:', err);
        await message.reply('Sorry, I ran into an issue. Please try again shortly.');
        return;
      }

      const assistantText = data.text;
      if (!assistantText) {
        console.error('[ai-handler] AI brain response missing text field:', data);
        await message.reply('Sorry, I ran into an issue. Please try again shortly.');
        return;
      }

      // Save to history
      appendToHistory(userId, userContent, assistantText);

      // Reply
      await message.reply(assistantText);
    } catch (err) {
      console.error('[ai-handler] Unhandled error in messageCreate:', err.message || err, err.stack || '');
      try {
        await message.reply(`Sorry, I ran into an issue: ${err.message || err}. Please try again shortly.`);
      } catch {
        // Silently swallow — cannot reply
      }
    }
  });

  console.log('[ai-handler] AI assistant initialized.');
}
