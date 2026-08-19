import type { ReactNode } from 'react';
import type { Campaign, SentEmail } from '../types';

export interface Notice {
  kind: 'ok' | 'error' | 'info';
  text: string;
}

export function NoticeBar({ notice, onClose }: { notice: Notice | null; onClose: () => void }) {
  if (!notice) return null;
  return (
    <div className={`notice notice-${notice.kind}`} role="status">
      <span>{notice.text}</span>
      <button className="close" onClick={onClose} aria-label="Dismiss">
        ✕
      </button>
    </div>
  );
}

export function EmptyState({ icon, title, children }: { icon: string; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <div className="big">{icon}</div>
      <p style={{ color: 'var(--text-2)', fontWeight: 600 }}>{title}</p>
      {children}
    </div>
  );
}

/** One badge that folds send failures and reply state into a single status. */
export function EmailStatusBadge({ email }: { email: SentEmail }) {
  if (email.sendStatus === 'failed') return <span className="badge badge-danger">Failed</span>;
  if (email.sendStatus === 'queued') return <span className="badge badge-idle">Queued</span>;
  if (email.replyStatus === 'replied') return <span className="badge badge-ok">Replied</span>;
  return <span className="badge badge-wait">Waiting for reply</span>;
}

export function CampaignStatusBadge({ campaign }: { campaign: Campaign }) {
  if (campaign.status === 'sending') {
    return (
      <span className="badge badge-accent">
        <span className="spin">◌</span> Sending
      </span>
    );
  }
  if (campaign.status === 'failed') return <span className="badge badge-danger">Failed</span>;
  return <span className="badge badge-ok">Sent</span>;
}

export function initials(value: string): string {
  const parts = value.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/** Gmail-style: time for today, "12 Aug" for this year, else the full date. */
export function shortDate(iso: string): string {
  const date = new Date(iso);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  if (date.getFullYear() === now.getFullYear()) {
    return date.toLocaleDateString([], { day: 'numeric', month: 'short' });
  }
  return date.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
}

export function fullDate(iso: string): string {
  return new Date(iso).toLocaleString();
}
