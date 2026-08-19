import { useState, type FormEvent } from 'react';
import { api } from '../api';
import type { CurrentUser } from '../types';
import { NoticeBar, type Notice } from '../components/ui';

/** Sign-in / sign-up gate. Nothing else in the app renders until this passes. */
export default function AuthView({ onAuthed }: { onAuthed: (user: CurrentUser) => void }) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const { user } =
        mode === 'login'
          ? await api.login({ email, password })
          : await api.signup({ name, email, password });
      onAuthed(user);
    } catch (err) {
      setNotice({ kind: 'error', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-screen">
      <div className="auth-card">
        <div className="brand">
          <div className="brand-mark">M</div>
          <div className="brand-name">
            <b>Mail</b>Bridge
          </div>
        </div>

        <h1>{mode === 'login' ? 'Sign in' : 'Create your account'}</h1>
        <p className="lede">
          {mode === 'login'
            ? 'Use your MailBridge account to continue.'
            : 'One account, then link the Gmail mailbox you want to send from.'}
        </p>

        <NoticeBar notice={notice} onClose={() => setNotice(null)} />

        <form onSubmit={submit}>
          {mode === 'signup' && (
            <div className="field">
              <label htmlFor="name">Name</label>
              <input
                id="name"
                className="input"
                value={name}
                required
                autoComplete="name"
                onChange={(e) => setName(e.target.value)}
              />
            </div>
          )}

          <div className="field">
            <label htmlFor="email">Email</label>
            <input
              id="email"
              className="input"
              type="email"
              value={email}
              required
              autoComplete="email"
              onChange={(e) => setEmail(e.target.value)}
            />
            {mode === 'signup' && (
              <span className="hint">
                This is your MailBridge login. It does not have to be the Gmail address you send from.
              </span>
            )}
          </div>

          <div className="field">
            <label htmlFor="password">Password</label>
            <input
              id="password"
              className="input"
              type="password"
              value={password}
              required
              minLength={mode === 'signup' ? 8 : undefined}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              onChange={(e) => setPassword(e.target.value)}
            />
            {mode === 'signup' && <span className="hint">At least 8 characters.</span>}
          </div>

          <button className="btn btn-primary" type="submit" disabled={busy} style={{ width: '100%', justifyContent: 'center' }}>
            {busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}
          </button>
        </form>

        <div className="auth-switch">
          {mode === 'login' ? "Don't have an account? " : 'Already registered? '}
          <button
            className="link-btn"
            onClick={() => {
              setMode(mode === 'login' ? 'signup' : 'login');
              setNotice(null);
            }}
          >
            {mode === 'login' ? 'Sign up' : 'Sign in'}
          </button>
        </div>
      </div>
    </div>
  );
}
