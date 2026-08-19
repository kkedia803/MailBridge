import type {
  Campaign,
  CheckResult,
  CurrentUser,
  GmailLink,
  SentEmail,
  SkippedRow,
  UploadResult,
} from './types';

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: 'same-origin',
    ...init,
    headers:
      init?.body instanceof FormData
        ? init.headers
        : { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) throw new ApiError(data.error ?? `Request failed (${res.status})`, res.status);
  return data as T;
}

export const api = {
  // --- account ---
  me: () => request<{ user: CurrentUser }>('/api/users/me'),
  signup: (body: { name: string; email: string; password: string }) =>
    request<{ user: CurrentUser }>('/api/users/signup', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  login: (body: { email: string; password: string }) =>
    request<{ user: CurrentUser }>('/api/users/login', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  logout: () => request<{ ok: true }>('/api/users/logout', { method: 'POST' }),
  disconnectGmail: () => request<GmailLink>('/api/auth/disconnect', { method: 'POST' }),

  // --- mail ---
  listEmails: () => request<{ emails: SentEmail[] }>('/api/emails'),
  sendEmail: (body: { to: string; subject: string; body: string }) =>
    request<{ email: SentEmail }>('/api/emails', { method: 'POST', body: JSON.stringify(body) }),
  checkReplies: () => request<CheckResult>('/api/emails/check', { method: 'POST' }),

  // --- bulk ---
  uploadSheet: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<UploadResult>('/api/campaigns/uploads', { method: 'POST', body: form });
  },
  createCampaign: (body: unknown) =>
    request<{ campaign: Campaign; skipped: SkippedRow[] }>('/api/campaigns', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  listCampaigns: () => request<{ campaigns: Campaign[] }>('/api/campaigns'),
  getCampaign: (id: string) =>
    request<{ campaign: Campaign; emails: SentEmail[] }>(`/api/campaigns/${id}`),
};

/** Full-page navigation — Google's consent screen can't be loaded via fetch. */
export function startGoogleConnect(): void {
  window.location.href = '/api/auth/google';
}
