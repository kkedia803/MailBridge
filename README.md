# MailBridge

Send email from a connected Gmail account — one at a time or in bulk from a spreadsheet —
then watch each thread for a reply and acknowledge it automatically, exactly once.

```
MailBridge/
├── server/          Node + Express + TypeScript API, Neon Postgres
│   ├── src/
│   │   ├── repo/    one module per table
│   │   └── data/    encryption.key only (created at runtime, gitignored)
│   └── .env.example
└── client/          React + Vite + TypeScript UI
```

## What it does

1. **Accounts** — sign up / sign in with email + password. Sessions are a signed, httpOnly cookie.
2. **Link Gmail** — each user connects their own mailbox via Google OAuth. The refresh token is
   encrypted (AES-256-GCM) before it reaches the database and never leaves the backend.
3. **Compose** — send a single email; its Gmail message id and thread id are stored.
4. **Bulk send** — upload `.xlsx`/`.xls`/`.csv`, map columns onto Email / Name / Subject / Body,
   use `{{Column}}` placeholders in templates, and send one message per row.
5. **Reply detection** — every open thread is polled every 15 seconds, plus a manual
   **Check replies** button.
6. **On a reply** — it appears in the UI, status flips `Waiting for reply` → `Replied`, the
   backend logs it, and one acknowledgement goes out in the same thread.
7. **Never twice** — enforced by the database, not by timing. See *Idempotency* below.
8. **Disconnect Gmail** — revokes at Google and deletes that user's mail data.

---

## 1. Neon database

