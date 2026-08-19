import { useState } from 'react';
import type { SentEmail } from '../types';
import { EmailStatusBadge, EmptyState, fullDate, shortDate } from '../components/ui';

/** Sent list + Gmail-style reading pane. */
export default function SentView({
  emails,
  checking,
  onCheck,
  connected,
}: {
  emails: SentEmail[];
  checking: boolean;
  onCheck: () => void;
  connected: boolean;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const open = emails.find((e) => e.id === openId) ?? null;

  if (open) {
    return (
      <>
        <div className="pane-head">
          <button className="btn btn-ghost btn-sm" onClick={() => setOpenId(null)}>
            ← Back
          </button>
          <div className="grow" />
          <EmailStatusBadge email={open} />
        </div>
        <div className="pane-body">
          <EmailReader email={open} />
        </div>
      </>
    );
  }

  const waiting = emails.filter((e) => e.sendStatus === 'sent' && e.replyStatus !== 'replied').length;

  return (
    <>
      <div className="pane-head">
        <div>
          <h1>Sent</h1>
          <div className="sub">
            {emails.length} message{emails.length === 1 ? '' : 's'} · {waiting} awaiting a reply
          </div>
        </div>
        <div className="grow" />
        <button className="btn" onClick={onCheck} disabled={!connected || checking}>
          {checking ? <span className="spin">◌</span> : '↻'} Check replies
        </button>
      </div>

      <div className="pane-body">
        {emails.length === 0 ? (
          <EmptyState icon="✉️" title="Nothing sent yet">
            <p>Use Compose for a single message, or Bulk send to mail a spreadsheet.</p>
          </EmptyState>
        ) : (
          <div className="mail-list">
            {emails.map((email) => (
              <button key={email.id} className="mail-row" onClick={() => setOpenId(email.id)}>
                <span className="mail-to truncate">
                  {email.toName || email.to}
                  {email.toName && <small className="truncate">{email.to}</small>}
                </span>
                <span className="mail-subject truncate">
                  <b>{email.subject}</b>
                  <span className="snippet">
                    {' — '}
                    {email.replies.length > 0
                      ? `${email.replies.length} repl${email.replies.length === 1 ? 'y' : 'ies'}`
                      : email.body.replace(/\s+/g, ' ').slice(0, 90)}
                  </span>
                </span>
                <span className="mail-meta">
                  <EmailStatusBadge email={email} />
                  <span className="mail-date">{shortDate(email.createdAt)}</span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

function EmailReader({ email }: { email: SentEmail }) {
  return (
    <div className="reader">
      <h2>{email.subject}</h2>
      <div className="muted" style={{ marginBottom: 10 }}>
        To {email.toName ? `${email.toName} <${email.to}>` : email.to} ·{' '}
        {email.sentAt ? fullDate(email.sentAt) : 'not sent'}
      </div>

      <div className="ids">
        messageId {email.messageId ?? '—'}
        <br />
        threadId {email.threadId ?? '—'}
        {email.lastCheckedAt && (
          <>
            <br />
            last checked {fullDate(email.lastCheckedAt)}
          </>
        )}
      </div>

      {email.sendStatus === 'failed' && (
        <div className="notice notice-error" style={{ marginTop: 16 }}>
          <span>Gmail rejected this message: {email.sendError}</span>
        </div>
      )}

      <div className="message">
        <div className="message-head">
          <span className="from">You</span>
          <span className="when">{email.sentAt ? fullDate(email.sentAt) : ''}</span>
        </div>
        <pre className="message-body">{email.body}</pre>
      </div>

      {email.replies.map((reply) => (
        <div key={reply.messageId}>
          <div className="message inbound">
            <div className="message-head">
              <span className="from">{reply.from}</span>
              <span className="when">{fullDate(reply.receivedAt)}</span>
            </div>
            <pre className="message-body">{reply.body || reply.snippet}</pre>
          </div>

          {reply.autoReplyMessageId ? (
            <div className="message auto">
              <div className="message-head">
                <span className="from">You · automatic</span>
                <span className="badge badge-accent">Auto-reply</span>
              </div>
              <pre className="message-body">Thanks, we received your reply.</pre>
              <div className="ids" style={{ marginTop: 8 }}>
                messageId {reply.autoReplyMessageId}
              </div>
            </div>
          ) : (
            <p className="dim" style={{ margin: '10px 0 0 4px' }}>
              No auto-reply for this message — the thread was already acknowledged.
            </p>
          )}
        </div>
      ))}

      {email.sendStatus === 'sent' && email.replies.length === 0 && (
        <p className="dim" style={{ marginTop: 18 }}>
          No reply yet. The backend rechecks this thread every 15 seconds.
        </p>
      )}
    </div>
  );
}
