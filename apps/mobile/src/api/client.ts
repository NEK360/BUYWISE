import { Platform } from 'react-native';
import { ApiError } from './errors';
import { mapSearchResponse } from './mappers';
import type { CodeSearchRequest, FeatureAccessSnapshot, JobSearchRequest, LinkSearchRequest, RawSearchJob, TextSearchRequest } from './types';
import type { Offer, SearchResult, SourceOutcome } from '../types/offer';

/**
 * HTTP client for the existing BUYWISE Fastify API (apps/api).
 * The app talks ONLY to this API — never to MCP — and embeds no secrets.
 * Base URL is public build configuration (EXPO_PUBLIC_BUYWISE_API_URL).
 */
export function resolveApiBaseUrl(envUrl?: string, platform: typeof Platform.OS = Platform.OS): string {
  const fromEnv = envUrl ?? process.env.EXPO_PUBLIC_BUYWISE_API_URL;
  if (fromEnv && fromEnv.trim()) return fromEnv.trim().replace(/\/+$/, '');
  // Expo Web has no emulator loopback address. Use a same-origin /api route
  // (or configure EXPO_PUBLIC_BUYWISE_API_URL) rather than sending the user's
  // browser to its own localhost, which is not the sandbox/API host.
  // Native builds must receive an explicit public API URL at build time.
  // Emulator/loopback defaults silently target the wrong host on real devices.
  if (platform === 'web') return '';
  return '';
}

export const API_BASE_URL = resolveApiBaseUrl();

/** Route trusted marketplace image URLs through the BUYWISE API proxy. */
export function imageProxyUrl(imageUrl: string): string {
  return `${API_BASE_URL}/api/image?url=${encodeURIComponent(imageUrl)}`;
}

export interface RequestOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface BasketComparisonResult {
  items?: Array<{
    query?: string;
    best_offer?: { source?: string; title?: string; price_rub?: number | null; in_stock?: boolean | null; url?: string } | null;
    sources_failed?: string[];
    warnings?: string[];
  }>;
  single_store_totals?: Array<{
    source?: string;
    complete_coverage?: boolean;
    total_rub?: number | null;
    matched_items?: string[];
    missing_items?: string[];
  }>;
  best_single_store?: string | null;
  best_single_store_total_rub?: number | null;
  split_basket_total_rub?: number | null;
  split_complete?: boolean;
  split_missing_items?: string[];
  split_savings_rub?: number | null;
  warnings?: string[];
}

