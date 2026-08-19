import { api, startGoogleConnect } from '../api';
import type { CurrentUser } from '../types';
import { fullDate } from '../components/ui';

const SCOPES = [
  'openid',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/gmail.readonly',
];

export default function SettingsView({
  user,
  onChanged,
  onNotice,
}: {
  user: CurrentUser;
  onChanged: () => void;
  onNotice: (kind: 'ok' | 'error', text: string) => void;
}) {
  async function disconnect() {
    const ok = window.confirm(
      'Disconnect Gmail?\n\nThe stored token is revoked at Google, and every campaign and tracked email for this account is deleted.',
    );
    if (!ok) return;
    try {
      await api.disconnectGmail();
      onNotice('ok', 'Gmail disconnected and local mail data cleared.');
      onChanged();
    } catch (err) {
      onNotice('error', (err as Error).message);
    }
  }

  return (
    <>
      <div className="pane-head">
        <div>
          <h1>Settings</h1>
          <div className="sub">Your account and the Gmail mailbox it sends from.</div>
        </div>
      </div>

      <div className="pane-body padded">
        <div className="section-title" style={{ marginTop: 0 }}>
          MailBridge account
        </div>
        <div className="callout">
          <div>
            <b>{user.name}</b> — {user.email}
          </div>
          <div className="dim" style={{ marginTop: 4 }}>
            Member since {fullDate(user.createdAt)}
          </div>
        </div>

        <div className="section-title">Gmail connection</div>
        {user.gmail.connected ? (
          <>
            <div className="callout">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <span className="badge badge-ok">Connected</span>
                <b style={{ color: 'var(--text)' }}>{user.gmail.email}</b>
              </div>
              <div className="dim" style={{ marginTop: 8 }}>
                Linked {user.gmail.connectedAt ? fullDate(user.gmail.connectedAt) : ''}. The refresh
                token is encrypted with AES-256-GCM before it is written to the database and is
                never sent to the browser.
              </div>
            </div>
            <button className="btn btn-danger" style={{ marginTop: 16 }} onClick={disconnect}>
              Disconnect Gmail
            </button>
          </>
        ) : (
          <>
            <div className="callout">
              <span className="badge badge-idle">Not connected</span>
              <div style={{ marginTop: 10 }}>
                Link a Gmail mailbox to send from. You will be asked to approve these scopes:
              </div>
              <ul className="mono" style={{ margin: '10px 0 0', paddingLeft: 18, lineHeight: 1.9 }}>
                {SCOPES.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </div>
            <button className="btn btn-primary" style={{ marginTop: 16 }} onClick={startGoogleConnect}>
              Connect Gmail
            </button>
          </>
        )}

        <div className="section-title">How replies are handled</div>
        <div className="callout">
          The backend rechecks every open thread every 15 seconds, and the <b>Check replies</b>{' '}
          button on the Sent screen runs the same code on demand. A reply is recorded exactly once
          (the reply's Gmail message id is a database primary key), and each thread receives at most
          one automatic acknowledgement.
        </div>
      </div>
    </>
  );
}
