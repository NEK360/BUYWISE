import { collectOffers, filterOffers, findField, normalizeOffer, promoteComparableOffer, type JsonObject, type NormalizedOffer } from '../offers.js';
import { parseIntent } from '../intent.js';
import { classifyOffers } from './match.js';
import { capUpstreamQuery, normalizeProductCode } from './normalize.js';
import { resolveMarketplaceUrl, unsupportedUrlError } from './link.js';
import { validateVisionImage, VisionUnavailableError, type VisionProvider } from './vision.js';
import {
  SearchPipelineError,
  notConfiguredError,
  unavailableError,
  type CodeSearchRequest,
  type LinkSearchRequest,
  type PhotoSearchRequest,
  type SearchRequest,
  type SearchResponse,
  type SourceCardInfo,
  type SourceOutcomeInfo,
  type TextSearchRequest,
} from './types.js';
import type { JobStage } from './jobs.js';
import { McpBusyError } from '../mcp.js';

/** Minimal surface of the MCP marketplace client the pipeline depends on. */
export interface MarketplaceCaller {
  readonly configured: boolean;
  callTool(name: string, args: Record<string, unknown>, timeoutMs?: number, signal?: AbortSignal): Promise<unknown>;
}

const TEXT_TIMEOUT_MS = 100_000;
const LINK_TIMEOUT_MS = 120_000;

const asObject = (value: unknown): JsonObject | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : null;

const asStringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

function outcomeNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function outcomeString(value: unknown, maxLength = 300): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed ? trimmed.slice(0, maxLength) : null;
  }
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    return outcomeString(obj.message ?? obj.error, maxLength) ?? outcomeString(obj.code, maxLength);
  }
  return null;
}

/**
 * Canonical per-source outcomes (Stage 5.1). The upstream status vocabulary
 * is preserved verbatim (trimmed/lowercased) so no failure mode hides behind
 * a generic label: 'ok', 'blocked', 'timeout', 'parser_drift', 'unavailable',
 * ... A missing/empty status becomes 'error'. Entries without a source are
 * dropped. Error text is bounded and comes only from upstream's own fields —
 * nothing is fabricated here.
 */
export function normalizeSourceOutcomes(raw: unknown): SourceOutcomeInfo[] {
  if (!Array.isArray(raw)) return [];
  const result: SourceOutcomeInfo[] = [];
  for (const item of raw) {
    const obj = asObject(item);
    if (!obj) continue;
    const source = outcomeString(findField(obj, 'source'), 80);
    if (!source) continue;
    const status = outcomeString(findField(obj, 'status'), 40)?.toLowerCase();
    const errorObject = asObject(findField(obj, 'error'));
    result.push({
      source,
      status: status && status.length > 0 ? status : 'error',
      offersReturned: outcomeNumber(findField(obj, 'offers_returned', 'offersReturned', 'offers_count', 'count')),
      elapsedMs: outcomeNumber(findField(obj, 'elapsed_ms', 'elapsedMs', 'elapsed')),
      errorCode: outcomeString(findField(obj, 'error_code', 'errorCode', 'code') ?? errorObject?.code, 120),
      errorMessage: outcomeString(findField(obj, 'message', 'error_message', 'errorMessage', 'error', 'detail')),
      retryAfterS: outcomeNumber(findField(obj, 'retry_after_s', 'retryAfterS', 'retry_after')),
      observedAt: outcomeString(findField(obj, 'observed_at', 'observedAt', 'checked_at', 'checkedAt'), 80),
    });
  }
  return result;
}

/**
 * `complete` is true only when upstream reports finished coverage AND every
 * reported source outcome is 'ok'. An upstream `complete: true` shipped
 * alongside a blocked/failed source is downgraded to false so partial
 * results stay honest. With no outcomes reported, upstream's flag stands.
 */
export function resolveComplete(upstreamComplete: unknown, outcomes: SourceOutcomeInfo[]): boolean {
  if (upstreamComplete !== true) return false;
  return outcomes.every((outcome) => outcome.status === 'ok');
}

const offerKey = (offer: { source?: unknown; url?: unknown; priceRub?: unknown; price_rub?: unknown }): string => {
  const price = typeof offer.priceRub === 'number' ? offer.priceRub
    : typeof offer.price_rub === 'number' ? offer.price_rub : '';
  const url = typeof offer.url === 'string' ? offer.url : '';
  const source = typeof offer.source === 'string' ? offer.source : '';
  return `${source}|${url}|${price}`;
};

/**
 * Executes every search mode against the upstream compare tools and returns
 * the unified response envelope. Text mode reproduces the exact pre-Stage-3
 * `/api/search` behavior (intent parsing, budget/brand post-filter,
 * cheapest-comparable promotion) with only additive fields.
 */
export class SearchPipeline {
  constructor(
    private readonly caller: MarketplaceCaller,
    private readonly vision: VisionProvider | null,
  ) {}

  get visionConfigured(): boolean {
    return this.vision !== null;
  }

