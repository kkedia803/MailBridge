import { useState, type FormEvent } from 'react';
import { api } from '../api';

/** Gmail-style floating compose window for one-off sends. */
export default function ComposePanel({
  onClose,
  onSent,
}: {
  onClose: () => void;
  onSent: (message: string) => void;
}) {
  const [to, setTo] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(event: FormEvent) {
    event.preventDefault();
    setSending(true);
    setError(null);
    try {
      await api.sendEmail({ to, subject, body });
      onSent(`Email sent to ${to}.`);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSending(false);
    }
  }

  return (
    <form className="compose-panel" onSubmit={send}>
      <div className="compose-head">
        <span>New message</span>
        <span className="grow" />
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>

      <div className="compose-body">
        {error && <div className="notice notice-error" style={{ marginTop: 10 }}>{error}</div>}

        <div className="compose-line">
          <label htmlFor="c-to">To</label>
          <input
            id="c-to"
            type="email"
            required
            value={to}
            placeholder="recipient@example.com"
            onChange={(e) => setTo(e.target.value)}
          />
        </div>
        <div className="compose-line">
          <label htmlFor="c-subject">Subject</label>
          <input
            id="c-subject"
            required
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
          />
        </div>
        <textarea
          required
          value={body}
          placeholder="Write your message. Reply to it from another account to test reply detection."
          onChange={(e) => setBody(e.target.value)}
        />
      </div>

      <div className="compose-foot">
        <button className="btn btn-primary" type="submit" disabled={sending}>
          {sending ? 'Sending…' : 'Send'}
        </button>
        <span className="dim">Replies are tracked automatically.</span>
      </div>
    </form>
  );
}
