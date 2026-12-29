import type { JsonObject } from '../offers.js';
import { publicErrorCode, reasonCodeFor } from './public-errors.js';
import type { MarketplaceCaller } from './pipeline.js';
import { normalizeCompareSources, type CompareSourcesInventory } from './sourceTools.js';
import { UPSTREAM_SOURCE_ALIASES } from './source-aliases.js';
import { SearchPipelineError } from './types.js';

export const SOURCE_GROUP_SIZE = 9;
export const SOURCE_GROUP_CONCURRENCY = 2;
const INVENTORY_TIMEOUT_MS = 10_000;

export interface SourceGroupAttempt {
  size: number;
  depth: number;
  split: boolean;
  omitted: number;
  received: number;
  failed?: boolean;
}

export interface GroupedCompareCoverage {
  upstreamTotalOffers: number;
  receivedOffers: number;
  upstreamOmittedOffers: number;
  truncationRetries: number;
  sourceGroups: SourceGroupAttempt[];
  safeSources: string[];
  inventoryAvailable: boolean;
  truncated: boolean;
  sourceErrors: boolean;
  mergeDuplicateCount: number;
  /** In-memory only; callers sanitize before diagnostics and never serialize these rows. */
  mergeDuplicateRows: unknown[];
}

export interface GroupedCompareResult {
  payload: JsonObject;
  coverage: GroupedCompareCoverage;
}

export type SearchGroupEventName = 'search.group.started' | 'search.group.completed' | 'search.group.failed' | 'mcp.call.timeout';

export interface SearchGroupTraceContext {
  requestId: string;
  jobId: string;
  traceId?: string;
  onEvent: (event: SearchGroupEventName, fields: Record<string, unknown>) => void;
  /** Test seam; production uses the bounded recovery schedule below. */
  transportRetryDelaysMs?: number[];
}

interface LeafResult {
  payload: JsonObject;
  sources: string[];
  depth: number;
  omitted: number;
  failed: boolean;
  errorCode?: string;
}

const asObject = (value: unknown): JsonObject | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : null;
const asStringArray = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
const asCount = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
const safeAdd = (left: number, right: number): number => Math.min(Number.MAX_SAFE_INTEGER, left + right);
const offerRows = (payload: JsonObject): unknown[] => Array.isArray(payload.offers) ? payload.offers : [];

const DEFAULT_TRANSPORT_RECOVERY_DELAYS_MS = [5_000, 15_000, 30_000, 45_000];

function emitSearchGroupEvent(
  trace: SearchGroupTraceContext | undefined,
  event: SearchGroupEventName,
  fields: Record<string, unknown>,
): void {
  if (!trace) return;
  try {
    trace.onEvent(event, {
      requestId: trace.requestId,
      jobId: trace.jobId,
      traceId: trace.traceId ?? trace.jobId,
      ...fields,
    });
  } catch {
    // Diagnostic logging must never affect retrieval or release of concurrency slots.
  }
}

function delayWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(signal.reason instanceof Error ? signal.reason : new Error('Aborted'));
  if (ms <= 0) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      reject(signal?.reason instanceof Error ? signal.reason : new Error('Aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function withTransportRecovery<T>(
  action: () => Promise<T>,
  signal?: AbortSignal,
  trace?: SearchGroupTraceContext,
  recoveryScope?: { groupId: string; sources: string[] },
): Promise<{ value: T; retries: number }> {
  const delays = trace?.transportRetryDelaysMs ?? DEFAULT_TRANSPORT_RECOVERY_DELAYS_MS;
  let retries = 0;
  while (true) {
    if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new Error('Aborted');
    try {
      return { value: await action(), retries };
    } catch (error) {
      if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : error;
      const code = error instanceof SearchPipelineError ? error.code : '';
      const delay = code === 'mcp_transport_down' ? delays[retries] : undefined;
      if (delay === undefined) throw error;
      retries += 1;
      await delayWithAbort(delay, signal);
      // A retry is only for a lost MCP transport; valid provider outcomes (403,
      // CAPTCHA, WAF, DNS and parser errors) are returned as data and never retried.
      void recoveryScope;
    }
  }
}

function groupFailureStatus(code: string): string {
  if (code === 'mcp_call_timeout') return 'timeout';
  if (code === 'mcp_transport_down') return 'transport_down';
  if (code === 'mcp_dns_error') return 'dns_error';
  return 'error';
}

function groupFailureMessage(code: string): string {
  if (code === 'mcp_call_timeout') return 'MCP call exceeded its internal timeout';
  if (code === 'mcp_transport_down') return 'MCP transport disconnected while the group was running';
  if (code === 'mcp_dns_error') return 'MCP endpoint hostname could not be resolved';
  return 'comparison group request failed';
}
const sourceOf = (value: unknown): string => {
  const item = asObject(value);
  const source = item?.source ?? item?.marketplace ?? item?.store;
  return typeof source === 'string' ? source.trim().toLocaleLowerCase('en-US') : '';
};
const text = (value: unknown): string | null => typeof value === 'string' ? value : null;

function omittedCount(payload: JsonObject): number {
  let omitted = 0;
  const warnings = Array.isArray(payload.warnings) ? payload.warnings : [];
  for (const warning of warnings) {
    if (typeof warning !== 'string') continue;
    const match = warning.match(/info:offers_omitted:\s*(\d+)\s+of\s+(\d+)\s+offers/i);
    if (match) {
      const parsed = Number(match[1]);
      omitted = Math.max(omitted, Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : Number.MAX_SAFE_INTEGER);
    }
  }
  const total = asCount(payload.total_offers ?? payload.totalOffers);
  if (total !== null) omitted = Math.max(omitted, total - offerRows(payload).length);
  return Math.max(0, omitted);
}

function reliableOfferKey(value: unknown): string | null {
  const item = asObject(value);
  if (!item) return null;
  const source = sourceOf(item);
  if (!source) return null;
  const productId = text(item.product_id ?? item.productId ?? item.native_product_id ?? item.nativeProductId ?? item.id);
  const variantId = text(item.variant_id ?? item.variantId);
  if (productId?.trim()) return `${source}|id:${productId.trim()}|variant:${variantId?.trim() ?? ''}`;
  const rawUrl = text(item.url ?? item.product_url ?? item.productUrl ?? item.link);
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
  } catch { return null; }
  return `${source}|url:${rawUrl}`;
}

/** Cross-group dedupe only: stable source/product/variant identity or exact HTTPS URL. */
export function mergeGroupedOffers(groups: unknown[][], duplicates: unknown[] = []): unknown[] {
  const seenAcrossGroups = new Set<string>();
  const merged: unknown[] = [];
  for (const offers of groups) {
    const currentGroupKeys = new Set<string>();
    for (const offer of offers) {
      const key = reliableOfferKey(offer);
      if (key && seenAcrossGroups.has(key)) { if (duplicates.length < 250) duplicates.push(offer); continue; }
      if (key) currentGroupKeys.add(key);
      merged.push(offer);
    }
    for (const key of currentGroupKeys) seenAcrossGroups.add(key);
  }
  return merged;
}

function outcomeStatus(value: unknown): string {
  const item = asObject(value);
  return typeof item?.status === 'string' ? item.status.trim().toLowerCase() : 'error';
}

function sourceResponded(status: string): boolean {
  return status === 'ok' || status === 'success' || status === 'no_offers';
}

function mergeOutcomeRows(rows: unknown[][]): unknown[] {
  const bySource = new Map<string, unknown>();
  for (const row of rows) {
    for (const value of row) {
      const source = sourceOf(value);
      if (!source) continue;
      const previous = bySource.get(source);
      // A failure from any duplicate report must not be hidden by an
      // `ok` or `no_offers` sibling; a completed no-offer is still a response.
      if (!previous || (sourceResponded(outcomeStatus(previous)) && !sourceResponded(outcomeStatus(value)))) {
        bySource.set(source, value);
      }
    }
  }
  return [...bySource.values()];
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const object = asObject(value);
  if (object) return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(object[key])}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}

function comparableSourceWinner(payload: JsonObject): unknown | null {
  const candidate = payload.cheapest_comparable ?? payload.cheapestComparable;
  if (!candidate || typeof candidate !== 'object') return null;
  const candidateKey = reliableOfferKey(candidate);
  const linked = offerRows(payload).find((offer) => candidateKey
    ? reliableOfferKey(offer) === candidateKey
    : canonicalJson(offer) === canonicalJson(candidate));
  if (!linked) return null;
  const row = asObject(linked);
  const price = row?.price_rub ?? row?.priceRub;
  return typeof price === 'number' && Number.isFinite(price) && price > 0 ? linked : null;
}

