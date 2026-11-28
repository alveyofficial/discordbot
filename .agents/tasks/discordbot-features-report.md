# Discord Bot Features Report

## Summary

The bot (`isofusie-bot`, `index.js`) is a **tutor-matchmaking and community management bot** for a tutoring service called "Tutors Link". Its core job is to match students seeking tutors with available tutors, manage tutor ad listings, run a DM-based modmail system, record voice sessions, and sync data with Appwrite and an external website.

---

## Commands

All commands are registered as guild-scoped slash commands (`Routes.applicationGuildCommands`). Staff-only commands require `ManageMessages` permission (`default_member_permissions`).

### Student / Public Commands

| Command | What it does |
|---|---|
| `/enquire <subject>` | Opens a private ticket channel for the student to request a tutor. Autocomplete on subject list. |
| `/help` | Lists user-facing commands. |
| `/bumpleaderboard` | Shows a ranked list of who has used Disboard `/bump` the most. |

### Staff Commands

| Command | What it does |
|---|---|
| `/reply <code> <message>` | Sends a staff reply to a specific ticket. |
| `/close <code>` | Initiates a two-step select + modal flow to close a ticket, capture outcome (hired tutor, subject, reason), then posts a transcript. |
| `/subject add/remove/list` | Manages the subject list; can filter by level and tutor-assignment status. |
| `/tutor add/remove/list/info/notes` | Manages tutor–subject mappings. Grants/revokes channel access. Autocomplete on subjects. |
| `/tutoredit [user]` | Opens a modal to edit a tutor's phone number or date of birth. |
| `/createad` | Opens a modal to create a tutor ad embed in `#find-a-tutor` and a subject-specific channel. |
| `/editad <messageid>` | Re-opens the create-ad modal pre-filled with existing data. |
| `/deletead <messageid> [reason]` | Removes an ad from find-a-tutor and archives it; notifies assigned students. |
| `/sticky` | Creates or edits the sticky welcome embed in `#find-a-tutor`. |
| `/embedcolor <hex>` | Sets the default embed colour for ads and sticky messages. |
| `/editinit` | Opens a modal to edit the initial message students see when a ticket is created. |
| `/staffhelp` | Lists all staff commands. |
| `/student add/remove` | Assigns or removes a student from a tutor (triggers review reminder scheduling). |
| `/reviewreminder <seconds>` | Sets the delay before a review-request DM is sent to students. |
| `/startdemo <student> <title>` | Starts a Craig-style multi-track voice recording session. Creates a temporary private VC, joins it, records each speaker to a separate `.raw` (Opus) file. Handled by `demo.js`. |
| `/authentication` | Generates a one-time 2-minute auth token for accessing the web app. Handled by `demo.js`. |
| `/modmailmap <purpose> <category>` | Maps a modmail purpose (e.g., Payments, Tutor Applications) to a Discord category. |
| `/migrateads [force]` | Re-posts all ads to their subject-specific category channels. |
| `/exportchannels` | Dumps all guild categories and channels as JSON (ephemeral). |
| `/seedsubjects [dryrun]` | Seeds the subject list from the predefined channel list. |

---

## Event Listeners

| Event | File | What it does |
|---|---|---|
| `ready` | `index.js` | Registers slash commands, confirms guild membership, sets activity to "DM for ModMail". |
| `interactionCreate` | `index.js` | Routes all slash commands, button clicks, select menus, and modal submits for the ticket and ad systems. |
| `interactionCreate` | `modmail.js` | Routes modmail-specific button clicks, select menus, and modal submits (purpose selection, close flow, routing). |
| `messageCreate` | `index.js` | Handles: Disboard bump tracking (reacts ⏱️), sticky repost in `#find-a-tutor`, ticket channel student/staff message logging, tutor-thread bridging (forwards tutor replies to students; `=` prefix = internal note), ads-channel webhook sync. |
| `messageCreate` | `modmail.js` | Handles DMs: routes to open ticket, shows purpose-selection dropdown if no open ticket, creates modmail channel on purpose select. Forwards staff messages in modmail channels back to users via DM. |
| `messageUpdate` | `index.js` | Syncs edited messages in `ADS_CHANNEL_ID` to external webhook. |
| `messageDelete` | `index.js` | Syncs deleted messages in `ADS_CHANNEL_ID` to external webhook. |
| `guildMemberRemove` | `index.js` | Auto-archives all ads when a tutor leaves the server; notifies assigned students; removes student assignments. |

---

## Scheduled Tasks (setInterval)

