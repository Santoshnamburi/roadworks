// Minimal fetch client with JWT access + refresh handling.

const ACCESS_KEY = 'grv_access';
const REFRESH_KEY = 'grv_refresh';

export function getAccessToken(): string | null {
  return localStorage.getItem(ACCESS_KEY);
}
export function getRefreshToken(): string | null {
  return localStorage.getItem(REFRESH_KEY);
}
export function setTokens(access: string, refresh: string) {
  localStorage.setItem(ACCESS_KEY, access);
  localStorage.setItem(REFRESH_KEY, refresh);
}
export function clearTokens() {
  localStorage.removeItem(ACCESS_KEY);
  localStorage.removeItem(REFRESH_KEY);
}

export class ApiError extends Error {
  status: number;
  details?: unknown;
  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

async function refreshAccess(): Promise<string | null> {
  const refresh = getRefreshToken();
  if (!refresh) return null;
  const res = await fetch('/api/auth/refresh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken: refresh }),
  });
  if (!res.ok) return null;
  const data = await res.json();
  setTokens(data.accessToken, data.refreshToken);
  return data.accessToken;
}

export async function api<T = unknown>(path: string, opts: RequestInit = {}): Promise<T> {
  const isFormData = typeof FormData !== 'undefined' && opts.body instanceof FormData;
  const headers: Record<string, string> = {
    ...(opts.headers as Record<string, string>),
  };
  // Let the browser supply the multipart boundary for file uploads.
  if (!isFormData && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  const token = getAccessToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  let res = await fetch(path, { ...opts, headers });

  if (res.status === 401 && !path.endsWith('/auth/login') && !path.endsWith('/auth/refresh')) {
    const newToken = await refreshAccess();
    if (newToken) {
      headers.Authorization = `Bearer ${newToken}`;
      res = await fetch(path, { ...opts, headers });
    }
  }

  const text = await res.text();
  const body = text ? JSON.parse(text) : null;
  if (!res.ok) {
    throw new ApiError(res.status, body?.message ?? 'Request failed', body?.details);
  }
  return body as T;
}

export const CATEGORIES = [
  'Payment delay',
  'RFI or inspection delay',
  'Drawing approval delay',
  'Land or site hindrance',
  'Utility shifting',
  'Extension of time',
  'Other',
] as const;

export const STATUSES = [
  'Submitted',
  'Acknowledged',
  'Under review',
  'Awaiting contractor',
  'Resolved',
  'Closed',
  'Reopened',
  'Breached',
] as const;
