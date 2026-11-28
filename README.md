# Alvey Discord Bot v2

Alvey community bot — AI assistant, modmail, and reminders.

## Features

- **AI Assistant** — answers student/parent questions about Alvey, helps find tutors. Powered by the Alvey AI Brain (Gemini). Responds in a designated AI channel or when @mentioned.
- **Modmail** — private DM-to-channel support threads between users and staff. Firestore-backed, with transcripts on close.
- **Reminder System** — users set reminders via `/remindme`; bot DMs them when due.

## Tech Stack

- [discord.js](https://discord.js.org/) v14
- [Firebase Admin SDK](https://firebase.google.com/docs/admin/setup) (Firestore)
- [dotenv](https://github.com/motdotla/dotenv)

## Environment Variables

| Variable | Description |
|---|---|
| `BOT_TOKEN` | Discord bot token |
| `GUILD_ID` | Discord server (guild) ID |
| `STAFF_ROLE_ID` | Comma-separated staff role ID(s) |
| `STAFF_CHAT_ID` | (Optional) Channel ID for bot error alerts |
| `MODMAIL_CATEGORY_ID` | Category channel ID for modmail threads |
| `MODMAIL_TRANSCRIPTS_CHANNEL_ID` | Channel for modmail transcripts on close |
| `AI_CHANNEL_ID` | Channel where the AI assistant auto-responds |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | Full JSON string of the Firebase service account key |
| `ALVEY_AI_BRAIN_URL` | URL of the deployed `alvey-ai-brain` Cloud Function |

Copy `.env.example` to `.env` and fill in the values.

## Running

```bash
npm install
node index.js
```

## Deployment (Wispbyte)

Deploy as a Node.js app. Set all env vars in the Wispbyte dashboard. The `Procfile` runs `node index.js`.

Ensure `FIREBASE_SERVICE_ACCOUNT_JSON` is set as a single-line JSON string (minified, no newlines) in the env var panel.
