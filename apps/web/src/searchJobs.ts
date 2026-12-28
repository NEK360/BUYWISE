export type SearchJobMode = 'text' | 'photo' | 'link' | 'sku';

export interface SearchJobDto<T = unknown> {
  id: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  result: T | null;
  error: { code: string; message: string } | null;
}

export interface ActiveSearchJob {
  id: string;
  mode: SearchJobMode;
  query: string;
  createdAt: string;
}

export class SearchJobPollingError extends Error {
  constructor(
    message: string,
    readonly jobId: string,
    readonly code: string,
    readonly retryable: boolean,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'SearchJobPollingError';
  }
}

export interface SearchJobStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const ACTIVE_JOB_KEY = 'buywise-active-search-job-v1';
const DEFAULT_POLL_INTERVAL_MS = 1_000;
const DEFAULT_MAX_WAIT_MS = 8 * 60 * 1_000 + 30_000;
const MAX_RETRY_DELAY_MS = 15_000;

function browserStorage(): SearchJobStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export function saveActiveSearchJob(job: ActiveSearchJob, storage: SearchJobStorage | null = browserStorage()): void {
  if (!storage) return;
  try { storage.setItem(ACTIVE_JOB_KEY, JSON.stringify(job)); } catch { /* Storage is optional; the server job remains valid. */ }
}

export function readActiveSearchJob(storage: SearchJobStorage | null = browserStorage()): ActiveSearchJob | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(ACTIVE_JOB_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<ActiveSearchJob> | null;
    if (!value || typeof value.id !== 'string' || !value.id
      || !['text', 'photo', 'link', 'sku'].includes(String(value.mode))
      || typeof value.query !== 'string' || typeof value.createdAt !== 'string') return null;
    return value as ActiveSearchJob;
  } catch {
    return null;
  }
}

export function clearActiveSearchJob(storage: SearchJobStorage | null = browserStorage()): void {
  if (!storage) return;
  try { storage.removeItem(ACTIVE_JOB_KEY); } catch { /* Storage is optional. */ }
}

export function isRetryablePollFailure(error: unknown): boolean {
  if (error instanceof TypeError) return true;
  if (!(error instanceof Error)) return false;
  return error.name === 'TimeoutError' || error.name === 'AbortError'
    || /failed to fetch|network|socket|connection reset|temporarily unavailable/i.test(error.message);
}

function retryAfterMs(response: Response, fallback: number): number {
  const value = response.headers.get('retry-after');
  if (!value) return fallback;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(MAX_RETRY_DELAY_MS, seconds * 1_000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.min(MAX_RETRY_DELAY_MS, Math.max(0, date - Date.now())) : fallback;
}

function pollDelay(failures: number): number {
  return Math.min(MAX_RETRY_DELAY_MS, 1_000 * (2 ** Math.min(failures, 4)));
}

export interface SearchJobPollingOptions {
  fetcher: (path: string, init?: RequestInit) => Promise<Response>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  intervalMs?: number;
  maxWaitMs?: number;
  signal?: AbortSignal;
  onTransientFailure?: (details: { jobId: string; failureCount: number; delayMs: number; status?: number }) => void;
}

/**
 * Polls an existing server-side job. A temporary fetch failure or retryable
 * HTTP response never discards the job ID; callers can resume after reload.
 */
export async function pollSearchJob<T = unknown>(
  jobId: string,
  options: SearchJobPollingOptions,
): Promise<SearchJobDto<T>> {
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? Date.now;
  const startedAt = now();
  const maxWaitMs = options.maxWaitMs ?? DEFAULT_MAX_WAIT_MS;
  const intervalMs = options.intervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  let failureCount = 0;

  while (now() - startedAt < maxWaitMs) {
    if (options.signal?.aborted) {
      throw new SearchJobPollingError('Опрос задачи был отменён.', jobId, 'search_poll_cancelled', false);
    }
    try {
      const response = await options.fetcher(`/api/search/jobs/${encodeURIComponent(jobId)}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: options.signal,
      });
      let body: (SearchJobDto<T> & { error?: string; message?: string; code?: string }) | null = null;
      try { body = await response.json() as typeof body; } catch { /* handled below by status */ }

      const retryableStatus = response.status === 408 || response.status === 425
        || response.status === 429 || response.status >= 500;
      if (!response.ok && !retryableStatus) {
        const code = body?.code ?? (response.status === 404 ? 'job_not_found' : 'job_poll_rejected');
        throw new SearchJobPollingError(
          body?.error ?? body?.message ?? 'Задача поиска больше недоступна.',
          jobId, code, false,
        );
      }
      if (!response.ok) {
        failureCount += 1;
        const delayMs = retryAfterMs(response, pollDelay(failureCount));
        options.onTransientFailure?.({ jobId, failureCount, delayMs, status: response.status });
        await sleep(delayMs);
        continue;
      }
      if (!body || typeof body.id !== 'string' || typeof body.status !== 'string') {
        throw new SearchJobPollingError('Сервер вернул некорректное состояние задачи поиска.', jobId, 'invalid_job_status', false);
      }
      if (body.status === 'succeeded') {
        if (!body.result) throw new SearchJobPollingError('Сервис завершил поиск без результата.', jobId, 'empty_job_result', false);
        return body;
      }
      if (body.status === 'failed') {
        throw new SearchJobPollingError(body.error?.message ?? 'Не удалось выполнить поиск.', jobId, body.error?.code ?? 'search_failed', false);
      }
      if (body.status === 'cancelled') {
        throw new SearchJobPollingError('Поиск был отменён.', jobId, 'search_cancelled', false);
      }
      failureCount = 0;
      await sleep(intervalMs);
    } catch (error) {
      if (error instanceof SearchJobPollingError) throw error;
      if (options.signal?.aborted) {
        throw new SearchJobPollingError('Опрос задачи был отменён.', jobId, 'search_poll_cancelled', false, { cause: error });
      }
      if (!isRetryablePollFailure(error)) {
        throw new SearchJobPollingError('Не удалось проверить состояние поиска.', jobId, 'search_poll_failed', false, {
          cause: error instanceof Error ? error : undefined,
        });
      }
      failureCount += 1;
      const delayMs = pollDelay(failureCount);
      options.onTransientFailure?.({ jobId, failureCount, delayMs });
      await sleep(delayMs);
    }
  }

  throw new SearchJobPollingError(
    'Поиск всё ещё выполняется на сервере. Задача сохранена; повторно проверьте её по тому же идентификатору.',
    jobId, 'search_poll_interrupted', true,
  );
}