export interface BasketSourceOffersResponse {
  source: string;
  checkedAt: string;
  items: Array<{
    query: string;
    offers: Offer[];
    sourceOutcome?: SourceOutcome | null;
    error?: string;
  }>;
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
    if (!this.baseUrl && Platform.OS !== 'web') {
      throw new ApiError('configuration', 'Адрес API не настроен для этой сборки. Укажите EXPO_PUBLIC_BUYWISE_API_URL и пересоберите приложение.', { code: 'api_url_missing' });
    }
    const timeoutMs = opts.timeoutMs ?? 180_000;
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
      throw new ApiError(response.status === 400 ? 'validation' : 'http', message, {
        status: response.status,
        code: typeof rec.code === 'string' ? rec.code : undefined,
        reasonCode: typeof rec.reasonCode === 'string' ? rec.reasonCode : undefined,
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
          ...(request.sources !== undefined ? { sources: request.sources } : {}),
          inStockOnly: true,
        }),
      },
      opts,
    );
    return mapSearchResponse(body);
  }

  private commonOptions(request: { sources?: string[]; inStockOnly?: boolean }): Record<string, unknown> {
    return {
      ...(request.sources !== undefined ? { sources: request.sources } : {}),
      inStockOnly: true,
    };
  }

  /** POST /api/search/link — resolve a marketplace product URL to other stores' offers. */
  async searchByLink(request: LinkSearchRequest, opts: RequestOptions = {}): Promise<SearchResult> {
    const { body } = await this.requestJson(
      '/api/search/link',
      { method: 'POST', body: JSON.stringify({ url: request.url, ...this.commonOptions(request) }) },
      { timeoutMs: 190_000, ...opts },
    );
    return mapSearchResponse(body);
  }

  /** POST /api/search/code — search by marketplace article/code. */
  async searchByCode(request: CodeSearchRequest, opts: RequestOptions = {}): Promise<SearchResult> {
    const { body } = await this.requestJson(
      '/api/search/code',
      {
        method: 'POST',
        body: JSON.stringify({
          code: request.code,
          ...(request.storeHint ? { storeHint: request.storeHint } : {}),
          ...this.commonOptions(request),
        }),
      },
      opts,
    );
    return mapSearchResponse(body);
  }

  /** POST /api/search/jobs — start an async search (used for photo identification). */
  async createSearchJob(request: JobSearchRequest, opts: RequestOptions = {}): Promise<{ jobId: string }> {
    const { body } = await this.requestJson(
      '/api/search/jobs',
      { method: 'POST', body: JSON.stringify({ ...request, inStockOnly: true }) },
      { timeoutMs: 90_000, ...opts },
    );
    const jobId = (body as RawSearchJob | null)?.id ?? (body as { jobId?: unknown } | null)?.jobId;
    if (typeof jobId !== 'string' || !jobId) {
      throw new ApiError('backend', 'Сервер поиска вернул некорректный ответ. Попробуйте ещё раз позже.', { code: 'invalid_job_response' });
    }
    return { jobId };
  }

  /** GET /api/search/jobs/:id — poll job state. */
  async getSearchJob(jobId: string, opts: RequestOptions = {}): Promise<RawSearchJob> {
    const { body } = await this.requestJson(`/api/search/jobs/${encodeURIComponent(jobId)}`, { method: 'GET' }, { timeoutMs: 15_000, ...opts });
    return (body ?? {}) as RawSearchJob;
  }

  /** DELETE /api/search/jobs/:id — best-effort cancellation; never throws to callers that ignore it. */
  async cancelSearchJob(jobId: string, opts: RequestOptions = {}): Promise<void> {
    try {
      await this.requestJson(`/api/search/jobs/${encodeURIComponent(jobId)}`, { method: 'DELETE' }, { timeoutMs: 5_000, ...opts });
    } catch {
      // Cancellation is best-effort: the job expires server-side within minutes.
    }
  }

  /**
   * Poll an async search job until it succeeds/fails or the deadline passes.
   * On abort the job is cancelled server-side (best effort) so no upstream
   * work continues for a search the user already left.
   */
  async pollSearchJob(
    jobId: string,
    opts: RequestOptions & { intervalMs?: number } = {},
  ): Promise<SearchResult> {
    const intervalMs = opts.intervalMs ?? 2_500;
    const deadline = Date.now() + (opts.timeoutMs ?? 240_000);
    for (;;) {
      if (opts.signal?.aborted) {
        void this.cancelSearchJob(jobId);
        throw new ApiError('aborted', 'Поиск отменён.', { code: 'aborted' });
      }
      let job: RawSearchJob;
      try {
        job = await this.getSearchJob(jobId, { signal: opts.signal });
      } catch (error) {
        if (opts.signal?.aborted) {
          void this.cancelSearchJob(jobId);
          throw new ApiError('aborted', 'Поиск отменён.', { code: 'aborted' });
        }
        throw error;
      }
      if (job.status === 'succeeded') return mapSearchResponse(job.result ?? {});
      if (job.status === 'failed' || job.status === 'cancelled') {
        const code = typeof job.error?.code === 'string' ? job.error.code : 'search_failed';
        const message = typeof job.error?.message === 'string' && job.error.message
          ? job.error.message
          : 'Не удалось выполнить поиск. Попробуйте ещё раз позже.';
        throw new ApiError(code === 'aborted' || job.status === 'cancelled' ? 'aborted' : 'backend', message, {
          code,
          reasonCode: typeof job.error?.reasonCode === 'string' ? job.error.reasonCode : undefined,
        });
      }
      if (Date.now() >= deadline) {
        void this.cancelSearchJob(jobId);
        throw new ApiError('timeout', 'Сервер не ответил вовремя. Попробуйте ещё раз.', { code: 'timeout' });
      }
      await new Promise<void>((resolveSleep) => {
        const timer = setTimeout(resolveSleep, intervalMs);
        opts.signal?.addEventListener('abort', () => { clearTimeout(timer); resolveSleep(); }, { once: true });
      });
    }
  }

  /** POST /api/basket/compare — compare 2–15 distinct cart positions using the real backend. */
  async compareBasket(items: string[], sources?: string[], opts: RequestOptions = {}): Promise<BasketComparisonResult> {
    const normalizedItems = items.map((item) => item.trim());
    const keys = normalizedItems.map((item) => item.toLocaleLowerCase('ru-RU'));
    if (normalizedItems.length < 2 || normalizedItems.length > 15
      || normalizedItems.some((item) => item.length < 2 || item.length > 200)
      || new Set(keys).size !== keys.length) {
      throw new ApiError('validation', 'Для сравнения добавьте от 2 до 15 разных товаров. Повторяющиеся названия и количество больше одной единицы пока не поддерживаются.', { code: 'invalid_basket_items' });
    }
    const { body } = await this.requestJson('/api/basket/compare', {
      method: 'POST',
      body: JSON.stringify({ items: normalizedItems, ...(sources?.length ? { sources } : {}) }),
    }, { timeoutMs: 155_000, ...opts });
    const result = (body as { result?: unknown } | null)?.result;
    if (!result || typeof result !== 'object' || Array.isArray(result)) {
      throw new ApiError('backend', 'Сервис вернул некорректный ответ сравнения корзины.', { code: 'invalid_basket_response' });
    }
    return result as BasketComparisonResult;
  }

  /** GET /api/features — access is supplied by the server and defaults to denied for paid features. */
  /** POST /api/basket/source-offers — fetch offers for one selected marketplace and selected cart titles. */
  async basketSourceOffers(source: string, items: string[], opts: RequestOptions = {}): Promise<BasketSourceOffersResponse> {
    const normalizedSource = source.trim();
    const normalizedItems = items.map((item) => item.trim());
    if (!normalizedSource || normalizedSource.length > 80 || normalizedItems.length < 1 || normalizedItems.length > 15
      || normalizedItems.some((item) => item.length < 2 || item.length > 200)) {
      throw new ApiError('validation', 'Выберите площадку и от 1 до 15 корректных названий товаров.', { code: 'invalid_source_offers_request' });
    }
    const { body } = await this.requestJson('/api/basket/source-offers', {
      method: 'POST',
      body: JSON.stringify({ source: normalizedSource, items: normalizedItems }),
    }, { timeoutMs: 155_000, ...opts });
    const data = body as { source?: unknown; checkedAt?: unknown; items?: unknown } | null;
    if (!data || data.source !== normalizedSource || !Array.isArray(data.items)) {
      throw new ApiError('backend', 'Сервис вернул некорректный ответ по предложениям площадки.', { code: 'invalid_source_offers_response' });
    }
    return {
      source: normalizedSource,
      checkedAt: typeof data.checkedAt === 'string' ? data.checkedAt : new Date().toISOString(),
      items: data.items.map((raw) => {
        const row = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
        const query = typeof row.query === 'string' ? row.query : '';
        const offers = mapSearchResponse({ query, offers: Array.isArray(row.offers) ? row.offers : [] }).offers
          .filter((offer) => offer.source === normalizedSource);
        const sourceOutcome = row.sourceOutcome && typeof row.sourceOutcome === 'object'
          ? row.sourceOutcome as SourceOutcome
          : null;
        return {
          query,
          offers,
          sourceOutcome,
          ...(typeof row.error === 'string' ? { error: row.error } : {}),
        };
      }),
    };
  }

  async marketplaces(opts: RequestOptions = {}): Promise<{ searchable: string[] }> {
    const { body } = await this.requestJson('/api/marketplaces', { method: 'GET' }, { timeoutMs: 15_000, ...opts });
    const searchable = (body as { searchable?: unknown } | null)?.searchable;
    if (!Array.isArray(searchable) || searchable.some((source) => typeof source !== 'string')) {
      throw new ApiError('backend', 'Сервер вернул некорректный список источников.', { code: 'invalid_marketplace_inventory' });
    }
    return { searchable };
  }

  async featureAccess(opts: RequestOptions = {}): Promise<FeatureAccessSnapshot | null> {
    try {
      const { body } = await this.requestJson('/api/features', { method: 'GET' }, { timeoutMs: 4_000, ...opts });
      const features = (body as FeatureAccessSnapshot | null)?.features;
      if (!features || typeof features.photo_search?.available !== 'boolean' || typeof features.link_search?.available !== 'boolean') return null;
      return body as FeatureAccessSnapshot;
    } catch {
      return null;
    }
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
