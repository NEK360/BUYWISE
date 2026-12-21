const configuredBase = (import.meta.env?.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '');

if (configuredBase) {
  let parsed: URL;
  try {
    parsed = new URL(configuredBase);
  } catch {
    throw new Error('VITE_API_BASE_URL must be an absolute HTTP(S) origin.');
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) {
    throw new Error('VITE_API_BASE_URL must be an HTTP(S) origin without credentials, path, query, or fragment.');
  }
}

/** Build-time public API origin. Empty means same-origin (the Vite proxy handles local development). */
export const API_BASE_URL = configuredBase;

export function apiUrl(path: string): string {
  return `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;
}

export function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  return fetch(apiUrl(path), init);
}