  get marketplaceConfigured(): boolean {
    return this.caller.configured;
  }

  /** Fail-fast capability check used before accepting async jobs. */
  assertRunnable(mode: SearchRequest['mode']): void {
    if (mode === 'photo' && !this.vision) {
      throw new SearchPipelineError(503, 'vision_not_configured', 'Поиск по фото не настроен на сервере: не задан провайдер распознавания изображений.');
    }
    if (!this.caller.configured) throw notConfiguredError();
  }

  private async callCompare(tool: string, args: Record<string, unknown>, timeoutMs: number, signal?: AbortSignal): Promise<unknown> {
    if (!this.caller.configured) throw notConfiguredError();
    try {
      return await this.caller.callTool(tool, args, timeoutMs, signal);
    } catch (error) {
      if (error instanceof SearchPipelineError) throw error;
      if (signal?.aborted) throw error;
      if (error instanceof McpBusyError) {
        throw new SearchPipelineError(503, 'search_busy', 'Сервис сравнения сейчас перегружен. Попробуйте ещё раз через минуту.');
      }
      throw unavailableError();
    }
  }

  async executeText(request: TextSearchRequest, signal?: AbortSignal): Promise<SearchResponse> {
    const intent = parseIntent(request.query);
    const payload = await this.callCompare('compare_prices', {
      query: capUpstreamQuery(intent.searchQuery),
      per_source_limit: 5,
      ...(request.sources?.length ? { sources: request.sources } : {}),
      in_stock_only: request.inStockOnly === true,
      sort_by: 'price',
    }, TEXT_TIMEOUT_MS, signal);
    const filtered = filterOffers(collectOffers(payload), intent.maxPriceRub, intent.preferredBrands);
    const rawCheapestComparable = normalizeOffer(findField(payload, 'cheapest_comparable'));
    const candidate = rawCheapestComparable
      ? filterOffers([rawCheapestComparable], intent.maxPriceRub, intent.preferredBrands)[0] ?? null
      : null;
    const cheapestComparableRaw = candidate ? { ...candidate, comparable: true } : null;
    const ranked = promoteComparableOffer(filtered, candidate);
    const classified = classifyOffers(ranked, {});
    const cheapestComparable = cheapestComparableRaw
      ? classifyOffers([cheapestComparableRaw], {})[0] ?? null
      : null;
    const sourceOutcomes = normalizeSourceOutcomes(findField(payload, 'source_outcomes'));
    const response = asObject(payload) ?? {};
    return {
      mode: 'text',
      query: intent.query,
      intent: { maxPriceRub: intent.maxPriceRub, preferredBrands: intent.preferredBrands },
      offers: classified,
      cheapestComparable,
      sourceOutcomes,
      complete: resolveComplete(findField(payload, 'complete'), sourceOutcomes),
      totalOffers: classified.length,
      warnings: asStringList(response.warnings),
      checkedAt: new Date().toISOString(),
    };
  }

  async executeLink(request: LinkSearchRequest, signal?: AbortSignal): Promise<SearchResponse> {
    const resolved = resolveMarketplaceUrl(request.url);
    if (!resolved) throw unsupportedUrlError();
    const payload = await this.callCompare('compare_from_url', {
      url: resolved.url,
      per_source_limit: 10,
      ...(request.sources?.length ? { sources: request.sources } : {}),
      in_stock_only: request.inStockOnly === true,
    }, LINK_TIMEOUT_MS, signal);
    const root = asObject(payload) ?? {};
    const comparison = asObject(root.comparison) ?? {};
    const rawOffers = Array.isArray(comparison.offers) ? comparison.offers : [];

    const comparableKeys = new Set<string>();
    const cheaperRaw = Array.isArray(root.cheaper_comparable_offers) ? root.cheaper_comparable_offers : [];
    for (const item of cheaperRaw) {
      const obj = asObject(item);
      if (obj) comparableKeys.add(offerKey(obj));
    }
    const bestRaw = asObject(root.best_alternative);
    if (bestRaw) comparableKeys.add(offerKey(bestRaw));

    const collected = collectOffers({ offers: rawOffers }).map((offer) => (
      comparableKeys.has(offerKey({ source: offer.source, url: offer.url ?? '', priceRub: offer.priceRub ?? '' }))
        ? { ...offer, comparable: true }
        : offer
    ));
    const classified = classifyOffers(collected, {});

    const bestNormalized = bestRaw ? normalizeOffer(bestRaw) : null;
    const cheapestComparable = bestNormalized
      ? classifyOffers([{ ...bestNormalized, comparable: true }], {})[0] ?? null
      : null;

    const sourceCard: SourceCardInfo = {
      source: typeof root.resolved_source === 'string' ? root.resolved_source : resolved.source,
      title: typeof root.source_title === 'string' ? root.source_title : '',
      priceRub: typeof root.source_price_rub === 'number' ? root.source_price_rub : null,
      url: resolved.url,
      inStock: typeof root.source_in_stock === 'boolean' ? root.source_in_stock : null,
    };

    const sourceOutcomes = normalizeSourceOutcomes(findField(comparison, 'source_outcomes'));
    const warnings = [...new Set([...asStringList(comparison.warnings), ...asStringList(root.warnings)])];
    return {
      mode: 'link',
      query: sourceCard.title || resolved.url,
      offers: classified,
      cheapestComparable,
      sourceOutcomes,
      complete: resolveComplete(findField(comparison, 'complete'), sourceOutcomes),
      totalOffers: classified.length,
      warnings,
      checkedAt: new Date().toISOString(),
      sourceCard,
      savingsRub: typeof root.savings_rub === 'number' ? root.savings_rub : null,
      savingsPct: typeof root.savings_pct === 'number' ? root.savings_pct : null,
    };
  }

