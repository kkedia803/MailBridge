# MailBridge

**Send email from your own Gmail account, one at a time or in bulk from a spreadsheet. MailBridge
watches every thread for a reply and sends one automatic acknowledgement per thread, never more.**

![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)
![Vite](https://img.shields.io/badge/Vite-6-646CFF?logo=vite&logoColor=white)
![Express](https://img.shields.io/badge/Express-4-000000?logo=express&logoColor=white)
![Postgres](https://img.shields.io/badge/Postgres-Neon-4169E1?logo=postgresql&logoColor=white)
![Gmail API](https://img.shields.io/badge/Gmail-API-EA4335?logo=gmail&logoColor=white)

---

## Contents

- [Features](#features)
- [How it works](#how-it-works)
- [Tech stack](#tech-stack)
- [Project structure](#project-structure)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [End-to-end walkthrough](#end-to-end-walkthrough)
- [Idempotency: how "never twice" is enforced](#idempotency-how-never-twice-is-enforced)
- [Security](#security)
- [API reference](#api-reference)
- [Limitations](#limitations)
- [Roadmap](#roadmap)

---

## Features

- **Per-user Gmail linking.** Each MailBridge account connects its own mailbox through Google
  OAuth. Refresh tokens are encrypted with AES-256-GCM before they are written to the database
  and never reach the browser.
- **Single send.** Compose and send one email. Its Gmail message id and thread id are stored for
  tracking.
- **Bulk campaigns from a spreadsheet.** Upload `.xlsx` or `.csv`, map columns to Email, Name,
  Subject and Body, write templates with `{{Column}}` placeholders, preview row 1, then send one
  personalised message per row. Rows with a missing, invalid or duplicate address are skipped
  and listed.
- **Live campaign counters.** Sent, Failed and Replied update as the campaign runs.
- **Reply detection.** Every open thread is polled every 15 seconds (configurable). A
  **Check replies** button runs the same code on demand.
- **Exactly-once auto-acknowledgement.** On the first reply in a thread, the status changes from
  *Waiting for reply* to *Replied*, the reply shows in the reading pane, and one acknowledgement
  is sent in the same thread. The database enforces this, not timing.
- **Resumable campaigns.** If the server restarts mid-campaign, only rows still `queued` are
  picked up, so nothing is sent twice.
- **Clean disconnect.** Disconnecting Gmail revokes the token at Google and deletes that user's
  campaigns and emails.

## How it works

```mermaid
flowchart LR
    UI["React client<br/>(Vite, :5173)"] -- "/api (proxied)" --> API["Express API<br/>(:4000)"]
    API -- "OAuth + send + read" --> Gmail[(Gmail API)]
    API -- "users, tokens, emails,<br/>replies, campaigns" --> DB[(Neon Postgres)]
    Poller["Reply poller<br/>(every 15s)"] --> API
```

1. A user signs up with email and password. The session is a signed, httpOnly cookie.
2. They link Gmail. The server stores the encrypted refresh token in `gmail_accounts`.
3. Sending (single or bulk) goes through the Gmail API. Each sent message is a row in `emails`
   with its `message_id` and `thread_id`.
4. The poller fetches each open thread. A message counts as a reply unless it is one of ours
   (`emails.our_message_ids`) or carries the `SENT` label without `INBOX`, which covers a reply
   the user typed in Gmail themselves.
5. A new reply is claimed in `replies` and the thread's acknowledgement is claimed on `emails`.
   Both claims are atomic, so concurrent checks can't double-process.

## Tech stack

| Layer | Technology |
| --- | --- |
| Frontend | React 18, TypeScript, Vite 6 |
| Backend | Node.js, Express 4, TypeScript (run with `tsx` in dev) |
| Database | Postgres on [Neon](https://neon.tech) via `pg` |
| Email | Gmail API via `googleapis` (OAuth 2.0) |
| Spreadsheets | `exceljs` for `.xlsx`, a built-in parser for `.csv`; uploads via `multer` |
| Crypto | Node `crypto`: AES-256-GCM for tokens, scrypt for passwords |

## Project structure

```
MailBridge/
├── package.json            Root scripts (install, dev, build)
├── client/                 React + Vite UI
│   └── src/
│       ├── api.ts          Typed fetch wrapper for /api
│       ├── components/     Shared UI pieces
│       └── views/          Auth, Compose, Sent, Bulk, Campaigns, Settings
└── server/                 Express API
    ├── .env.example        Template for server/.env
    ├── data/               encryption.key (created at runtime, gitignored)
    └── src/
        ├── index.ts        App entry: schema init, routes, poller
        ├── config.ts       Env loading and validation
        ├── db.ts           Pool and schema (CREATE TABLE IF NOT EXISTS)
        ├── google.ts       OAuth client and Gmail helpers
        ├── mailService.ts  Sending, reply detection, auto-acknowledgement
        ├── campaignService.ts  Bulk send loop and resume-on-boot
        ├── poller.ts       Background reply polling
        ├── sheet.ts        Spreadsheet parsing
        ├── mime.ts         RFC 822 message building
        ├── crypto.ts       Token encryption
        ├── session.ts      Signed-cookie sessions and auth guards
        ├── repo/           One module per table
        └── routes/         auth, users, emails, campaigns
```

## Getting started

### Prerequisites

- Node.js 18 or later
- A [Neon](https://neon.tech) Postgres database (any Postgres works; Neon is what it's tested on)
- A Google Cloud project with the Gmail API enabled
- A second email address to reply from when testing

### 1. Create the database

1. Create a project at [neon.tech](https://neon.tech).
2. Copy the **pooled** connection string (its host contains `-pooler`) and keep
   `?sslmode=require` on the end.

Tables and indexes are created automatically on first boot. There is no migration step.

### 2. Set up Google Cloud

1. In the [Google Cloud Console](https://console.cloud.google.com/), create or pick a project.
2. **APIs & Services → Library**: enable the **Gmail API**.
3. **OAuth consent screen**: choose External and fill in the basics.
   - **Scopes**: add exactly these four:
     ```
     openid
     https://www.googleapis.com/auth/userinfo.email
     https://www.googleapis.com/auth/gmail.send
     https://www.googleapis.com/auth/gmail.readonly
     ```
   - **Test users**: add every Gmail address you plan to link. While the app is in *Testing*,
     an unlisted account is blocked at consent.
4. **Credentials → Create credentials → OAuth client ID → Web application**.
   - **Authorized redirect URIs**: add this exactly, with no trailing slash:
     ```
     http://localhost:4000/api/auth/google/callback
     ```
5. Copy the Client ID and Client secret.

> [!NOTE]
> `gmail.send` and `gmail.readonly` are *restricted* scopes. They work for test users in Testing
> mode. Publishing to production requires Google's verification.

### 3. Install

```bash
git clone https://github.com/kkedia803/MailBridge.git
cd MailBridge
npm run install:all
```

### 4. Configure

```bash
cp server/.env.example server/.env
```

Fill in `server/.env` (see [Configuration](#configuration)). To generate `SESSION_SECRET` and,
optionally, `TOKEN_ENCRYPTION_KEY`:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### 5. Run

Run the API and UI in two terminals so the server logs stay readable:

```bash
npm run dev:server   # API on http://localhost:4000
```

```bash
npm run dev:client   # UI on http://localhost:5173
```

Or run both from one terminal with `npm run dev`.

Open **http://localhost:5173**. Reply and auto-reply logs print in the server terminal.

> [!TIP]
> If Vite reports a different port (5174, 5175…), something else is using 5173. Use the port it
> prints; the `/api` proxy follows automatically. Set `CLIENT_URL` to match so CORS and the
> OAuth redirect back to the UI work.

### Scripts

| Command (from the repo root) | What it does |
| --- | --- |
| `npm run install:all` | Install server and client dependencies |
| `npm run dev` | Run server and client together |
| `npm run dev:server` / `dev:client` | Run one side only |
| `npm run build` | Compile the server to `server/dist` and build the client to `client/dist` |
| `npm start` | Start the compiled server |

> [!IMPORTANT]
> The Express server does not serve the built client. For a production deployment, host
> `client/dist` separately (or behind the same reverse proxy) and route `/api` to the server.

## Configuration

All settings live in `server/.env`.

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `DATABASE_URL` | Yes | | Neon pooled connection string |
| `SESSION_SECRET` | Yes | | Signs the session cookie. Changing it logs everyone out |
| `GOOGLE_CLIENT_ID` | Yes | | OAuth client ID from the Cloud Console |
| `GOOGLE_CLIENT_SECRET` | Yes | | OAuth client secret |
| `GOOGLE_REDIRECT_URI` | No | `http://localhost:4000/api/auth/google/callback` | Must match the Console entry exactly |
| `PORT` | No | `4000` | API port |
| `CLIENT_URL` | No | `http://localhost:5173` | UI origin, for CORS and post-OAuth redirect |
| `POLL_INTERVAL_MS` | No | `15000` | How often open threads are checked for replies |
| `BULK_SEND_DELAY_MS` | No | `400` | Pause between bulk sends |
| `MAX_RECIPIENTS` | No | `500` | Maximum rows accepted from one spreadsheet |
| `TOKEN_ENCRYPTION_KEY` | No | auto-generated | 64 hex chars (32 bytes). If blank, one is generated on first boot and saved to `server/data/encryption.key` |

## End-to-end walkthrough

You need a **second email address** to reply from. If you send to the account you linked, "our
message" and "their reply" can't be told apart inside the thread.

1. **Sign up.** Create a MailBridge account. This login is separate from the Gmail address you
   send from.
2. **Link Gmail.** Settings → **Connect Gmail** → approve all four scopes. In Testing mode Google
   shows an "unverified app" warning; choose **Advanced → Go to (app name)**. The server logs
   `[auth] linked … (refresh token stored encrypted)`.
3. **Check the token is encrypted.**
   ```sql
   SELECT refresh_token_encrypted FROM gmail_accounts;
   ```
   You should see an `iv:authTag:ciphertext` hex triple, not a `1//0…` token. The browser never
   receives it: `/api/users/me` returns only the address.
4. **Send one.** Click **Compose** and send to your second address. It appears under **Sent** as
   *Waiting for reply* with its message and thread ids.
5. **Reply** from the second address. Use **Reply**, not a new message, so it stays in the
   thread.
6. **Wait about 15 seconds**, or click **Check replies**. Both run the same code.
7. **Observe.** The status changes to **Replied**, the reply shows in the reading pane, an
   *Auto-reply* block appears, and `Thanks, we received your reply.` arrives in the second
   mailbox in the same thread. The server logs `[reply] …` then `[auto-reply] sent …`.
8. **Confirm nothing repeats.** Click **Check replies** six times: the reply count stays the same,
   no new log lines appear, and no second acknowledgement is sent. Reply *again* from the second
   address: the new reply is recorded, but there's still no second auto-reply.
9. **Bulk send.** Make a sheet like this:

   | Full Name | Email | Company |
   | --- | --- | --- |
   | Ada Lovelace | ada@yourtest.com | Analytical Ltd |

   **Bulk send** → drop the file → the Email and Name columns are detected automatically → set a
   subject such as `Hi {{Full Name}}, quick question` and a body using `{{Company}}` →
   **Continue** → check the row-1 preview → **Send**. The campaign screen shows live Sent / Failed
   / Replied counters.
10. **Disconnect.** Settings → **Disconnect Gmail**. The token is revoked at Google and that
    user's campaigns and emails are deleted.

## Idempotency: how "never twice" is enforced

Both guarantees are held by the database, not by application timing, so they hold under
concurrent checks and would hold across multiple server processes.

**A reply is recorded at most once.** `replies.message_id`, Gmail's id for the inbound message, is
the table's primary key. Claiming a reply is:

```sql
INSERT INTO replies (message_id, …) VALUES (…)
ON CONFLICT (message_id) DO NOTHING
RETURNING *
```

Exactly one caller gets a row back. Every other caller gets nothing and moves on.

**A thread is acknowledged at most once.** Claiming the right to send is a conditional update:

```sql
UPDATE emails SET auto_reply_claimed = true
WHERE id = $1 AND auto_reply_claimed = false
RETURNING id
```

Only the first caller gets a row. If the send then fails, the claim is released so the next poll
retries. Recording the reply and sending the acknowledgement are separate steps, so a retry never
reports the same reply twice.

Tested against real Postgres: six concurrent checks on one new reply record it once and send one
acknowledgement.

## Security

- **Refresh tokens** are encrypted with AES-256-GCM before storage and are only decrypted on the
  server.
- **Passwords** are hashed with scrypt using a per-user salt and compared in constant time.
- **Sessions** are signed, httpOnly cookies.
- **Isolation**: every route except signup and login requires a session, and every query is
  scoped by `user_id`, so one account can't read another's mail.
- **`TOKEN_ENCRYPTION_KEY` decrypts every stored refresh token.** The auto-generated key file in
  `server/data/` is fine for local development; use a KMS or secret manager beyond that. Losing
  or changing the key means every user must reconnect Gmail.

## API reference

All routes are under `/api`. Every route except `health`, `signup`, `login` and `me` requires a
session.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Liveness check |
| `POST` | `/api/users/signup` | Create an account and start a session |
| `POST` | `/api/users/login` | Start a session |
| `POST` | `/api/users/logout` | End the session |
| `GET` | `/api/users/me` | Current user, or 401 |
| `GET` | `/api/users/me/gmail` | Gmail link status, address and scopes |
| `GET` | `/api/auth/google` | Redirect to Google consent |
| `GET` | `/api/auth/google/callback` | OAuth callback; redirects to `CLIENT_URL/?auth=success\|error` |
| `POST` | `/api/auth/disconnect` | Revoke the token and delete this user's mail data |
| `GET` | `/api/emails` | List sent emails with reply status |
| `POST` | `/api/emails` | Send a single email (`to`, `subject`, `body`) |
| `POST` | `/api/emails/check` | Check all open threads for replies now |
| `POST` | `/api/campaigns/uploads` | Upload a spreadsheet (5 MB max); returns columns and a preview |
| `GET` | `/api/campaigns` | List campaigns |
| `POST` | `/api/campaigns` | Create and start a campaign |
| `GET` | `/api/campaigns/:id` | Campaign detail with live counters |

## Limitations

- **Polling, not push.** Gmail's `users.watch` with Pub/Sub is the right approach at scale;
  polling cost grows linearly with the number of tracked threads.
- **Threads are polled indefinitely.** There is no archive or cutoff.
- **Bulk sending runs in-process.** Campaigns resume after a restart, but there's no
  retry-with-backoff for transient failures.
- **Gmail's own sending limits apply**, roughly 500 messages a day on a free account.
  `BULK_SEND_DELAY_MS` paces sends; it doesn't raise the limit.
- **OAuth `state` is held in memory.** Restarting the server mid-consent invalidates that flow.
- **Spreadsheets**: only the first sheet is read. Legacy binary `.xls` files may not parse; save
  as `.xlsx` or `.csv` if an upload fails.
- **Accounts are minimal**: no login rate limiting, email verification or password reset.

## Roadmap

- **Reply-triggered follow-up sequences.** Send a configured next email based on what the reply
  says. Per-campaign `auto_reply_enabled` and `auto_reply_body` already exist and are editable in
  the bulk-send wizard; rule evaluation on reply content and multi-step sequences don't yet.
- Gmail push notifications (`users.watch` + Pub/Sub) in place of polling.
- Retry with backoff for failed bulk sends.
- Persisted OAuth state, login rate limiting and password reset.