const UPSTREAM_ALIAS_MAP = new Map(Object.entries(UPSTREAM_SOURCE_ALIASES).map(([alias, canonical]) => [
  alias.trim().toLocaleLowerCase('en-US').replace(/-/g, '_'), canonical,
]));

/** Mirror mcp_core.source_selection.canonical at the pinned upstream revision. */
function canonicalSourceToken(raw: string): string {
  const cleaned = raw.trim().toLocaleLowerCase('en-US').replace(/-/g, '_');
  return UPSTREAM_ALIAS_MAP.get(cleaned) ?? cleaned;
}

/** Mirror upstream normalize_preset, including case, repeated @, and hyphen handling. */
function normalizedPresetKey(raw: string): string {
  return raw.trim().replace(/^@+/, '').trim().toLocaleLowerCase('en-US').replace(/-/g, '_');
}

function invalidSources(message = 'Выберите допустимый источник или набор источников поиска.'): SearchPipelineError {
  return new SearchPipelineError(400, 'invalid_sources', message);
}

/** Canonicalize known upstream spellings without claiming an unavailable inventory was verified. */
function canonicalizeForLegacyFallback(requested: string[] | undefined): string[] {
  if (requested === undefined) return [];
  if (!Array.isArray(requested) || requested.length === 0) throw invalidSources();
  const normalized: string[] = [];
  const seen = new Set<string>();
  for (const raw of requested) {
    if (typeof raw !== 'string' || !raw.trim()) throw invalidSources();
    const token = raw.trim();
    const source = token.startsWith('@')
      ? `@${normalizedPresetKey(token)}`
      : canonicalSourceToken(token);
    const key = source.toLocaleLowerCase('en-US');
    if (!seen.has(key)) { seen.add(key); normalized.push(source); }
  }
  return normalized;
}