1. Create a project at [neon.tech](https://neon.tech).
2. Copy the **pooled** connection string (its host contains `-pooler`), keeping `?sslmode=require`.
3. Put it in `server/.env` as `DATABASE_URL`.

Tables are created automatically on first boot with `CREATE TABLE IF NOT EXISTS` — there is no
migration step and nothing to run by hand.

## 2. Google Cloud setup

1. [Google Cloud Console](https://console.cloud.google.com/) → create or pick a project.
2. **APIs & Services → Library →** enable the **Gmail API**.
3. **OAuth consent screen** → External → fill in the basics.
   - **Scopes** — add exactly these four:
     ```
     openid
     https://www.googleapis.com/auth/userinfo.email
     https://www.googleapis.com/auth/gmail.send
     https://www.googleapis.com/auth/gmail.readonly
     ```
   - **Test users** — add every Gmail address you plan to link. While the app is in *Testing*,
     an unlisted account is blocked at consent.
4. **Credentials → Create credentials → OAuth client ID → Web application**.
   - **Authorized redirect URIs** — add exactly, no trailing slash:
     ```
     http://localhost:4000/api/auth/google/callback
     ```
5. Copy the Client ID and Client secret.

> `gmail.send` and `gmail.readonly` are *restricted* scopes. They work fine for test users in
> Testing mode; publishing to production would require Google verification.

## 3. Install

```bash
cd MailBridge
npm run install:all
```

## 4. Configure

```bash
cp server/.env.example server/.env
```

Fill in `server/.env`:

| Variable | What to put |
| --- | --- |
| `DATABASE_URL` | Your Neon pooled connection string |
| `SESSION_SECRET` | Any long random string (see below) |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | From the Console |
| `GOOGLE_REDIRECT_URI` | Must match the Console entry exactly |
| `TOKEN_ENCRYPTION_KEY` | Optional — generated on first boot if blank |

Generate the secrets:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

## 5. Run

```bash
# terminal 1 — API on :4000
cd server && npm run dev

# terminal 2 — UI on :5173
cd client && npm run dev
```

Open **http://localhost:5173** and keep terminal 1 visible — reply and auto-reply logs print there.

> If Vite reports a different port (5174, 5175…), something else is already using 5173. Use the
> port it prints; the `/api` proxy follows automatically.

Production build: `npm run build`, then `cd server && npm start`.

---

## End-to-end test

You need a **second email address** to reply from. Sending to the account you linked makes "our
message" and "their reply" indistinguishable inside the thread.

1. **Sign up.** Create a MailBridge account. This login is separate from the Gmail address you
   send from.
2. **Link Gmail.** Settings → **Connect Gmail** → approve all four scopes. Google shows an
   "unverified app" warning in Testing mode: **Advanced → Go to (app name)**.
   Terminal 1 logs `[auth] linked … (refresh token stored encrypted)`.
3. **Check the token is encrypted.**
   ```sql
   SELECT refresh_token_encrypted FROM gmail_accounts;
   ```
   You should see an `iv:authTag:ciphertext` hex triple, not a `1//0…` token. The browser never
   receives it — `/api/users/me` returns only the address.
4. **Send one.** Click **Compose**, send to your second address. It appears under **Sent** as
   *Waiting for reply* with its message and thread ids.
5. **Reply** from the second address — use **Reply**, not compose, so it stays in the thread.
6. **Wait ~15s**, or click **Check replies**. Both run identical code.
7. **Observe.** Status flips to **Replied**, the reply renders in the reading pane, an
   *Auto-reply* block appears, and `Thanks, we received your reply.` lands in the second mailbox
   in-thread. Terminal 1 logs `[reply] …` then `[auto-reply] sent …`.
8. **Prove nothing repeats.** Hit **Check replies** six times — the reply count stays put, no new
   log lines, no second acknowledgement. Reply *again* from the second address: the new reply is
   recorded, but still no second auto-reply.
9. **Bulk send.** Make a sheet like:

   | Full Name | Email | Company |
   | --- | --- | --- |
   | Ada Lovelace | ada@yourtest.com | Analytical Ltd |

   **Bulk send** → drop the file → the Email and Name columns are auto-detected → set a subject
   template like `Hi {{Full Name}}, quick question` and a body using `{{Company}}` → **Continue**
   → check the row-1 preview → **Send**. Rows with a missing, invalid or duplicate address are
   skipped and listed. The campaign screen shows live Sent / Failed / Replied counters.
10. **Disconnect.** Settings → **Disconnect Gmail**. The token is revoked at Google and that
    user's campaigns and emails are deleted.

---

## Idempotency — how "never twice" is enforced

Two guarantees, both held by the database rather than by application timing, so they survive
concurrent checks and would survive multiple server processes.

**A reply is recorded at most once.** `replies.message_id` — Gmail's id for the inbound message —
is the table's PRIMARY KEY. Claiming a reply is:

```sql
INSERT INTO replies (message_id, …) VALUES (…)
ON CONFLICT (message_id) DO NOTHING
RETURNING *
```

Exactly one caller gets a row back; every other caller gets nothing and moves on.

**A thread is acknowledged at most once.** Claiming the right to send is a conditional update:

```sql
UPDATE emails SET auto_reply_claimed = true
WHERE id = $1 AND auto_reply_claimed = false
RETURNING id
```

Only the first caller gets a row. If the send then *fails*, the claim is released so the next
poll retries — recording the reply and sending the acknowledgement are deliberately separate
steps, so a retry never re-reports the reply.

Verified against real Postgres: six concurrent checks on one fresh reply record it exactly once
and send exactly one acknowledgement.

**What counts as a reply.** A thread message is ignored if its id is in `emails.our_message_ids`
(our original and our acknowledgements), or if it carries the `SENT` label without `INBOX` —
which covers a reply the user typed in Gmail themselves.

---

## API

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/users/signup` · `/login` · `/logout` | Account and session |
| `GET` | `/api/users/me` | Current user + Gmail link status |
| `GET` | `/api/auth/google` | Redirect to Google consent (requires a session) |
| `GET` | `/api/auth/google/callback` | OAuth callback → `CLIENT_URL/?auth=success\|error` |
| `POST` | `/api/auth/disconnect` | Revoke and wipe this user's mail data |
| `GET` · `POST` | `/api/emails` | List / send a single email |
| `POST` | `/api/emails/check` | Manual reply check |
| `POST` | `/api/campaigns/uploads` | Upload a sheet → columns + preview |
| `GET` · `POST` | `/api/campaigns` | List / create-and-start a campaign |
| `GET` | `/api/campaigns/:id` | Campaign detail with live counters |

Every route except signup/login is gated on a valid session, and every query is scoped by
`user_id`, so one account cannot read another's mail.

---

## Deferred

**Reply-triggered follow-up sequences** — sending a *configured* next email based on what the
reply contains. The groundwork is in place: `campaigns.auto_reply_enabled` and
`campaigns.auto_reply_body` are already per-campaign and editable in the bulk-send wizard. What
does not exist yet is rule evaluation (conditions on reply content) or multi-step sequences.

## Scope and limits

- **Polling, not push.** Gmail's `users.watch` + Pub/Sub is the real answer at scale; polling
  costs grow linearly with tracked threads.
- **Threads are polled indefinitely** — no archive or cutoff.
- **Bulk sending is in-process.** A campaign resumes on restart (only rows still `queued` are
  picked up, so nothing sends twice), but there is no retry-with-backoff for transient failures.
- **Gmail's own limits apply** — roughly 500 messages/day on a free account. `BULK_SEND_DELAY_MS`
  paces sends; it does not raise the ceiling.
- **In-memory OAuth `state`.** Restarting the server mid-consent invalidates the pending flow.
- **`TOKEN_ENCRYPTION_KEY` decrypts every stored refresh token.** When auto-generated it sits in
  `server/data/encryption.key` next to the app — fine for local development, but use a KMS or a
  real secret store beyond that. Losing or changing it forces every user to reconnect Gmail.
- **Password hashing is scrypt** with per-user salts and constant-time comparison. There is no
  rate limiting on login, no email verification, and no password reset.
