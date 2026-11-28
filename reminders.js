import { FieldValue } from 'firebase-admin/firestore';

export default function initReminders({ client, adminDb, config = {} }) {
  // Poll every 60 seconds for due reminders
  setInterval(async () => {
    try {
      // Only filter by sent==false — filter sendAt in JS to avoid needing a composite index
      const snapshot = await adminDb
        .collection('discord_reminders')
        .where('sent', '==', false)
        .get();

      const now = Date.now();
      for (const doc of snapshot.docs) {
        const reminder = doc.data();

        // Skip if not due yet
        const sendAtMs = reminder.sendAt?.toMillis ? reminder.sendAt.toMillis() : 0;
        if (sendAtMs > now) continue;

        try {
          let delivered = false;

          // Attempt DM first
          try {
            const user = await client.users.fetch(reminder.userId);
            await user.send(reminder.message);
            delivered = true;
          } catch {
            // DM failed; fall back to channel
          }

          if (!delivered) {
            const channel = client.channels.cache.get(reminder.channelId);
            if (channel) {
              await channel.send(`<@${reminder.userId}> ${reminder.message}`);
              delivered = true;
            }
          }

          // Mark as sent regardless of delivery outcome to avoid retrying indefinitely
          await adminDb
            .collection('discord_reminders')
            .doc(doc.id)
            .update({ sent: true });
        } catch (err) {
          console.error(`[Reminders] Failed to deliver reminder ${doc.id}:`, err);
        }
      }
    } catch (err) {
      console.error('[Reminders] Error polling reminders:', err);
    }
  }, 60_000);

  // /remindme slash command handler
  client.on('interactionCreate', async (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    if (interaction.commandName !== 'remindme') return;

    try {
      const message = interaction.options.getString('message', true);
      const minutes = interaction.options.getInteger('minutes', true);
      const delayMs = minutes * 60 * 1000;

      await scheduleReminder({
        adminDb,
        userId: interaction.user.id,
        guildId: interaction.guildId,
        channelId: interaction.channelId,
        message,
        delayMs,
      });

      await interaction.reply({
        content: `✅ I'll remind you in ${minutes} minute${minutes === 1 ? '' : 's'}!`,
        ephemeral: true,
      });
    } catch (err) {
      console.error('[Reminders] /remindme error:', err);
      try {
        await interaction.reply({
          content: '❌ Failed to schedule reminder. Please try again later.',
          ephemeral: true,
        });
      } catch {
        // Interaction already replied or timed out
      }
    }
  });
}

export async function scheduleReminder({ adminDb, userId, guildId, channelId, message, delayMs }) {
  const sendAt = new Date(Date.now() + delayMs);
  await adminDb.collection('discord_reminders').add({
    userId,
    guildId,
    channelId,
    message,
    sendAt,
    sent: false,
    createdAt: FieldValue.serverTimestamp(),
  });
}
