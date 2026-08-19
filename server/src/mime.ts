import type { gmail_v1 } from 'googleapis';

/** RFC 2047 encoded-word, only when the header value isn't plain ASCII. */
function encodeHeader(value: string): string {
  // eslint-disable-next-line no-control-regex
  if (/^[\x00-\x7F]*$/.test(value)) return value;
  return `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`;
}

export interface OutgoingMessage {
  to: string;
  from: string;
  subject: string;
  body: string;
  /** RFC822 Message-ID of the message being answered (not the Gmail id). */
  inReplyTo?: string | null;
  references?: string | null;
}

/** Builds an RFC 2822 message and base64url-encodes it for `users.messages.send`. */
export function buildRawMessage(msg: OutgoingMessage): string {
  const headers = [
    `From: ${msg.from}`,
    `To: ${msg.to}`,
    `Subject: ${encodeHeader(msg.subject)}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
  ];
  if (msg.inReplyTo) headers.push(`In-Reply-To: ${msg.inReplyTo}`);
  if (msg.references) headers.push(`References: ${msg.references}`);

  const raw = `${headers.join('\r\n')}\r\n\r\n${msg.body}`;
  return Buffer.from(raw, 'utf8').toString('base64url');
}

export function header(
  message: gmail_v1.Schema$Message | undefined,
  name: string,
): string {
  const found = message?.payload?.headers?.find(
    (h) => h.name?.toLowerCase() === name.toLowerCase(),
  );
  return found?.value ?? '';
}

/** Depth-first walk for the first text/plain part; falls back to stripped HTML. */
export function extractBody(message: gmail_v1.Schema$Message | undefined): string {
  const payload = message?.payload;
  if (!payload) return '';

  const decode = (data?: string | null) =>
    data ? Buffer.from(data, 'base64url').toString('utf8') : '';

  const walk = (
    part: gmail_v1.Schema$MessagePart,
    mime: string,
  ): string | null => {
    if (part.mimeType === mime && part.body?.data) return decode(part.body.data);
    for (const child of part.parts ?? []) {
      const found = walk(child, mime);
      if (found) return found;
    }
    return null;
  };

  const plain = walk(payload, 'text/plain');
  if (plain) return plain.trim();

  const html = walk(payload, 'text/html');
  if (html) return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

  return decode(payload.body?.data).trim();
}

/**
 * Trims the quoted history off a reply so the UI shows what the person actually
 * typed. Purely cosmetic — the full body is still what Gmail returned.
 */
export function stripQuotedText(body: string): string {
  const lines = body.split(/\r?\n/);
  const cut = lines.findIndex(
    (line) =>
      /^On .+ wrote:$/.test(line.trim()) ||
      /^-{2,}\s*Original Message\s*-{2,}$/i.test(line.trim()) ||
      /^From:\s/.test(line.trim()),
  );
  const kept = cut === -1 ? lines : lines.slice(0, cut);
  return kept
    .filter((line) => !line.trimStart().startsWith('>'))
    .join('\n')
    .trim();
}

/** `"Ada Lovelace" <ada@example.com>` -> `ada@example.com` */
export function emailAddressOf(value: string): string {
  const match = value.match(/<([^>]+)>/);
  return (match ? match[1] : value).trim().toLowerCase();
}
