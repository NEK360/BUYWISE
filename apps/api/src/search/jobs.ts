import { randomUUID } from 'node:crypto';
import type { SearchMode, SearchRequest, SearchResponse } from './types.js';
import { publicErrorCode, reasonCodeFor } from './public-errors.js';

/**
 * In-memory async search jobs.
 *
 * Why jobs exist: a compare across marketplaces can take up to ~2 minutes
 * upstream, and photo search adds a vision round-trip on top. Mobile polls
 * instead of holding one long HTTP request open (flaky on mobile networks).
 * Jobs deliberately live in process memory for now: they are short-lived
 * (10 min TTL), single-instance, and lost on restart — acceptable because a
 * lost job simply errors and the user retries. Durable persistence in PostgreSQL or another shared store is a
 * separate infrastructure/deployment task; this process-local store does not
 * recover jobs after an API restart.
 *
 * Partial results: upstream compare is atomic per call, so a job exposes
 * stage progress (`identifying` -> `comparing`) while running and the full
 * response (including per-source outcomes and `complete: false` when some
 * sources failed) when finished. We never fabricate per-source partial
 * offers that upstream did not return.
 */
export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
export type JobStage = 'queued' | 'identifying' | 'comparing' | 'done';

export interface SearchJobErrorBody {
  code: string;
  /** Detailed MCP failure cause; `code` stays the stable public marketplace code. */
  reasonCode?: string;
  message: string;
}

export interface SearchJobView {
  id: string;
  mode: SearchMode;
  status: JobStatus;
  stage: JobStage;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
  result: SearchResponse | null;
  error: SearchJobErrorBody | null;
}

interface JobRecord {
  view: SearchJobView;
  request: SearchRequest | null;
  controller: AbortController | null;
  expiresAt: number;
}

export interface JobStoreOptions {
  ttlMs?: number;
  maxJobs?: number;
}

const DEFAULT_TTL_MS = 600_000;
const DEFAULT_MAX_JOBS = 200;

export class JobStore {
  private readonly jobs = new Map<string, JobRecord>();
  private readonly ttlMs: number;
  private readonly maxJobs: number;

  constructor(options: JobStoreOptions = {}) {
    this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
    this.maxJobs = options.maxJobs ?? DEFAULT_MAX_JOBS;
  }

  private prune(now = Date.now()): void {
    const isRunning = (record: JobRecord): boolean =>
      record.view.status === 'queued' || record.view.status === 'running';
    for (const [id, record] of this.jobs) {
      if (record.expiresAt <= now && !isRunning(record)) this.jobs.delete(id);
    }
    // Evict oldest finished jobs first; queued/running work is never dropped
    // mid-flight just to satisfy the cap (the store may briefly overflow
    // instead — creation is rate-limited at the route layer).
    while (this.jobs.size >= this.maxJobs) {
      let evicted = false;
      for (const [id, record] of this.jobs) {
        if (isRunning(record)) continue;
        this.jobs.delete(id);
        evicted = true;
        break;
      }
      if (!evicted) break;
    }
  }

  create(mode: SearchMode, request: SearchRequest | null = null): SearchJobView {
    this.prune();
    const now = new Date().toISOString();
    const view: SearchJobView = {
      id: randomUUID(),
      mode,
      status: 'queued',
      stage: 'queued',
      createdAt: now,
      updatedAt: now,
      finishedAt: null,
      result: null,
      error: null,
    };
    this.jobs.set(view.id, { view, request, controller: null, expiresAt: Date.now() + this.ttlMs });
    return { ...view };
  }

  get(id: string): SearchJobView | null {
    this.prune();
    const record = this.jobs.get(id);
    return record ? { ...record.view } : null;
  }

  /**
   * Mark queued -> running, or resume a completed job that is waiting for a
   * human browser challenge. The same job ID is reused as the opaque MCP
   * handoff scope, so a retry can only resume the tab created by this search.
   */
  begin(id: string, resume = false): AbortSignal | null {
    const record = this.jobs.get(id);
    if (!record) return null;
    if (resume) {
      if (record.view.status !== 'succeeded' || !this.canResume(id)) return null;
    } else if (record.view.status !== 'queued') {
      return null;
    }
    const controller = new AbortController();
    record.controller = controller;
    record.view.status = 'running';
    record.view.stage = record.view.mode === 'photo' ? 'identifying' : 'comparing';
    record.view.error = null;
    record.view.updatedAt = new Date().toISOString();
    return controller.signal;
  }

