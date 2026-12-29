import { previewApiFetch } from './previewApi';
type ApiBase = { origin: string; path: '' | '/api' };

export function normalizeApiBase(value: string): ApiBase {
  const input = value.trim().replace(/\/+$/, '');
  if (!input) return { origin: '', path: '' };

  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    throw new Error('VITE_API_BASE_URL must be an absolute HTTPS API URL.');
  }
  const path = parsed.pathname === '/' ? '' : parsed.pathname;
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || !['', '/api'].includes(path) || parsed.search || parsed.hash) {
    throw new Error('VITE_API_BASE_URL must be an HTTPS origin, optionally ending in /api, without credentials, query, or fragment.');
  }
  return { origin: parsed.origin, path: path as ApiBase['path'] };
}

export function joinApiUrl(path: string, base: ApiBase): string {
  const route = path.startsWith('/') ? path : `/${path}`;
  if (!base.origin) return route;
  // API routes already include /api. Do not duplicate that prefix when configured
  // for same-host reverse-proxy routing (https://shop.example/api).
  if (base.path === '/api' && (route === '/api' || route.startsWith('/api/'))) {
    return `${base.origin}${route}`;
  }
  return `${base.origin}${base.path}${route}`;
}

export const IS_BUYWISE_PREVIEW_MODE = import.meta.env?.VITE_BUYWISE_PREVIEW_MODE === 'true';

const configuredBase = normalizeApiBase(import.meta.env?.VITE_API_BASE_URL ?? '');
/** Empty uses relative URLs; otherwise the configured public HTTPS API origin/prefix. */
export const API_BASE_URL = `${configuredBase.origin}${configuredBase.path}`;

export function apiUrl(path: string): string {
  return joinApiUrl(path, configuredBase);
}

export function apiTimeoutMs(path: string): number {
  if (path.startsWith('/api/basket/')) return 220_000;
  // Async jobs return quickly; the long-running work stays on the server while
  // the browser polls this short status route. Keep polling independent from
  // the legacy synchronous search timeout below.
  if (path === '/api/search/jobs' || path.startsWith('/api/search/jobs/')) return 10_000;
  if (path.startsWith('/api/search')) return 175_000;
  return 10_000;
}

export async function readApiJson<T>(response: Response, fallback: string): Promise<T> {
  try {
    return await response.json() as T;
  } catch {
    throw new Error(response.ok ? 'Сервер BUYWISE вернул некорректный ответ.' : fallback);
  }
}

export async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  if (IS_BUYWISE_PREVIEW_MODE) return previewApiFetch(path, init);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new DOMException('Request timed out', 'TimeoutError')), apiTimeoutMs(path));
  const callerSignal = init?.signal;
  const abortFromCaller = () => controller.abort(callerSignal?.reason);
  if (callerSignal?.aborted) abortFromCaller();
  else callerSignal?.addEventListener('abort', abortFromCaller, { once: true });
  try {
    return await fetch(apiUrl(path), { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
    callerSignal?.removeEventListener('abort', abortFromCaller);
  }
}

/** User-facing text for a failed search; never leaks raw browser/abort messages. */
export function searchFailureMessage(cause: unknown): string {
  if (cause instanceof TypeError) return 'Нет связи с сервером BUYWISE. Проверьте подключение и попробуйте позже.';
  if (cause instanceof Error && cause.name === 'TimeoutError') return 'Сервис поиска не ответил вовремя. Попробуйте ещё раз.';
  return cause instanceof Error ? cause.message : 'Поиск не выполнен.';
}