  async executeCode(request: CodeSearchRequest, signal?: AbortSignal): Promise<SearchResponse> {
    const code = normalizeProductCode(request.code);
    if (!code) {
      throw new SearchPipelineError(400, 'invalid_code', 'Некорректный артикул.');
    }
    const effectiveSources = request.storeHint ? [request.storeHint] : request.sources;
    const payload = await this.callCompare('compare_prices', {
      query: code,
      per_source_limit: 5,
      ...(effectiveSources?.length ? { sources: effectiveSources } : {}),
      in_stock_only: request.inStockOnly === true,
      sort_by: 'price',
    }, TEXT_TIMEOUT_MS, signal);
    const collected = collectOffers(payload);
    const rawCandidate = normalizeOffer(findField(payload, 'cheapest_comparable'));
    const promoted = promoteComparableOffer(collected, rawCandidate);
    const classified = classifyOffers(promoted, { code });
    const cheapestComparable = rawCandidate
      ? classifyOffers([{ ...rawCandidate, comparable: true }], { code })[0] ?? null
      : null;
    const sourceOutcomes = normalizeSourceOutcomes(findField(payload, 'source_outcomes'));
    const response = asObject(payload) ?? {};
    return {
      mode: 'sku',
      query: code,
      offers: classified,
      cheapestComparable,
      sourceOutcomes,
      complete: resolveComplete(findField(payload, 'complete'), sourceOutcomes),
      totalOffers: classified.length,
      warnings: asStringList(response.warnings),
      checkedAt: new Date().toISOString(),
    };
  }

  async executePhoto(
    request: PhotoSearchRequest,
    signal?: AbortSignal,
    onStage?: (stage: JobStage) => void,
  ): Promise<SearchResponse> {
    if (!this.vision) {
      throw new SearchPipelineError(503, 'vision_not_configured', 'Поиск по фото не настроен на сервере: не задан провайдер распознавания изображений.');
    }
    const image = validateVisionImage(request.imageBase64, request.imageMimeType);
    onStage?.('identifying');
    let recognized;
    try {
      recognized = await this.vision.describe(image, signal);
    } catch (error) {
      if (signal?.aborted) throw error;
      if (error instanceof VisionUnavailableError) {
        throw new SearchPipelineError(502, 'vision_unavailable', 'Не удалось распознать товар на фото. Попробуйте более чёткий снимок крупным планом.');
      }
      throw error;
    }
    onStage?.('comparing');
    const queryParts = [...new Set([recognized.brand, recognized.model, recognized.title].filter((v): v is string => Boolean(v)))];
    const payload = await this.callCompare('compare_prices', {
      query: capUpstreamQuery(queryParts.join(' ')),
      per_source_limit: 5,
      ...(request.sources?.length ? { sources: request.sources } : {}),
      in_stock_only: request.inStockOnly === true,
      sort_by: 'price',
    }, TEXT_TIMEOUT_MS, signal);
    const collected = collectOffers(payload);
    const rawCandidate = normalizeOffer(findField(payload, 'cheapest_comparable'));
    const promoted = promoteComparableOffer(collected, rawCandidate);
    const classified = classifyOffers(promoted, {});
    const cheapestComparable = rawCandidate
      ? classifyOffers([{ ...rawCandidate, comparable: true }], {})[0] ?? null
      : null;
    const sourceOutcomes = normalizeSourceOutcomes(findField(payload, 'source_outcomes'));
    const response = asObject(payload) ?? {};
    return {
      mode: 'photo',
      query: recognized.title,
      offers: classified,
      cheapestComparable,
      sourceOutcomes,
      complete: resolveComplete(findField(payload, 'complete'), sourceOutcomes),
      totalOffers: classified.length,
      warnings: asStringList(response.warnings),
      checkedAt: new Date().toISOString(),
      recognizedProduct: recognized,
    };
  }

  async execute(request: SearchRequest, signal?: AbortSignal, onStage?: (stage: JobStage) => void): Promise<SearchResponse> {
    switch (request.mode) {
      case 'text': return this.executeText(request, signal);
      case 'link': return this.executeLink(request, signal);
      case 'sku': return this.executeCode(request, signal);
      case 'photo': return this.executePhoto(request, signal, onStage);
    }
  }
}

export type { NormalizedOffer };
