import { Platform } from 'react-native';
import { ApiError } from './errors';
import { mapSearchResponse } from './mappers';
import type { TextSearchRequest } from './types';
import type { SearchResult } from '../types/offer';

/**
 * HTTP client for the existing BUYWISE Fastify API (apps/api).
 * The app talks ONLY to this API — never to MCP — and embeds no secrets.
 * Base URL is public build configuration (EXPO_PUBLIC_BUYWISE_API_URL).
 */
export function resolveApiBaseUrl(envUrl?: string): string {
  const fromEnv = envUrl ?? process.env.EXPO_PUBLIC_BUYWISE_API_URL;
  if (fromEnv && fromEnv.trim()) return fromEnv.trim().replace(/\/+$/, '');
  if (Platform.OS === 'android') return 'http://10.0.2.2:3001';
  return 'http://localhost:3001';
}

export const API_BASE_URL = resolveApiBaseUrl();

export interface RequestOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

type FetchFn = typeof fetch;

export class BuywiseApiClient {
  constructor(
    private readonly baseUrl: string = API_BASE_URL,
    private readonly fetchFn: FetchFn = fetch,
  ) {}

  private async requestJson(
    path: string,
    init: RequestInit,
    opts: RequestOptions = {},
  ): Promise<{ status: number; body: unknown; headers: Headers }> {
    const timeoutMs = opts.timeoutMs ?? 130_000;
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const onExternalAbort = () => controller.abort();
    if (opts.signal) {
      if (opts.signal.aborted) controller.abort();
      else opts.signal.addEventListener('abort', onExternalAbort, { once: true });
    }
    let response: Response;
    try {
      response = await this.fetchFn(`${this.baseUrl}${path}`, {
        ...init,
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', ...(init.headers ?? {}) },
      });
    } catch (error) {
      if (timedOut) {
        throw new ApiError('timeout', 'Сервер не ответил вовремя. Попробуйте ещё раз.', { code: 'timeout' });
      }
      if (controller.signal.aborted) {
        throw new ApiError('aborted', 'Поиск отменён.', { code: 'aborted' });
      }
      throw new ApiError(
        'network',
        'Нет соединения с сервером BUYWISE. Проверьте сеть и доступность API.',
        { code: 'network_error' },
      );
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onExternalAbort);
    }

    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    if (!response.ok) {
      const rec = (body ?? {}) as Record<string, unknown>;
      const message =
        typeof rec.error === 'string' && rec.error.trim()
          ? rec.error
          : response.status === 429
            ? 'Слишком много запросов. Подождите немного и повторите.'
            : 'Сервер поиска временно недоступен. Попробуйте ещё раз позже.';
      const retryRaw = rec.retryAfterS ?? rec.retry_after_s;
      const headerRetry = response.headers?.get?.('Retry-After');
      const retryAfterS =
        typeof retryRaw === 'number'
          ? retryRaw
          : headerRetry && Number.isFinite(Number(headerRetry))
            ? Number(headerRetry)
            : null;
      throw new ApiError(response.status === 400 ? 'validation' : 'backend', message, {
        status: response.status,
        code: typeof rec.code === 'string' ? rec.code : undefined,
        retryAfterS,
      });
    }
    return { status: response.status, body, headers: response.headers };
  }

  /** POST /api/search — existing text-search contract (unchanged). */
  async searchText(request: TextSearchRequest, opts: RequestOptions = {}): Promise<SearchResult> {
    const { body } = await this.requestJson(
      '/api/search',
      {
        method: 'POST',
        body: JSON.stringify({
          query: request.query,
          ...(request.sources?.length ? { sources: request.sources } : {}),
          ...(request.inStockOnly !== undefined ? { inStockOnly: request.inStockOnly } : {}),
        }),
      },
      opts,
    );
    return mapSearchResponse(body);
  }

  /** GET /healthz — reachability probe for diagnostics. */
  async health(opts: RequestOptions = {}): Promise<boolean> {
    try {
      const { body } = await this.requestJson('/healthz', { method: 'GET' }, { timeoutMs: 5_000, ...opts });
      return (body as { status?: unknown } | null)?.status === 'ok';
    } catch {
      return false;
    }
  }

  /** GET /api/status — backend diagnostics snapshot (raw, for error details). */
  async status(opts: RequestOptions = {}): Promise<Record<string, unknown>> {
    const { body } = await this.requestJson('/api/status', { method: 'GET' }, { timeoutMs: 8_000, ...opts });
    return (body ?? {}) as Record<string, unknown>;
  }
}

export const apiClient = new BuywiseApiClient();
