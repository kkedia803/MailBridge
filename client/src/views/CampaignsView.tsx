import { useEffect, useState } from 'react';
import { api } from '../api';
import type { Campaign, SentEmail } from '../types';
import {
  CampaignStatusBadge,
  EmailStatusBadge,
  EmptyState,
  fullDate,
  shortDate,
} from '../components/ui';

export default function CampaignsView({
  campaigns,
  openId,
  onOpen,
}: {
  campaigns: Campaign[];
  openId: string | null;
  onOpen: (id: string | null) => void;
}) {
  if (openId) return <CampaignDetail id={openId} onBack={() => onOpen(null)} />;

  return (
    <>
      <div className="pane-head">
        <div>
          <h1>Campaigns</h1>
          <div className="sub">{campaigns.length} bulk send{campaigns.length === 1 ? '' : 's'}</div>
        </div>
      </div>
      <div className="pane-body">
        {campaigns.length === 0 ? (
          <EmptyState icon="📊" title="No campaigns yet">
            <p>Bulk send a spreadsheet and it will show up here with live progress.</p>
          </EmptyState>
        ) : (
          <div className="mail-list">
            {campaigns.map((c) => (
              <button key={c.id} className="mail-row" onClick={() => onOpen(c.id)}>
                <span className="mail-to truncate">{c.name}</span>
                <span className="mail-subject truncate">
                  <span className="snippet">
                    {c.sentCount}/{c.total} sent
                    {c.failedCount > 0 && ` · ${c.failedCount} failed`}
                    {c.repliedCount > 0 && ` · ${c.repliedCount} replied`}
                  </span>
                </span>
                <span className="mail-meta">
                  <CampaignStatusBadge campaign={c} />
                  <span className="mail-date">{shortDate(c.createdAt)}</span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

/** Detail view. Polls itself while the campaign is still sending. */
function CampaignDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const [campaign, setCampaign] = useState<Campaign | null>(null);
  const [emails, setEmails] = useState<SentEmail[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let timer: number | undefined;

    const load = async () => {
      try {
        const data = await api.getCampaign(id);
        if (!active) return;
        setCampaign(data.campaign);
        setEmails(data.emails);
        // Poll fast while sending, slowly once it has settled.
        timer = window.setTimeout(load, data.campaign.status === 'sending' ? 1500 : 15000);
      } catch (err) {
        if (active) setError((err as Error).message);
      }
    };

    void load();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [id]);

  if (error) {
    return (
      <>
        <div className="pane-head">
          <button className="btn btn-ghost btn-sm" onClick={onBack}>
            ← Back
          </button>
        </div>
        <div className="pane-body padded">
          <div className="notice notice-error">{error}</div>
        </div>
      </>
    );
  }

  if (!campaign) {
    return (
      <div className="pane-body padded">
        <p className="muted">Loading…</p>
      </div>
    );
  }

  const done = campaign.sentCount + campaign.failedCount;
  const percent = campaign.total === 0 ? 0 : Math.round((done / campaign.total) * 100);

  return (
    <>
      <div className="pane-head">
        <button className="btn btn-ghost btn-sm" onClick={onBack}>
          ← Back
        </button>
        <div>
          <h1>{campaign.name}</h1>
          <div className="sub">Created {fullDate(campaign.createdAt)}</div>
        </div>
        <div className="grow" />
        <CampaignStatusBadge campaign={campaign} />
      </div>

      <div className="pane-body padded">
        <div className="stats">
          <div className="stat">
            <div className="n">{campaign.total}</div>
            <div className="k">Recipients</div>
          </div>
          <div className="stat">
            <div className="n" style={{ color: 'var(--ok)' }}>{campaign.sentCount}</div>
            <div className="k">Sent</div>
          </div>
          <div className="stat">
            <div className="n" style={{ color: 'var(--danger)' }}>{campaign.failedCount}</div>
            <div className="k">Failed</div>
          </div>
          <div className="stat">
            <div className="n" style={{ color: 'var(--accent)' }}>{campaign.repliedCount}</div>
            <div className="k">Replied</div>
          </div>
        </div>

        <div className="progress">
          <div style={{ width: `${percent}%` }} />
        </div>

        {campaign.autoReplyEnabled ? (
          <div className="callout">
            Auto-reply is <b>on</b>: “{campaign.autoReplyBody}” — sent at most once per thread.
          </div>
        ) : (
          <div className="callout">Auto-reply is off for this campaign.</div>
        )}

        <div className="section-title">Recipients</div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>To</th>
                <th>Subject</th>
                <th>Status</th>
                <th>Replies</th>
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {emails.map((email) => (
                <tr key={email.id}>
                  <td>{email.toName ? `${email.toName} <${email.to}>` : email.to}</td>
                  <td>{email.subject}</td>
                  <td>
                    <EmailStatusBadge email={email} />
                  </td>
                  <td>{email.replies.length || '—'}</td>
                  <td className="dim">
                    {email.sendStatus === 'failed'
                      ? email.sendError
                      : email.replies[0]?.body.slice(0, 60) || '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
