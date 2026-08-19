import { useMemo, useRef, useState } from 'react';
import { api } from '../api';
import type { ColumnMapping, SkippedRow, UploadResult } from '../types';
import { NoticeBar, type Notice } from '../components/ui';

const NONE = '';
const DEFAULT_AUTO_REPLY = 'Thanks, we received your reply.';

/**
 * Three-step bulk send: upload a sheet, map its columns onto email fields,
 * review the rendered preview and send.
 */
export default function BulkView({
  connected,
  onSent,
}: {
  connected: boolean;
  onSent: (campaignId: string) => void;
}) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [upload, setUpload] = useState<UploadResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [skipped, setSkipped] = useState<SkippedRow[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);

  const [name, setName] = useState('');
  const [mapping, setMapping] = useState<ColumnMapping>({
    email: '',
    name: null,
    subject: null,
    body: null,
  });
  const [subjectTemplate, setSubjectTemplate] = useState('');
  const [bodyTemplate, setBodyTemplate] = useState('');
  const [autoReplyEnabled, setAutoReplyEnabled] = useState(true);
  const [autoReplyBody, setAutoReplyBody] = useState(DEFAULT_AUTO_REPLY);

  async function handleFile(file: File) {
    setBusy(true);
    setNotice(null);
    try {
      const result = await api.uploadSheet(file);
      setUpload(result);
      setName(file.name.replace(/\.[^.]+$/, ''));
      // Pre-select columns whose header looks like the field they feed.
      setMapping({
        email: guess(result.columns, ['email', 'e-mail', 'mail', 'address']) ?? '',
        name: guess(result.columns, ['name', 'full name', 'first name', 'contact']),
        subject: null,
        body: null,
      });
      setStep(2);
    } catch (err) {
      setNotice({ kind: 'error', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (!upload) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await api.createCampaign({
        uploadId: upload.uploadId,
        name,
        mapping,
        subjectTemplate,
        bodyTemplate,
        autoReplyEnabled,
        autoReplyBody,
      });
      setSkipped(result.skipped);
      onSent(result.campaign.id);
    } catch (err) {
      setNotice({ kind: 'error', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  const sample = upload?.preview[0];
  const previewSubject = useMemo(
    () =>
      !sample
        ? ''
        : mapping.subject
          ? sample[mapping.subject] ?? ''
          : render(subjectTemplate, sample),
    [sample, mapping.subject, subjectTemplate],
  );
  const previewBody = useMemo(
    () =>
      !sample
        ? ''
        : mapping.body
          ? sample[mapping.body] ?? ''
          : render(bodyTemplate, sample),
    [sample, mapping.body, bodyTemplate],
  );

  const canContinue = Boolean(
    mapping.email &&
      (mapping.subject || subjectTemplate.trim()) &&
      (mapping.body || bodyTemplate.trim()),
  );

  return (
    <>
      <div className="pane-head">
        <div>
          <h1>Bulk send</h1>
          <div className="sub">Upload a spreadsheet, map the columns, send one email per row.</div>
        </div>
      </div>

      <div className="pane-body padded">
        <div className="steps">
          <Step n={1} label="Upload file" step={step} />
          <div className="step-sep" />
          <Step n={2} label="Map columns" step={step} />
          <div className="step-sep" />
          <Step n={3} label="Review & send" step={step} />
        </div>

        <NoticeBar notice={notice} onClose={() => setNotice(null)} />

        {!connected && (
          <div className="notice notice-info">
            Link a Gmail account in Settings before sending.
          </div>
        )}

        {/* ---------- step 1 ---------- */}
        {step === 1 && (
          <>
            <div
              className={`dropzone${dragOver ? ' over' : ''}`}
              onClick={() => fileInput.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                const file = e.dataTransfer.files?.[0];
                if (file) void handleFile(file);
              }}
            >
              <div className="big">📄</div>
              <p>
                <b>{busy ? 'Reading file…' : 'Drop a spreadsheet here, or click to choose'}</b>
              </p>
              <p>.xlsx, .xls or .csv — the first row is treated as the header</p>
            </div>
            <input
              ref={fileInput}
              type="file"
              accept=".xlsx,.xls,.csv"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleFile(file);
                e.target.value = '';
              }}
            />
            <div className="callout" style={{ marginTop: 20 }}>
              <b>Tip —</b> put one recipient per row with a column for their email address. Any
              other column (name, company, city…) can be dropped into the subject or body as{' '}
              <code>{'{{Column Name}}'}</code>.
            </div>
          </>
        )}

        {/* ---------- step 2 ---------- */}
        {step === 2 && upload && (
          <>
            <div className="callout" style={{ marginBottom: 20 }}>
              <b>{upload.filename}</b> — {upload.rowCount} row{upload.rowCount === 1 ? '' : 's'},{' '}
              {upload.columns.length} columns.{' '}
              {upload.rowCount >= upload.maxRecipients &&
                `Capped at ${upload.maxRecipients} rows. `}
              <button className="link-btn" onClick={() => setStep(1)}>
                Choose a different file
              </button>
            </div>

            <div className="field">
              <label>Campaign name</label>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
            </div>

            <div className="section-title">Map spreadsheet columns</div>
            <div className="row-2">
              <Mapper
                label="Email address"
                required
                columns={upload.columns}
                value={mapping.email}
                onChange={(v) => setMapping({ ...mapping, email: v })}
                hint="Which column holds the recipient's address."
              />
              <Mapper
                label="Recipient name"
                columns={upload.columns}
                value={mapping.name ?? NONE}
                onChange={(v) => setMapping({ ...mapping, name: v || null })}
                hint="Optional. Shown in the sent list."
              />
              <Mapper
                label="Subject column"
                columns={upload.columns}
                value={mapping.subject ?? NONE}
                onChange={(v) => setMapping({ ...mapping, subject: v || null })}
                hint="Optional. Leave unmapped to use the subject template below."
              />
              <Mapper
                label="Body column"
                columns={upload.columns}
                value={mapping.body ?? NONE}
                onChange={(v) => setMapping({ ...mapping, body: v || null })}
                hint="Optional. Leave unmapped to use the body template below."
              />
            </div>

            {!mapping.subject && (
              <div className="field">
                <label>Subject template</label>
                <input
                  className="input"
                  value={subjectTemplate}
                  placeholder="Hi {{Name}}, quick question"
                  onChange={(e) => setSubjectTemplate(e.target.value)}
                />
                <span className="hint">
                  Placeholders: {upload.columns.map((c) => `{{${c}}}`).join('  ')}
                </span>
              </div>
            )}

            {!mapping.body && (
              <div className="field">
                <label>Body template</label>
                <textarea
                  className="textarea"
                  rows={7}
                  value={bodyTemplate}
                  placeholder={'Hello {{Name}},\n\nWe would love your thoughts — just hit reply.\n\nThanks!'}
                  onChange={(e) => setBodyTemplate(e.target.value)}
                />
                <span className="hint">Unknown placeholders resolve to an empty string.</span>
              </div>
            )}

            <div className="section-title">Automatic reply</div>
            <label className="check">
              <input
                type="checkbox"
                checked={autoReplyEnabled}
                onChange={(e) => setAutoReplyEnabled(e.target.checked)}
              />
              <span>
                When a recipient replies, send one acknowledgement back in the same thread.
                <span className="hint" style={{ display: 'block' }}>
                  Sent at most once per thread, no matter how many times they reply.
                </span>
              </span>
            </label>
            {autoReplyEnabled && (
              <div className="field" style={{ marginTop: 12 }}>
                <label>Acknowledgement text</label>
                <input
                  className="input"
                  value={autoReplyBody}
                  onChange={(e) => setAutoReplyBody(e.target.value)}
                />
              </div>
            )}

            <div className="section-title">File preview (first {upload.preview.length} rows)</div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    {upload.columns.map((c) => (
                      <th key={c}>{c}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {upload.preview.map((row, i) => (
                    <tr key={i}>
                      {upload.columns.map((c) => (
                        <td key={c}>{row[c]}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div style={{ marginTop: 22, display: 'flex', gap: 10 }}>
              <button className="btn" onClick={() => setStep(1)}>
                Back
              </button>
              <button className="btn btn-primary" disabled={!canContinue} onClick={() => setStep(3)}>
                Continue
              </button>
              {!canContinue && (
                <span className="dim" style={{ alignSelf: 'center' }}>
                  Map an email column and provide a subject and body.
                </span>
              )}
            </div>
          </>
        )}

        {/* ---------- step 3 ---------- */}
        {step === 3 && upload && (
          <>
            <div className="section-title" style={{ marginTop: 0 }}>
              Preview for row 1
            </div>
            <div className="message">
              <div className="message-head">
                <span className="from">To {sample?.[mapping.email]}</span>
              </div>
              <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 8 }}>{previewSubject}</div>
              <pre className="message-body">{previewBody}</pre>
            </div>

            <div className="callout" style={{ marginTop: 20 }}>
              Sending to up to <b>{upload.rowCount}</b> recipient{upload.rowCount === 1 ? '' : 's'},
              one message each, roughly 2–3 per second. Rows with a missing, invalid or duplicate
              address are skipped and listed afterwards.
              {autoReplyEnabled && ' Each thread gets at most one automatic acknowledgement.'}
            </div>

            {skipped.length > 0 && (
              <>
                <div className="section-title">Skipped rows ({skipped.length})</div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Row</th>
                        <th>Reason</th>
                      </tr>
                    </thead>
                    <tbody>
                      {skipped.map((s) => (
                        <tr key={s.row}>
                          <td>{s.row}</td>
                          <td>{s.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            <div style={{ marginTop: 22, display: 'flex', gap: 10 }}>
              <button className="btn" onClick={() => setStep(2)} disabled={busy}>
                Back
              </button>
              <button className="btn btn-primary" onClick={submit} disabled={busy || !connected}>
                {busy ? 'Starting…' : `Send to ${upload.rowCount} recipients`}
              </button>
            </div>
          </>
        )}
      </div>
    </>
  );
}

function Step({ n, label, step }: { n: number; label: string; step: number }) {
  const state = step === n ? 'active' : step > n ? 'done' : '';
  return (
    <div className={`step ${state}`}>
      <span className="dot">{step > n ? '✓' : n}</span>
      <span>{label}</span>
    </div>
  );
}

function Mapper({
  label,
  columns,
  value,
  onChange,
  hint,
  required,
}: {
  label: string;
  columns: string[];
  value: string;
  onChange: (value: string) => void;
  hint: string;
  required?: boolean;
}) {
  return (
    <div className="field">
      <label>
        {label}
        {required && <span style={{ color: 'var(--danger)' }}> *</span>}
      </label>
      <select className="select" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value={NONE}>{required ? '— choose a column —' : '— not mapped —'}</option>
        {columns.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>
      <span className="hint">{hint}</span>
    </div>
  );
}

/** Mirrors the server's renderTemplate so the preview matches what is sent. */
function render(template: string, row: Record<string, string>): string {
  const lookup = new Map(Object.entries(row).map(([k, v]) => [k.trim().toLowerCase(), v]));
  return template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_m, key: string) =>
    lookup.get(String(key).trim().toLowerCase()) ?? '',
  );
}

function guess(columns: string[], candidates: string[]): string | null {
  const found = columns.find((c) => candidates.includes(c.trim().toLowerCase()));
  return found ?? columns.find((c) => candidates.some((x) => c.toLowerCase().includes(x))) ?? null;
}