/** Validate explicit selections against this call's inventory snapshot before any marketplace query. */
function expandRequestedSources(requested: string[] | undefined, inventory: CompareSourcesInventory): string[] {
  const searchable = new Map(inventory.searchable.map((source) => [source.toLocaleLowerCase('en-US'), source]));
  const known = new Map(searchable);
  for (const source of inventory.notInstalled) {
    const key = source.toLocaleLowerCase('en-US');
    if (!known.has(key)) known.set(key, source);
  }
  const presetMap = new Map(Object.entries(inventory.presets).map(([preset, sources]) => [normalizedPresetKey(preset), sources]));
  if (requested === undefined && inventory.searchable.length === 0) return [];
  const tokens = requested === undefined ? inventory.searchable : requested;
  if (!Array.isArray(tokens) || tokens.length === 0) throw invalidSources();
  const expanded: string[] = [];
  for (const rawToken of tokens) {
    if (typeof rawToken !== 'string' || !rawToken.trim()) throw invalidSources();
    const token = rawToken.trim();
    if (token.startsWith('@')) {
      const key = normalizedPresetKey(token);
      if (!presetMap.has(key)) throw invalidSources(`Неизвестный набор источников ${token}.`);
      const members = presetMap.get(key) ?? [];
      const matched = members.map((source) => searchable.get(source.toLocaleLowerCase('en-US')))
        .filter((source): source is string => Boolean(source));
      if (!matched.length) throw invalidSources('Выбранный набор не содержит доступных источников поиска.');
      expanded.push(...matched);
      continue;
    }
    const direct = known.get(token.toLocaleLowerCase('en-US'));
    const canonical = direct ? direct : known.get(canonicalSourceToken(token));
    const resolved = canonical;
    if (!resolved) throw invalidSources(`Неизвестный или недоступный для текстового поиска источник ${token}.`);
    expanded.push(resolved);
  }
  const seen = new Set<string>();
  return expanded.filter((source) => {
    const key = source.toLocaleLowerCase('en-US');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

interface LimiterWaiter {
  resolve: (release: () => void) => void;
  reject: (error: Error) => void;
  signal?: AbortSignal;
  onAbort?: () => void;
}

class AsyncLimit {
  private active = 0;
  private readonly waiters: LimiterWaiter[] = [];
  constructor(private readonly limit: number, private readonly maxWaiting = 16) {}

  async run<T>(action: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const permit = this.acquire(signal);
    const release = permit instanceof Promise ? await permit : permit;
    try { return await action(); }
    finally { release(); }
  }

  private acquire(signal?: AbortSignal): (() => void) | Promise<() => void> {
    if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new Error('Aborted');
    if (this.active < this.limit) {
      this.active += 1;
      return this.makeRelease();
    }
    if (this.waiters.length >= this.maxWaiting) {
      throw new SearchPipelineError(503, 'search_busy', 'Сервис сравнения сейчас перегружен. Повторите позже.');
    }
    return new Promise<() => void>((resolve, reject) => {
      const entry: LimiterWaiter = { resolve, reject, signal };
      if (signal) {
        entry.onAbort = () => {
          const index = this.waiters.indexOf(entry);
          if (index >= 0) this.waiters.splice(index, 1);
          signal.removeEventListener('abort', entry.onAbort!);
          reject(signal.reason instanceof Error ? signal.reason : new Error('Aborted'));
        };
        signal.addEventListener('abort', entry.onAbort, { once: true });
      }
      this.waiters.push(entry);
    });
  }

  private makeRelease(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.waiters.shift();
      if (next) {
        if (next.signal && next.onAbort) next.signal.removeEventListener('abort', next.onAbort);
        next.resolve(this.makeRelease());
      } else {
        this.active -= 1;
      }
    };
  }
}

const SOURCE_GROUP_LIMITER = new AsyncLimit(SOURCE_GROUP_CONCURRENCY, 256);

function makeGroups(sources: string[]): string[][] {
  if (!sources.length) return [[]];
  const groups: string[][] = [];
  for (let index = 0; index < sources.length; index += SOURCE_GROUP_SIZE) groups.push(sources.slice(index, index + SOURCE_GROUP_SIZE));
  return groups;
}

/**
 * Executes compare_prices using only the pinned upstream contract. Inventory is
 * expanded through compare_sources; each request is capped at nine sources and
 * at most two requests from this search execute concurrently. A response that
 * declares omitted offers is discarded and retried as smaller source groups.
 */
export async function compareInSourceGroups(
  caller: MarketplaceCaller,
  args: Record<string, unknown>,
  requestedSources?: string[],
  signal?: AbortSignal,
  trace?: SearchGroupTraceContext,
): Promise<GroupedCompareResult> {
  let inventoryAvailable = false;
  let safeSources: string[] = [];
  let allSources: string[];
  let inventory: ReturnType<typeof normalizeCompareSources>;
  try {
    const inventoryCall = await withTransportRecovery(
      () => SOURCE_GROUP_LIMITER.run(() => caller.callTool('compare_sources', {}, INVENTORY_TIMEOUT_MS, signal), signal),
      signal,
      trace,
      { groupId: 'inventory', sources: [] },
    );
    inventory = normalizeCompareSources(inventoryCall.value);
  } catch (error) {
    if (signal?.aborted || (error instanceof SearchPipelineError
      && ['mcp_transport_down', 'mcp_call_timeout', 'search_busy', 'mcp_not_configured'].includes(error.code))
      || (error && typeof error === 'object' && 'status' in error && (error as { status: unknown }).status === 503)) throw error;
    // compare_sources is a documented helper but optional in older deployments.
    // Preserve the established compare_prices call when the helper is absent.
    const fallbackSources = canonicalizeForLegacyFallback(requestedSources);
    const fallback = asObject(await SOURCE_GROUP_LIMITER.run(() => caller.callTool('compare_prices', {
      ...args,
      ...(fallbackSources.length ? { sources: fallbackSources } : {}),
    }, 100_000, signal), signal));
    if (!fallback || !Array.isArray(fallback.offers) || !Array.isArray(fallback.source_outcomes)
      || typeof fallback.complete !== 'boolean' || !Array.isArray(fallback.warnings)) {
      throw new SearchPipelineError(502, 'invalid_mcp_response', 'Сервис сравнения вернул ответ неподдерживаемого формата. Результаты не показаны как пустая выдача.');
    }
    const omitted = omittedCount(fallback);
    const fallbackRows = fallback.source_outcomes as unknown[];
    const reportedSources = new Set(fallbackRows.map(sourceOf).filter(Boolean));
    const opaquePresetRequested = fallbackSources.some((source) => source.startsWith('@'));
    const missingFallbackSources = fallbackSources.filter((source) => !source.startsWith('@')
      && !reportedSources.has(source.toLocaleLowerCase('en-US')));
    const unscopedLegacyFallback = fallbackSources.length === 0;
    const fallbackCoverageMismatch = opaquePresetRequested || missingFallbackSources.length > 0 || unscopedLegacyFallback;
    const fallbackOutcomes = [...fallbackRows, ...missingFallbackSources.map((source) => ({
      source, status: 'error', detail: 'source outcome missing', offers_returned: 0,
    }))];
    const fallbackWarnings = [...(fallback.warnings as unknown[]).filter((warning): warning is string => typeof warning === 'string')];
    fallbackWarnings.push('legacy_inventory_unavailable: source inventory, identifier validation, grouped splitting, and omission retries could not be verified');
    if (fallbackCoverageMismatch) fallbackWarnings.push('source_coverage_mismatch: legacy inventory unavailable; selected source outcomes could not be verified');
    const fallbackSourceErrors = fallbackCoverageMismatch || fallback.complete !== true
      || fallbackRows.some((outcome) => !sourceResponded(outcomeStatus(outcome)));
    return {
      payload: {
        ...fallback,
        source_outcomes: fallbackOutcomes,
        warnings: fallbackWarnings,
        complete: fallback.complete === true && !fallbackSourceErrors && omitted === 0,
      },
      coverage: {
        upstreamTotalOffers: asCount(fallback.total_offers ?? fallback.totalOffers) ?? offerRows(fallback).length,
        receivedOffers: offerRows(fallback).length,
        upstreamOmittedOffers: omitted,
        truncationRetries: 0,
        sourceGroups: [{ size: fallbackSources.length, depth: 0, split: false, omitted, received: offerRows(fallback).length }],
        safeSources,
        inventoryAvailable: false,
        truncated: omitted > 0,
        sourceErrors: fallbackSourceErrors,
        mergeDuplicateCount: 0,
        mergeDuplicateRows: [],
      },
    };
  }
  inventoryAvailable = true;
  safeSources = inventory.searchable.map((source) => source.toLocaleLowerCase('en-US'));
  allSources = expandRequestedSources(requestedSources, inventory);
  if (allSources.length === 0) {
    return {
      payload: {
        offers: [], source_outcomes: [], sources_queried: [], sources_ok: [], complete: false,
        total_offers: 0, warnings: ['source_coverage_mismatch: inventory contains no searchable sources'],
      },
      coverage: {
        upstreamTotalOffers: 0, receivedOffers: 0, upstreamOmittedOffers: 0, truncationRetries: 0,
        sourceGroups: [], safeSources, inventoryAvailable: true, truncated: false, sourceErrors: true, mergeDuplicateCount: 0, mergeDuplicateRows: [],
      },
    };
  }

  const attempts: SourceGroupAttempt[] = [];
  let truncationRetries = 0;
  let nextGroupId = 0;
  const fetchGroup = async (sources: string[], depth: number): Promise<LeafResult[]> => {
    const groupId = `group-${++nextGroupId}`;
    const groupStartedAt = Date.now();
    emitSearchGroupEvent(trace, 'search.group.started', {
      groupId, depth, sourceCount: sources.length, sources,
    });
    let response: unknown;
    let transportRetries = 0;
    try {
      const call = await withTransportRecovery(
        () => SOURCE_GROUP_LIMITER.run(() => caller.callTool('compare_prices', {
          ...args,
          ...(sources.length ? { sources } : {}),
        }, 100_000, signal), signal),
        signal,
        trace,
        { groupId, sources },
      );
      response = call.value;
      transportRetries = call.retries;
    } catch (error) {
      if (signal?.aborted) {
        emitSearchGroupEvent(trace, 'search.group.failed', {
          groupId, depth, sourceCount: sources.length, sources, durationMs: Date.now() - groupStartedAt,
          successfulResponses: 0, failedResponses: sources.length, offersReturned: 0,
          errorCode: 'search_cancelled', transportRetries,
        });
        throw error;
      }
      if (sources.length === 0) {
        const fatalCode = error instanceof SearchPipelineError ? error.code : 'group_call_failed';
        emitSearchGroupEvent(trace, 'search.group.failed', {
          groupId, depth, sourceCount: sources.length, sources, durationMs: Date.now() - groupStartedAt,
          successfulResponses: 0, failedResponses: 0, offersReturned: 0,
          errorCode: fatalCode, transportRetries,
        });
        throw error;
      }
      const errorCode = error instanceof SearchPipelineError ? error.code : 'marketplace_unavailable';
      const status = groupFailureStatus(errorCode);
      const message = groupFailureMessage(errorCode);
      const failedPayload: JsonObject = {
        offers: [],
        source_outcomes: sources.map((source) => ({
          source, status, error_code: publicErrorCode(errorCode),
          ...(reasonCodeFor(errorCode) ? { reason_code: reasonCodeFor(errorCode) } : {}),
          detail: message, message, offers_returned: 0,
        })),
        sources_queried: sources,
        sources_ok: [],
        complete: false,
        total_offers: 0,
        warnings: [`source_group_${status}: one marketplace group did not return a usable answer`],
      };
      attempts.push({ size: sources.length, depth, split: false, omitted: 0, received: 0, failed: true });
      emitSearchGroupEvent(trace, 'search.group.failed', {
        groupId, depth, sourceCount: sources.length, sources, durationMs: Date.now() - groupStartedAt,
        successfulResponses: 0, failedResponses: sources.length, offersReturned: 0,
        errorCode, transportRetries,
      });
      return [{ payload: failedPayload, sources, depth, omitted: 0, failed: true, errorCode }];
    }
    const payload = asObject(response) ?? {};
    if (!Array.isArray(payload.offers) || !Array.isArray(payload.source_outcomes)
      || typeof payload.complete !== 'boolean' || !Array.isArray(payload.warnings)) {
      const errorCode = 'invalid_mcp_response';
      const message = 'Сервис сравнения вернул ответ неподдерживаемого формата.';
      const failedPayload: JsonObject = {
        offers: [],
        source_outcomes: sources.map((source) => ({
          source, status: 'error', error_code: errorCode, detail: message, message, offers_returned: 0,
        })),
        sources_queried: sources,
        sources_ok: [],
        complete: false,
        total_offers: 0,
        warnings: ['source_group_invalid_response: one marketplace group returned an invalid response'],
      };
      attempts.push({ size: sources.length, depth, split: false, omitted: 0, received: 0, failed: true });
      emitSearchGroupEvent(trace, 'search.group.failed', {
        groupId, depth, sourceCount: sources.length, sources, durationMs: Date.now() - groupStartedAt,
        successfulResponses: 0, failedResponses: sources.length, offersReturned: 0,
        errorCode, transportRetries,
      });
      return [{ payload: failedPayload, sources, depth, omitted: 0, failed: true, errorCode }];
    }
    const omitted = omittedCount(payload);
    const rows = offerRows(payload);
    const shouldSplit = omitted > 0 && sources.length > 1;
    attempts.push({ size: sources.length, depth, split: shouldSplit, omitted, received: rows.length });
    if (!shouldSplit) {
      const outcomeRows = Array.isArray(payload.source_outcomes) ? payload.source_outcomes : [];
      const failedResponses = outcomeRows.filter((row) => !sourceResponded(outcomeStatus(row))).length;
      emitSearchGroupEvent(trace, 'search.group.completed', {
        groupId, depth, sourceCount: sources.length, sources, durationMs: Date.now() - groupStartedAt,
        successfulResponses: sources.length - failedResponses, failedResponses,
        offersReturned: rows.length, truncated: omitted > 0, transportRetries,
      });
      return [{ payload, sources, depth, omitted, failed: false }];
    }
    truncationRetries += 1;
    const midpoint = Math.ceil(sources.length / 2);
    const left = sources.slice(0, midpoint);
    const right = sources.slice(midpoint);
    const children = await Promise.all([fetchGroup(left, depth + 1), fetchGroup(right, depth + 1)]);
    const childLeaves = [...children[0], ...children[1]];
    const childOutcomes = childLeaves.flatMap((leaf) => Array.isArray(leaf.payload.source_outcomes) ? leaf.payload.source_outcomes : []);
    const failedResponses = childOutcomes.filter((row) => !sourceResponded(outcomeStatus(row))).length;
    emitSearchGroupEvent(trace, 'search.group.completed', {
      groupId, depth, sourceCount: sources.length, sources, durationMs: Date.now() - groupStartedAt,
      successfulResponses: Math.max(0, sources.length - failedResponses), failedResponses,
      offersReturned: childLeaves.reduce((count, leaf) => count + offerRows(leaf.payload).length, 0),
      split: true, childGroups: childLeaves.length, transportRetries,
    });
    return childLeaves;
  };

  const initialGroups = makeGroups(allSources);
  const leafGroups = (await Promise.all(initialGroups.map((group) => fetchGroup(group, 0)))).flat();
  if (leafGroups.length > 0 && leafGroups.every((leaf) => leaf.failed)) {
    const codes = leafGroups.map((leaf) => leaf.errorCode);
    const distinctCodes = new Set(codes.filter((value): value is string => Boolean(value)));
    const code = distinctCodes.size === 1 ? [...distinctCodes][0]! : 'marketplace_unavailable';
    const status = code === 'mcp_call_timeout' ? 504
      : code === 'mcp_transport_down' || code === 'search_busy' || code === 'mcp_not_configured' ? 503 : 502;
    const message = code === 'mcp_call_timeout'
      ? 'Сервис сравнения не завершил внутренний вызов вовремя. Повторите поиск позже.'
      : code === 'mcp_transport_down'
        ? 'Соединение с сервисом сравнения потеряно. Поиск не был завершён.'
        : code === 'mcp_dns_error'
          ? 'Не удалось разрешить DNS-имя сервиса сравнения.'
          : code === 'search_busy'
            ? 'Сервис сравнения перегружен. Повторите поиск позже.'
            : code === 'mcp_not_configured'
              ? 'Сервис сравнения не настроен.'
              : code === 'invalid_mcp_response'
                ? 'Сервис сравнения вернул некорректный ответ.'
                : 'Не удалось получить ответ от сервиса сравнения. Попробуйте ещё раз позже.';
    throw new SearchPipelineError(status, code, message);
  }
  const leafPayloads = leafGroups.map((leaf) => leaf.payload);
  const outcomeRows = leafPayloads.map((payload) => Array.isArray(payload.source_outcomes) ? payload.source_outcomes : []);
  let sourceCoverageMismatch = inventoryAvailable && allSources.length === 0;
  for (const leaf of leafGroups) {
    const expected = new Set(leaf.sources.map((source) => source.toLocaleLowerCase('en-US')));
    if (offerRows(leaf.payload).some((offer) => {
      const source = sourceOf(offer);
      return !source || !expected.has(source);
    })) sourceCoverageMismatch = true;
  }
  const mergeDuplicateRows: unknown[] = [];
  const mergedOffers = mergeGroupedOffers(leafPayloads.map(offerRows), mergeDuplicateRows);
  let counterMismatch = false;
  const missingOutcomeRows: unknown[] = [];
  for (const [index, leaf] of leafGroups.entries()) {
    const expected = new Set(leaf.sources.map((source) => source.toLocaleLowerCase('en-US')));
    const rows = outcomeRows[index] ?? [];
    const reported = new Set(rows.map(sourceOf).filter(Boolean));
    for (const source of leaf.sources) {
      if (!reported.has(source.toLocaleLowerCase('en-US'))) {
        sourceCoverageMismatch = true;
        missingOutcomeRows.push({ source, status: 'error', detail: 'source outcome missing', offers_returned: 0 });
      }
    }
    if (rows.some((row) => {
      const name = sourceOf(row);
      return name !== '' && !expected.has(name);
    })) sourceCoverageMismatch = true;
    const countsBySource = new Map<string, number>();
    for (const offer of offerRows(leaf.payload)) {
      const source = sourceOf(offer);
      if (source) countsBySource.set(source, (countsBySource.get(source) ?? 0) + 1);
    }
    const rawTotal = leaf.payload.total_offers ?? leaf.payload.totalOffers;
    const reportedTotal = asCount(rawTotal);
    if (rawTotal !== undefined && rawTotal !== null && reportedTotal === null) counterMismatch = true;
    if (reportedTotal !== null && reportedTotal < offerRows(leaf.payload).length) counterMismatch = true;
    for (const row of rows) {
      const outcome = asObject(row);
      const source = sourceOf(row);
      const reportedCount = asCount(outcome?.offers_returned);
      if (outcome && 'offers_returned' in outcome && reportedCount === null) counterMismatch = true;
      if (source && reportedCount !== null) {
        const visibleCount = countsBySource.get(source) ?? 0;
        if (leaf.omitted > 0) {
          // Upstream reports source contributions before _fit_answer removes cards from the ranked array.
          // Under confirmed truncation, fewer visible cards are explainable; a counter below visible cards is not.
          if (reportedCount < visibleCount) counterMismatch = true;
        } else if (reportedCount !== visibleCount) {
          counterMismatch = true;
        }
      }
    }
  }
  const warnings = [...new Set(leafPayloads.flatMap((payload) => Array.isArray(payload.warnings) ? payload.warnings.filter((warning): warning is string => typeof warning === 'string') : []))];
  if (sourceCoverageMismatch) warnings.push('source_coverage_mismatch: upstream source outcomes or cards did not match requested sources');
  if (counterMismatch) warnings.push('source_counter_mismatch: upstream offer counters did not match received cards');
  const outcomes = mergeOutcomeRows([...outcomeRows, missingOutcomeRows]);
  const sourceOutcomes = outcomes as Array<Record<string, unknown>>;
  const anyFailed = sourceOutcomes.some((outcome) => !sourceResponded(outcomeStatus(outcome)));
  const sourceErrors = sourceCoverageMismatch || counterMismatch || anyFailed || leafPayloads.some((payload, index) => payload.complete !== true && leafGroups[index]?.omitted === 0);
  const terminalTruncated = leafGroups.some((leaf) => leaf.omitted > 0);
  const total = leafPayloads.reduce((sum, payload) => safeAdd(sum, asCount(payload.total_offers ?? payload.totalOffers) ?? offerRows(payload).length), 0);
  const expectedSources = [...new Set(leafGroups.flatMap((leaf) => leaf.sources))];
  const queried = expectedSources.length ? expectedSources : [...new Set(leafPayloads.flatMap((payload) => asStringArray(payload.sources_queried ?? payload.sourcesQueried)))];
  const ok = [...new Set(sourceOutcomes.filter((outcome) => outcomeStatus(outcome) === 'ok').map((outcome) => String(outcome.source)))];
  const comparableCandidates = leafPayloads.map(comparableSourceWinner).filter((value) => value !== null);
  const linkedCandidates = comparableCandidates.map((candidate) => {
    const key = reliableOfferKey(candidate);
    return mergedOffers.find((offer) => key
      ? reliableOfferKey(offer) === key
      : canonicalJson(offer) === canonicalJson(candidate)) ?? null;
  }).filter((value) => value !== null);
  const linkedComparable = linkedCandidates.reduce<unknown | null>((winner, offer) => {
    const row = asObject(offer);
    const candidatePrice = row?.price_rub ?? row?.priceRub;
    if (typeof candidatePrice !== 'number' || !Number.isFinite(candidatePrice) || candidatePrice <= 0) return winner;
    if (!winner) return offer;
    const best = asObject(winner);
    const bestPrice = best?.price_rub ?? best?.priceRub;
    return typeof bestPrice !== 'number' || candidatePrice < bestPrice ? offer : winner;
  }, null);

  return {
    payload: {
      ...leafPayloads[0],
      offers: mergedOffers,
      source_outcomes: outcomes,
      sources_queried: queried.length ? queried : allSources,
      sources_ok: ok,
      complete: leafPayloads.every((payload) => payload.complete === true) && !sourceErrors && !terminalTruncated,
      total_offers: total,
      warnings,
      cheapest_comparable: linkedComparable,
    },
    coverage: {
      upstreamTotalOffers: total,
      receivedOffers: leafGroups.reduce((sum, leaf) => sum + offerRows(leaf.payload).length, 0),
      upstreamOmittedOffers: leafGroups.reduce((sum, leaf) => safeAdd(sum, leaf.omitted), 0),
      truncationRetries,
      sourceGroups: attempts,
      safeSources,
      inventoryAvailable,
      truncated: terminalTruncated,
      sourceErrors,
      mergeDuplicateCount: Math.max(0, leafGroups.reduce((sum, leaf) => sum + offerRows(leaf.payload).length, 0) - mergedOffers.length),
      mergeDuplicateRows,
    },
  };
}