  /** Original request is retained only for this short-lived in-memory job. */
  getRequest(id: string): SearchRequest | null {
    this.prune();
    return this.jobs.get(id)?.request ?? null;
  }

  /** Job IDs are random opaque capabilities and also form the private MCP scope. */
  getHandoffScopeId(id: string): string | null {
    return this.jobs.has(id) ? id : null;
  }

  /** Earliest live handoff expiry for this job; used to cap browser access tickets. */
  getHandoffExpiry(id: string, now = Date.now()): string | null {
    const record = this.jobs.get(id);
    if (!record || record.view.status !== 'succeeded' || !record.view.result) return null;
    const expiries = record.view.result.sourceOutcomes
      .filter((outcome) => outcome.requiresUserAction === true && Boolean(outcome.handoffId))
      .map((outcome) => Date.parse(outcome.handoffExpiresAt ?? ''))
      .filter((expiresAt) => Number.isFinite(expiresAt) && expiresAt > now)
      .sort((a, b) => a - b);
    return expiries.length ? new Date(expiries[0]!).toISOString() : null;
  }

  /** Resume only while a specific upstream browser handoff is still alive. */
  canResume(id: string, now = Date.now()): boolean {
    const record = this.jobs.get(id);
    if (!record || record.view.status !== 'succeeded' || !record.request || !record.view.result) return false;
    return record.view.result.sourceOutcomes.some((outcome) => {
      if (outcome.requiresUserAction !== true || !outcome.handoffId || !outcome.handoffExpiresAt) return false;
      const expiresAt = Date.parse(outcome.handoffExpiresAt);
      return Number.isFinite(expiresAt) && expiresAt > now;
    });
  }

  setStage(id: string, stage: JobStage): void {
    const record = this.jobs.get(id);
    if (!record || record.view.status !== 'running') return;
    record.view.stage = stage;
    record.view.updatedAt = new Date().toISOString();
  }

  succeed(id: string, result: SearchResponse): void {
    const record = this.jobs.get(id);
    if (!record || record.view.status === 'cancelled') return;
    const now = new Date().toISOString();
    record.view.status = 'succeeded';
    record.view.stage = 'done';
    record.view.result = result;
    record.view.updatedAt = now;
    record.view.finishedAt = now;
    record.controller = null;
  }

  fail(id: string, error: SearchJobErrorBody): void {
    const record = this.jobs.get(id);
    if (!record || record.view.status === 'cancelled') return;
    const now = new Date().toISOString();
    record.view.status = 'failed';
    record.view.stage = 'done';
    record.view.error = error;
    record.view.updatedAt = now;
    record.view.finishedAt = now;
    record.controller = null;
  }

  cancel(id: string): boolean {
    const record = this.jobs.get(id);
    if (!record) return false;
    if (record.view.status === 'succeeded' || record.view.status === 'failed' || record.view.status === 'cancelled') {
      return true;
    }
    record.controller?.abort();
    const now = new Date().toISOString();
    record.view.status = 'cancelled';
    record.view.stage = 'done';
    record.view.updatedAt = now;
    record.view.finishedAt = now;
    record.controller = null;
    return true;
  }
}

export type JobExecutor = (signal: AbortSignal, setStage: (stage: JobStage) => void) => Promise<SearchResponse>;

/** Fire-and-forget execution with store bookkeeping. Never throws. */
export function runSearchJob(store: JobStore, id: string, executor: JobExecutor, resume = false): Promise<void> {
  const signal = store.begin(id, resume);
  if (!signal) return Promise.resolve();
  return executor(signal, (stage) => store.setStage(id, stage)).then(
    (result) => {
      if (!signal.aborted) store.succeed(id, result);
    },
    (error: unknown) => {
      if (signal.aborted) return;
      const candidate = error as { code?: unknown; message?: unknown } | null;
      const rawCode = typeof candidate?.code === 'string' ? candidate.code : 'search_failed';
      const reasonCode = reasonCodeFor(rawCode);
      store.fail(id, {
        code: publicErrorCode(rawCode),
        ...(reasonCode ? { reasonCode } : {}),
        message: typeof candidate?.message === 'string' && candidate.message
          ? candidate.message
          : 'Не удалось выполнить поиск. Попробуйте ещё раз позже.',
      });
    },
  );
}
