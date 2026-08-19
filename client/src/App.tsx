import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from './api';
import { initials, NoticeBar, type Notice } from './components/ui';
import AuthView from './views/AuthView';
import BulkView from './views/BulkView';
import CampaignsView from './views/CampaignsView';
import ComposePanel from './views/ComposePanel';
import SentView from './views/SentView';
import SettingsView from './views/SettingsView';
import type { Campaign, CurrentUser, SentEmail } from './types';

type View = 'sent' | 'bulk' | 'campaigns' | 'settings';

/** Matches the backend poll so the list stays roughly in step with it. */
const REFRESH_MS = 15_000;

export default function App() {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [booting, setBooting] = useState(true);

  const [view, setView] = useState<View>('sent');
  const [emails, setEmails] = useState<SentEmail[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [openCampaign, setOpenCampaign] = useState<string | null>(null);
  const [composing, setComposing] = useState(false);
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  const say = useCallback((kind: Notice['kind'], text: string) => setNotice({ kind, text }), []);

  // --- session bootstrap ----------------------------------------------------
  useEffect(() => {
    api
      .me()
      .then(({ user: me }) => setUser(me))
      .catch(() => setUser(null))
      .finally(() => setBooting(false));
  }, []);

  // Surface the ?auth=... result the Google callback redirected back with.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const auth = params.get('auth');
    if (auth === 'success') say('ok', 'Gmail connected.');
    else if (auth === 'error') {
      say('error', `Could not connect Gmail (${params.get('reason') ?? 'unknown error'}).`);
    }
    if (auth) window.history.replaceState({}, '', window.location.pathname);
  }, [say]);

  // --- data refresh ---------------------------------------------------------
  const refresh = useCallback(async () => {
    if (!user) return;
    try {
      const [me, mail, camps] = await Promise.all([
        api.me(),
        api.listEmails(),
        api.listCampaigns(),
      ]);
      setUser(me.user);
      setEmails(mail.emails);
      setCampaigns(camps.campaigns);
    } catch (err) {
      // A 401 means the session lapsed — drop back to the sign-in screen.
      if (err instanceof ApiError && err.status === 401) setUser(null);
    }
  }, [user]);

  useEffect(() => {
    if (!user) return;
    void refresh();
    const id = setInterval(() => void refresh(), REFRESH_MS);
    return () => clearInterval(id);
  }, [user, refresh]);

  async function checkReplies() {
    setChecking(true);
    setNotice(null);
    try {
      const result = await api.checkReplies();
      setEmails(result.emails);
      say(
        result.errors.length ? 'error' : 'ok',
        result.errors.length
          ? `Checked ${result.checkedThreads} thread(s) with errors: ${result.errors.join('; ')}`
          : `Checked ${result.checkedThreads} thread(s) — ${result.newReplies} new repl${
              result.newReplies === 1 ? 'y' : 'ies'
            }, ${result.autoRepliesSent} auto-repl${
              result.autoRepliesSent === 1 ? 'y' : 'ies'
            } sent.`,
      );
      void refresh();
    } catch (err) {
      say('error', (err as Error).message);
    } finally {
      setChecking(false);
    }
  }

  async function signOut() {
    await api.logout().catch(() => undefined);
    setUser(null);
    setEmails([]);
    setCampaigns([]);
    setView('sent');
  }

  if (booting) {
    return (
      <div className="auth-screen">
        <p className="muted">Loading…</p>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthView
        onAuthed={(me) => {
          setUser(me);
          say('ok', `Welcome, ${me.name.split(' ')[0]}.`);
        }}
      />
    );
  }

  const connected = user.gmail.connected;
  const waiting = emails.filter((e) => e.sendStatus === 'sent' && e.replyStatus !== 'replied').length;

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">M</div>
          <div className="brand-name">
            <b>Mail</b>Bridge
          </div>
        </div>

        {connected ? (
          <span className="badge badge-ok">Gmail · {user.gmail.email}</span>
        ) : (
          <button className="badge badge-wait" style={{ border: 'none', cursor: 'pointer' }} onClick={() => setView('settings')}>
            Gmail not connected — click to link
          </button>
        )}

        <div className="topbar-spacer" />

        <div className="account-chip">
          <div className="who">
            {user.name}
            <small>{user.email}</small>
          </div>
          <div className="avatar">{initials(user.name || user.email)}</div>
        </div>
        <button className="btn btn-ghost btn-sm" onClick={signOut}>
          Sign out
        </button>
      </header>

      <div className="body">
        <nav className="sidebar">
          <button
            className="compose-btn"
            disabled={!connected}
            onClick={() => setComposing(true)}
            title={connected ? 'Write a single email' : 'Connect Gmail first'}
          >
            <span className="nav-icon">✎</span>
            <span>Compose</span>
          </button>

          <NavItem icon="➤" label="Sent" count={emails.length} active={view === 'sent'} onClick={() => setView('sent')} />
          <NavItem icon="⏳" label="Awaiting reply" count={waiting} active={false} onClick={() => setView('sent')} />

          <div className="nav-section">Bulk</div>
          <NavItem icon="⇪" label="Bulk send" active={view === 'bulk'} onClick={() => setView('bulk')} />
          <NavItem
            icon="▦"
            label="Campaigns"
            count={campaigns.length}
            active={view === 'campaigns'}
            onClick={() => {
              setOpenCampaign(null);
              setView('campaigns');
            }}
          />

          <div className="nav-section">Account</div>
          <NavItem icon="⚙" label="Settings" active={view === 'settings'} onClick={() => setView('settings')} />

          <div className="sidebar-note">
            Replies are polled every 15 seconds. Each thread gets at most one automatic
            acknowledgement.
          </div>
        </nav>

        <main className="main">
          {notice && (
            <div style={{ padding: '14px 20px 0' }}>
              <NoticeBar notice={notice} onClose={() => setNotice(null)} />
            </div>
          )}

          {view === 'sent' && (
            <SentView emails={emails} checking={checking} onCheck={checkReplies} connected={connected} />
          )}

          {view === 'bulk' && (
            <BulkView
              connected={connected}
              onSent={(campaignId) => {
                say('ok', 'Campaign started — watch it send below.');
                setOpenCampaign(campaignId);
                setView('campaigns');
                void refresh();
              }}
            />
          )}

          {view === 'campaigns' && (
            <CampaignsView campaigns={campaigns} openId={openCampaign} onOpen={setOpenCampaign} />
          )}

          {view === 'settings' && (
            <SettingsView user={user} onChanged={refresh} onNotice={say} />
          )}
        </main>
      </div>

      {composing && (
        <ComposePanel
          onClose={() => setComposing(false)}
          onSent={(message) => {
            say('ok', message);
            setView('sent');
            void refresh();
          }}
        />
      )}
    </div>
  );
}

function NavItem({
  icon,
  label,
  count,
  active,
  onClick,
}: {
  icon: string;
  label: string;
  count?: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button className={`nav-item${active ? ' active' : ''}`} onClick={onClick}>
      <span className="nav-icon">{icon}</span>
      <span>{label}</span>
      {count !== undefined && count > 0 && <span className="count">{count}</span>}
    </button>
  );
}