| Interval | Purpose | File |
|---|---|---|
| Every 60 s | **Review reminder worker** — scans `studentAssignments`, sends a DM with a "Leave a review" button when the scheduled time is reached. Notifies staff. | `index.js` |
| Every 60 s | **Ticket inactivity worker** — auto-closes ticket channels where the student sent no message within 24 hours. DMes the student, deletes the channel, removes from DB. | `index.js` |
| Every 60 s | **Auth token cleanup** — removes expired auth tokens from the in-memory map. | `webserver.js` |
| Every 60 s | **Rate-limit cleanup** — removes expired IP entries from the web server rate limiter. | `webserver.js` |
| Debounced (5 s) | **Appwrite background sync** — coalesces rapid DB saves into a single Appwrite write. | `index.js` |

---

## Integrations

| Integration | Purpose |
|---|---|
| **Appwrite** (`node-appwrite`) | Primary persistent storage. Subjects, tutors, tickets, ads, reviews, and modmail state are synced to Appwrite collections. Falls back to local `data.json` if Appwrite is not configured. |
| **`@discordjs/voice`** | Joins voice channels, records each speaker to a separate Opus `.raw` file for demo sessions. |
| **ffprobe / ffmpeg-static** | Used by `demo.js` for audio processing/inspection of recorded files. |
| **New Relic** (`newrelic`) | Performance monitoring — imported at the top of both `index.js` and `modmail.js`. |
| **Express web server** (port `9904`) | Serves a web app (`webapp.html`) for reviewing recordings. API endpoints: `POST /api/auth`, `GET /api/recordings`, `GET /api/recordings/:id`, audio file serving, and recording download with OGG conversion. Auth via short-lived SHA-256-hashed tokens generated by `/authentication` command. |
| **External webhook sync** (`SYNC_WEBHOOK_URL`) | Pushes `messageCreate`, `messageUpdate`, `messageDelete` events from `ADS_CHANNEL_ID` to a website or external service. Secret-authenticated. |

---

## Modmail System (`modmail.js`)

A full DM-to-channel modmail system:
- Users DM the bot → bot shows a purpose dropdown (Tutor Applications, Complaints & Suggestions, Client Support, Payments).
- Each purpose routes to a separate category; tickets get per-category numbering (A-NNN, C-NNN, S-NNN, P-NNN).
- Supports multiple concurrent open tickets per user (routes by select menu).
- Staff close flow captures reason via modal; posts a transcript with Discord timestamps (`<t:...:f>`).
- 120-second creation cooldown per user per purpose.
- Staff messages in the modmail channel are forwarded back to the user's DMs; ✅/❌ reactions confirm delivery.

---

## Notable Patterns / Architecture

- **Single-guild bot**: hard-coded `GUILD_ID`, all commands are guild-scoped.
- **In-memory DB** (`db` object in `index.js`) backed by Appwrite or `data.json`. No database migrations — shape is extended in-place with `||` defaults.
- **Ticket system**: private channel per enquiry, approval-gated (staff approves before tutors are notified). Tutors reply in a thread in `#tutors-feed`; bot bridges their messages back to the student channel.
- **Ad system**: embeds posted to `#find-a-tutor` AND a subject-specific category channel. Ads track tutor assignment; deleting an ad archives it with reason.
- **Review system**: staff assigns students to tutors via `/student add`; bot schedules a reminder DM after a configurable delay; reviews require staff approval before being appended to the tutor profile.

---

## Potential Issues / Recommendations

1. **No README or AGENTS.md** — there is no documentation file at the repo root. Any contributor starts cold.
2. **Monolithic `index.js`** — the file is ~5,900 lines. `modmail.js` is extracted, but commands, event handlers, ticket logic, ad logic, review logic, bump tracking, and scheduled workers all live in one file. Split into modules (e.g. `tickets.js`, `ads.js`, `reviews.js`) would improve maintainability.
3. **No test suite** — `package.json` `test` script exits 1. There are no unit or integration tests.
4. **Local `data.json` fallback** — if Appwrite is unreachable on startup, the bot silently falls back to `data.json` (which may be stale or absent in production). Consider a hard-fail option or at minimum a startup warning.
5. **Recording storage is local disk** — `recordings/` directory is local to the host. Files are not uploaded anywhere; recordings will be lost if the host restarts or redeploys. Consider object storage (e.g. Appwrite Storage or S3).
6. **New Relic in both modules** — `import 'newrelic'` appears at the top of both `index.js` and `modmail.js`. It only needs to be imported once at process entry point; the duplicate import in `modmail.js` is harmless but redundant.
