import { collectImageUrls, collectOffers, collectOffersWithDiagnostics, filterOffers, findField, normalizeOffer, offerIntentRejectionReasons, promoteComparableOffer, type JsonObject, type NormalizedOffer } from '../offers.js';
import { parseIntent } from '../intent.js';
import { understandQuery } from './query-understanding.js';
import { classifyOffers, rankOffersByProtectedTerms } from './match.js';
import { diagnoseProductCategory, matchesProductCategory } from './relevance.js';
import { MAX_SEARCH_DIAGNOSTIC_RECORDS, type OfferDiagnosticRecord, type TextSearchDiagnosticsSink } from './diagnostics.js';
import { compareInSourceGroups, type GroupedCompareCoverage } from './source-groups.js';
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

function coverageStatus(coverage: GroupedCompareCoverage, complete: boolean, outcomes: SourceOutcomeInfo[]): NonNullable<SearchResponse['coverageStatus']> {
  const hasErrors = coverage.sourceErrors || outcomes.some((outcome) => outcome.status !== 'ok') || (!complete && !coverage.truncated);
  const truncated = coverage.truncated || coverage.upstreamOmittedOffers > 0;
  if (hasErrors && truncated) return 'truncated_and_errors';
  if (truncated) return 'truncated';
  if (hasErrors) return 'errors';
  return 'complete';
}

const asObject = (value: unknown): JsonObject | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : null;

const asStringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

function outcomeNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function outcomeBoolean(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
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
      detail: outcomeString(findField(obj, 'detail'), 300),
      warnings: asStringList(findField(obj, 'warnings')).map((warning) => warning.slice(0, 300)),
      region: outcomeString(findField(obj, 'region'), 100),
      retryable: outcomeBoolean(findField(obj, 'retryable')),
      retryableNow: outcomeBoolean(findField(obj, 'retryable_now', 'retryableNow')),
      retryWhen: outcomeString(findField(obj, 'retry_when', 'retryWhen'), 80),
      userAction: outcomeString(findField(obj, 'user_action', 'userAction'), 160),
      requiresUserAction: outcomeBoolean(findField(obj, 'requires_user_action', 'requiresUserAction')),
      challengeType: outcomeString(findField(obj, 'challenge_type', 'challengeType'), 80),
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

function requireCompareResponse(value: unknown): JsonObject {
  const payload = asObject(value);
  if (!payload || !Array.isArray(payload.offers) || !Array.isArray(payload.source_outcomes)
    || typeof payload.complete !== 'boolean' || !Array.isArray(payload.warnings)) {
    throw new SearchPipelineError(502, 'invalid_mcp_response', 'Сервис сравнения вернул ответ неподдерживаемого формата. Результаты не показаны как пустая выдача.');
  }
  return payload;
}

const sourceObservedAt = (outcomes: SourceOutcomeInfo[]): Map<string, string> => new Map(
  outcomes.filter((outcome) => outcome.observedAt).map((outcome) => [outcome.source, outcome.observedAt!]),
);

const attachSourceObservedAt = (offer: NormalizedOffer | null, observed: Map<string, string>): NormalizedOffer | null => {
  if (!offer || offer.observedAt) return offer;
  const observedAt = observed.get(offer.source);
  return observedAt ? { ...offer, observedAt } : offer;
};

/** Unknown and explicitly unavailable stock are not eligible for any search result. */
const confirmedInStock = (offers: NormalizedOffer[]): NormalizedOffer[] => offers.filter((offer) => offer.inStock === true);

const sourceNames = (payload: unknown, key: string, camelKey: string): string[] => asStringList(findField(payload, key, camelKey));
const positiveSourceAmount = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;

const upstreamCount = (payload: unknown, fallback: number): number => {
  const value = findField(payload, 'total_offers', 'totalOffers');
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : fallback;
};

const compareSummary = (payload: unknown, fallbackCount: number) => {
  const spread = outcomeNumber(findField(payload, 'price_spread_rub', 'priceSpreadRub'));
  return {
    sourcesQueried: sourceNames(payload, 'sources_queried', 'sourcesQueried'),
    sourcesOk: sourceNames(payload, 'sources_ok', 'sourcesOk'),
    totalOffers: upstreamCount(payload, fallbackCount),
    priceSpreadRub: spread !== null && spread >= 0 ? spread : null,
    serverVersion: outcomeString(findField(payload, 'server_version', 'serverVersion'), 80),
  };
};

function sameComparableListing(left: NormalizedOffer, right: NormalizedOffer): boolean {
  if (left.source.toLocaleLowerCase('ru-RU') !== right.source.toLocaleLowerCase('ru-RU') || left.priceRub !== right.priceRub) return false;
  if ((left.productId && right.productId && left.productId !== right.productId)
      || (left.article && right.article && left.article !== right.article)) return false;
  const sameProductId = Boolean(left.productId && right.productId && left.productId === right.productId);
  const sameArticle = Boolean(left.article && right.article && left.article === right.article);
  if (sameProductId || sameArticle) return (left.variantId ?? '') === (right.variantId ?? '');
  if (left.url || right.url) return Boolean(left.url && right.url && left.url.toLocaleLowerCase('ru-RU') === right.url.toLocaleLowerCase('ru-RU'));
  if (left.productId || right.productId || left.article || right.article) return false;
  const normalizeText = (value: string | null) => (value ?? '').toLocaleLowerCase('ru-RU').replace(/ё/g, 'е').replace(/\\s+/gu, ' ').trim();
  return normalizeText(left.title) === normalizeText(right.title)
    && normalizeText(left.seller) === normalizeText(right.seller)
    && (left.variantId ?? '') === (right.variantId ?? '');
}

function cheapestPricedOffer(offers: NormalizedOffer[]): NormalizedOffer | null {
  return offers.filter((offer) => offer.priceRub !== null).reduce<NormalizedOffer | null>((best, offer) =>
    !best || offer.priceRub! < best.priceRub! ? offer : best, null);
}

function priceSpreadFor(offers: NormalizedOffer[]): number | null {
  const prices = offers.map((offer) => offer.priceRub).filter((price): price is number => price !== null).sort((a, b) => a - b);
  return prices.length >= 2 ? prices.at(-1)! - prices[0]! : null;
}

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

  /**
   * Some native connectors expose a real product photo only on their card
   * endpoint, not on compare_prices search tiles. Enrich a small, bounded
   * number of visible offers from those source-native card tools. Failures are
   * deliberately non-fatal: a missing photo must never remove a valid offer.
   */
  private async enrichSourceCards(offers: NormalizedOffer[], signal?: AbortSignal): Promise<void> {
    const limits: Record<string, number> = { avito: 1, nix: 2 };
    const selected = new Map<string, NormalizedOffer[]>();
    for (const offer of offers) {
      const source = offer.source.toLocaleLowerCase('en-US');
      const limit = limits[source];
      if (!limit || (offer.imageUrl && offer.inStock !== null) || !(offer.productId || offer.url)) continue;
      const rows = selected.get(source) ?? [];
      if (rows.length < limit) rows.push(offer);
      selected.set(source, rows);
    }
    const jobs = [...selected.entries()].flatMap(([source, rows]) => rows.map(async (offer) => {
      const identifier = offer.productId || offer.url;
      if (!identifier) return;
      const tool = source === 'avito' ? 'avito_card' : 'nix_card';
      const args = source === 'avito'
        ? { item_id_or_url: identifier, photos: 1 }
        : { good_id_or_url: identifier };
      try {
        const card = await this.caller.callTool(tool, args, source === 'avito' ? 35_000 : 15_000, signal);
        if (!card || typeof card !== 'object' || Array.isArray(card)) return;
        const record = card as Record<string, unknown>;
        if (source === 'avito') {
          if (record.availability === 'active') offer.inStock = true;
          else if (record.availability === 'reserved') offer.inStock = false;
        } else if (typeof record.in_stock === 'boolean') {
          offer.inStock = record.in_stock;
        }
        const urls = collectImageUrls({
          photos: record.photos, image: record.image, image_url: record.image_url, imageUrl: record.imageUrl,
          images: record.images, pictures: record.pictures, photo: record.photo, thumbnail: record.thumbnail, gallery: record.gallery,
        });
        const primaryUrl = urls[0];
        if (primaryUrl) {
          offer.imageUrl = primaryUrl;
          offer.images = urls;
        }
      } catch {
        // Card/photo enrichment is best-effort; retain the original offer and its price.
      }
    }));
    await Promise.all(jobs);
  }

  async executeText(
    request: TextSearchRequest,
    signal?: AbortSignal,
    onDiagnostics?: TextSearchDiagnosticsSink,
  ): Promise<SearchResponse> {
    const intent = parseIntent(request.query);
    const understanding = understandQuery(intent.query, intent.query, intent.searchQuery, null);
    const retrievalQuery = understanding.retrievalQuery || intent.searchQuery;
    const grouped = await compareInSourceGroups({
      configured: this.caller.configured,
      callTool: (name, args, timeoutMs, callSignal) => this.callCompare(name, args, timeoutMs ?? TEXT_TIMEOUT_MS, callSignal),
    }, {
      query: capUpstreamQuery(retrievalQuery),
      per_source_limit: 5,
      in_stock_only: true,
      sort_by: 'price',
    }, request.sources, signal);
    const payload = requireCompareResponse(grouped.payload);
    const sourceOutcomes = normalizeSourceOutcomes(findField(payload, 'source_outcomes'));
    const observed = sourceObservedAt(sourceOutcomes);
    const productType = understanding.category?.value ?? null;
    const collected = collectOffersWithDiagnostics(payload);
    await this.enrichSourceCards(collected.offers, signal);
    const intentFiltered = filterOffers(collected.offers, intent.maxPriceRub, intent.preferredBrands);
    const intentFilteredSet = new Set(intentFiltered);
    const recordsByIndex = new Map(collected.diagnostics.map((record) => [record.index, record]));
    const diagnosticRecords: OfferDiagnosticRecord[] = [...collected.diagnostics];
    for (const offer of collected.offers) {
      const rawIndex = collected.rawIndexByOffer.get(offer) ?? 0;
      const record = recordsByIndex.get(rawIndex);
      if (!record) continue;
      const intentReasons = offerIntentRejectionReasons(offer, intent.maxPriceRub, intent.preferredBrands);
      const missingPriceReason = intentReasons.indexOf('budget_price_missing');
      if (missingPriceReason >= 0 && record.priceOutcome !== 'missing') {
        intentReasons[missingPriceReason] = record.priceOutcome === 'not_rub' ? 'budget_price_not_rub' : 'budget_price_invalid';
      }
      const passedIntent = intentReasons.length === 0 && intentFilteredSet.has(offer);
      const categoryOutcome = diagnoseProductCategory(offer, productType, understanding.normalizedQuery);
      let code: OfferDiagnosticRecord['code'];
      if (!passedIntent) code = 'excluded_intent_filter';
      else if (offer.inStock === null) code = 'excluded_unknown_stock';
      else if (offer.inStock === false) code = 'excluded_out_of_stock';
      else code = categoryOutcome;
      record.category = productType;
      record.stock = offer.inStock;
      record.priceRub = offer.priceRub;
      record.stages.intent = passedIntent ? 'accepted' : 'rejected';
      record.stages.stock = offer.inStock === null ? 'unknown' : offer.inStock ? 'accepted' : 'rejected';
      record.stages.category = categoryOutcome === 'accepted' ? 'accepted' : 'rejected';
      record.stages.final = code === 'accepted' ? 'accepted' : 'rejected';
      record.code = code;
      record.rejectionReasons = [
        ...intentReasons,
        ...(offer.inStock === null ? ['excluded_unknown_stock' as const] : []),
        ...(offer.inStock === false ? ['excluded_out_of_stock' as const] : []),
        ...(categoryOutcome === 'accepted' ? [] : [categoryOutcome]),
      ];
    }
    diagnosticRecords.sort((left, right) => left.index - right.index);
    const upstreamComplete = resolveComplete(findField(payload, 'complete'), sourceOutcomes);
    const completion = coverageStatus(grouped.coverage, upstreamComplete, sourceOutcomes);
    const filtered = confirmedInStock(intentFiltered)
      .filter((offer) => matchesProductCategory(offer, productType, understanding.normalizedQuery))
      .map((offer) => attachSourceObservedAt(offer, observed)!);
    const warnings = asStringList((asObject(payload) ?? {}).warnings);
    if (grouped.coverage.receivedOffers === 0) warnings.push('no_offers_received: upstream returned no offer cards');
    else if (filtered.length === 0) warnings.push('no_relevant_offers_after_filters: received cards were rejected by existing availability, intent, or relevance filters');
    const rejectedOffers = Math.max(0, grouped.coverage.receivedOffers - filtered.length);
    const rawCheapestComparable = attachSourceObservedAt(normalizeOffer(findField(payload, 'cheapest_comparable')), observed);
    const candidateFromOffers = rawCheapestComparable?.inStock === true
      ? filterOffers([rawCheapestComparable], intent.maxPriceRub, intent.preferredBrands)[0] ?? null
      : null;
    // An upstream comparable is eligible only if that same listing survived
    // the query's filters and category guard. This prevents a separate,
    // unrelated cheapest_comparable payload from bypassing relevance checks.
    const candidate = candidateFromOffers && candidateFromOffers.priceRub !== null
      && matchesProductCategory(candidateFromOffers, productType, understanding.normalizedQuery)
      ? filtered.find((offer) => sameComparableListing(offer, candidateFromOffers)) ?? null
      : null;
    const cheapestComparableRaw = candidate ? { ...candidate, comparable: true } : null;
    const relevanceRanked = rankOffersByProtectedTerms(filtered, intent.protectedTerms, { newConditionOnly: intent.newConditionOnly });
    const ranked = promoteComparableOffer(relevanceRanked, cheapestComparableRaw);
    const classified = classifyOffers(ranked, {});
    const cheapestComparable = cheapestComparableRaw
      ? classified.find((offer) => offer.comparable === true && sameComparableListing(offer, cheapestComparableRaw)) ?? null
      : null;
    // Do not trust a separate upstream `cheapest` slot to bypass relevance.
    // Choose the minimum only from the same in-stock, budget/brand/category-
    // filtered listings returned to the caller.
    const cheapest = cheapestPricedOffer(filtered);
    // This contract's spread is for identity-confirmed exact offers only.
    // Category-relevant but distinct models are not interchangeable price points.
    const priceSpreadRub = priceSpreadFor(classified.filter((offer) => offer.matchKind === 'exact'));
    const summary = compareSummary(payload, classified.length);
    try {
      onDiagnostics?.({
        category: productType,
        rawOfferCount: grouped.coverage.receivedOffers,
        normalizedOfferCount: collected.offers.length,
        recordsTruncated: collected.diagnosticsTruncated + Math.max(0, diagnosticRecords.length - MAX_SEARCH_DIAGNOSTIC_RECORDS),
        coverageStatus: completion,
        upstreamTotalOffers: grouped.coverage.upstreamTotalOffers,
        receivedOffers: grouped.coverage.receivedOffers,
        upstreamOmittedOffers: grouped.coverage.upstreamOmittedOffers,
        normalizedOffers: collected.offers.length,
        acceptedOffers: filtered.length,
        rejectedOffers,
        returnedOffers: classified.length,
        truncationRetries: grouped.coverage.truncationRetries,
        sourceGroups: grouped.coverage.sourceGroups,
        records: diagnosticRecords.slice(0, MAX_SEARCH_DIAGNOSTIC_RECORDS),
      });
    } catch {
      // Diagnostics are best-effort and must never affect search results.
    }
    return {
      mode: 'text',
      query: intent.query,
      intent: { maxPriceRub: intent.maxPriceRub, preferredBrands: intent.preferredBrands },
      offers: classified,
      cheapest,
      cheapestComparable,
      priceSpreadRub,
      sourceOutcomes,
      sourcesQueried: summary.sourcesQueried,
      sourcesOk: summary.sourcesOk,
      complete: completion === 'complete' && upstreamComplete,
      totalOffers: classified.length,
      coverageStatus: completion,
      upstreamTotalOffers: grouped.coverage.upstreamTotalOffers,
      receivedOffers: grouped.coverage.receivedOffers,
      upstreamOmittedOffers: grouped.coverage.upstreamOmittedOffers,
      normalizedOffers: collected.offers.length,
      acceptedOffers: filtered.length,
      rejectedOffers,
      returnedOffers: classified.length,
      truncationRetries: grouped.coverage.truncationRetries,
      warnings,
      serverVersion: summary.serverVersion,
      checkedAt: new Date().toISOString(),
    };
  }

  async executeLink(request: LinkSearchRequest, signal?: AbortSignal): Promise<SearchResponse> {
    const resolved = resolveMarketplaceUrl(request.url);
    if (!resolved) throw unsupportedUrlError();
    const payload = asObject(await this.callCompare('compare_from_url', {
      url: resolved.url,
      per_source_limit: 10,
      ...(request.sources?.length ? { sources: request.sources } : {}),
      in_stock_only: true,
    }, LINK_TIMEOUT_MS, signal)) ?? {};
    const root = payload;
    const comparison = requireCompareResponse(root.comparison);
    const rawOffers = Array.isArray(comparison.offers) ? comparison.offers : [];
    const sourceOutcomes = normalizeSourceOutcomes(findField(comparison, 'source_outcomes'));
    const observed = sourceObservedAt(sourceOutcomes);
    const cheaperRaw = Array.isArray(root.cheaper_comparable_offers) ? root.cheaper_comparable_offers : [];
    const bestRaw = asObject(root.best_alternative);
    const comparableCandidates = [...cheaperRaw, ...(bestRaw ? [bestRaw] : [])]
      .map((item, index) => attachSourceObservedAt(normalizeOffer(item, index), observed))
      .filter((candidate): candidate is NormalizedOffer => candidate?.inStock === true && candidate.priceRub !== null);
    const sourceTitle = outcomeString(findField(root, 'source_title', 'sourceTitle'), 300) ?? '';
    const sourceIntent = parseIntent(sourceTitle);
    const sourceUnderstanding = understandQuery(sourceIntent.query, sourceIntent.query, sourceIntent.searchQuery, null);
    const normalizedOffers = collectOffers({ offers: rawOffers });
    await this.enrichSourceCards(normalizedOffers, signal);
    const collected = confirmedInStock(normalizedOffers)
      .filter((offer) => matchesProductCategory(offer, sourceUnderstanding.category?.value ?? null, sourceUnderstanding.normalizedQuery))
      .map((offer) => {
        const marked = comparableCandidates.some((candidate) => sameComparableListing(offer, candidate))
          ? { ...offer, comparable: true }
          : offer;
        return attachSourceObservedAt(marked, observed)!;
      });
    const classified = classifyOffers(collected, {});

    const bestCandidate = bestRaw ? attachSourceObservedAt(normalizeOffer(bestRaw), observed) : null;
    const bestNormalized = bestCandidate?.inStock === true && bestCandidate.priceRub !== null ? bestCandidate : null;
    const listedBest = bestNormalized ? collected.find((offer) => sameComparableListing(offer, bestNormalized) && offer.comparable) ?? null : null;
    const comparableWinner = listedBest ?? cheapestPricedOffer(collected.filter((offer) => offer.comparable));
    const cheapestComparable = comparableWinner ? classifyOffers([comparableWinner], {})[0] ?? null : null;
    const cheapest = cheapestPricedOffer(collected);
    const priceSpreadRub = priceSpreadFor(classified.filter((offer) => offer.matchKind === 'exact'));
    const sourceCard: SourceCardInfo = {
      source: typeof root.resolved_source === 'string' ? root.resolved_source : resolved.source,
      title: typeof root.source_title === 'string' ? root.source_title : '',
      priceRub: positiveSourceAmount(findField(root, 'source_price_rub', 'sourcePriceRub')),
      priceNative: positiveSourceAmount(findField(root, 'source_price_native', 'sourcePriceNative')),
      currency: outcomeString(findField(root, 'source_currency', 'sourceCurrency'), 12),
      priceKind: outcomeString(findField(root, 'source_price_kind', 'sourcePriceKind'), 80),
      observedAt: observed.get(resolved.source) ?? null,
      url: resolved.url,
      inStock: typeof findField(root, 'source_in_stock', 'sourceInStock') === 'boolean'
        ? findField(root, 'source_in_stock', 'sourceInStock') as boolean : null,
    };

    const summary = compareSummary(comparison, classified.length);
    const warnings = [...new Set([...asStringList(comparison.warnings), ...asStringList(root.warnings)])];
    return {
      mode: 'link',
      query: sourceCard.title || resolved.url,
      offers: classified,
      cheapest,
      cheapestComparable,
      priceSpreadRub,
      sourceOutcomes,
      sourcesQueried: summary.sourcesQueried,
      sourcesOk: summary.sourcesOk,
      complete: resolveComplete(findField(comparison, 'complete'), sourceOutcomes),
      totalOffers: classified.length,
      warnings,
      serverVersion: summary.serverVersion,
      checkedAt: new Date().toISOString(),
      sourceCard,
      savingsRub: listedBest ? positiveSourceAmount(findField(root, 'savings_rub', 'savingsRub')) : null,
      savingsPct: listedBest ? positiveSourceAmount(findField(root, 'savings_pct', 'savingsPct')) : null,
    };
  }

  async executeCode(request: CodeSearchRequest, signal?: AbortSignal): Promise<SearchResponse> {
    const code = normalizeProductCode(request.code);
    if (!code) {
      throw new SearchPipelineError(400, 'invalid_code', 'Некорректный артикул.');
    }
    const effectiveSources = request.storeHint ? [request.storeHint] : request.sources;
    const grouped = await compareInSourceGroups({
      configured: this.caller.configured,
      callTool: (name, args, timeoutMs, callSignal) => this.callCompare(name, args, timeoutMs ?? TEXT_TIMEOUT_MS, callSignal),
    }, { query: code, per_source_limit: 5, in_stock_only: true, sort_by: 'price' }, effectiveSources, signal);
    const payload = requireCompareResponse(grouped.payload);
    const sourceOutcomes = normalizeSourceOutcomes(findField(payload, 'source_outcomes'));
    const observed = sourceObservedAt(sourceOutcomes);
    const normalized = collectOffers(payload);
    await this.enrichSourceCards(normalized, signal);
    const collected = confirmedInStock(normalized).map((offer) => attachSourceObservedAt(offer, observed)!);
    const candidate = attachSourceObservedAt(normalizeOffer(findField(payload, 'cheapest_comparable')), observed);
    const rawCandidate = candidate?.inStock === true && candidate.priceRub !== null ? candidate : null;
    const listedCandidate = rawCandidate ? collected.find((offer) => sameComparableListing(offer, rawCandidate)) ?? null : null;
    const promoted = promoteComparableOffer(collected, listedCandidate);
    const classified = classifyOffers(promoted, { code });
    const cheapestComparable = listedCandidate
      ? classifyOffers([{ ...listedCandidate, comparable: true }], { code })[0] ?? null
      : null;
    const cheapest = cheapestPricedOffer(collected);
    const priceSpreadRub = priceSpreadFor(classified.filter((offer) => offer.matchKind === 'exact'));
    const summary = compareSummary(payload, classified.length);
    const response = asObject(payload) ?? {};
    const upstreamComplete = resolveComplete(findField(payload, 'complete'), sourceOutcomes);
    const completion = coverageStatus(grouped.coverage, upstreamComplete, sourceOutcomes);
    const warnings = asStringList(response.warnings);
    if (grouped.coverage.receivedOffers === 0) warnings.push('no_offers_received: upstream returned no offer cards');
    else if (collected.length === 0) warnings.push('no_relevant_offers_after_filters: received cards were rejected by existing availability filters');
    return {
      mode: 'sku',
      query: code,
      offers: classified,
      cheapest,
      cheapestComparable,
      priceSpreadRub,
      sourceOutcomes,
      sourcesQueried: summary.sourcesQueried,
      sourcesOk: summary.sourcesOk,
      complete: completion === 'complete' && upstreamComplete,
      totalOffers: classified.length,
      coverageStatus: completion,
      upstreamTotalOffers: grouped.coverage.upstreamTotalOffers,
      receivedOffers: grouped.coverage.receivedOffers,
      upstreamOmittedOffers: grouped.coverage.upstreamOmittedOffers,
      normalizedOffers: normalized.length,
      acceptedOffers: collected.length,
      rejectedOffers: Math.max(0, grouped.coverage.receivedOffers - collected.length),
      returnedOffers: classified.length,
      truncationRetries: grouped.coverage.truncationRetries,
      warnings,
      serverVersion: summary.serverVersion,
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
    const photoQuery = queryParts.join(' ');
    const photoIntent = parseIntent(photoQuery);
    const photoUnderstanding = understandQuery(photoIntent.query, photoIntent.query, photoIntent.searchQuery, null);
    const grouped = await compareInSourceGroups({
      configured: this.caller.configured,
      callTool: (name, args, timeoutMs, callSignal) => this.callCompare(name, args, timeoutMs ?? TEXT_TIMEOUT_MS, callSignal),
    }, { query: capUpstreamQuery(photoQuery), per_source_limit: 5, in_stock_only: true, sort_by: 'price' }, request.sources, signal);
    const payload = requireCompareResponse(grouped.payload);
    const sourceOutcomes = normalizeSourceOutcomes(findField(payload, 'source_outcomes'));
    const observed = sourceObservedAt(sourceOutcomes);
    const normalized = collectOffers(payload);
    await this.enrichSourceCards(normalized, signal);
    const collected = confirmedInStock(normalized)
      .filter((offer) => matchesProductCategory(offer, photoUnderstanding.category?.value ?? null, photoUnderstanding.normalizedQuery))
      .map((offer) => attachSourceObservedAt(offer, observed)!);
    const candidate = attachSourceObservedAt(normalizeOffer(findField(payload, 'cheapest_comparable')), observed);
    const rawCandidate = candidate?.inStock === true && candidate.priceRub !== null
      && matchesProductCategory(candidate, photoUnderstanding.category?.value ?? null, photoUnderstanding.normalizedQuery)
      ? candidate : null;
    const listedCandidate = rawCandidate ? collected.find((offer) => sameComparableListing(offer, rawCandidate)) ?? null : null;
    const promoted = promoteComparableOffer(collected, listedCandidate);
    const classified = classifyOffers(promoted, {});
    const cheapestComparable = listedCandidate
      ? classifyOffers([{ ...listedCandidate, comparable: true }], {})[0] ?? null
      : null;
    const cheapest = cheapestPricedOffer(collected);
    const priceSpreadRub = priceSpreadFor(classified.filter((offer) => offer.matchKind === 'exact'));
    const summary = compareSummary(payload, classified.length);
    const response = asObject(payload) ?? {};
    const upstreamComplete = resolveComplete(findField(payload, 'complete'), sourceOutcomes);
    const completion = coverageStatus(grouped.coverage, upstreamComplete, sourceOutcomes);
    const warnings = asStringList(response.warnings);
    if (grouped.coverage.receivedOffers === 0) warnings.push('no_offers_received: upstream returned no offer cards');
    else if (collected.length === 0) warnings.push('no_relevant_offers_after_filters: received cards were rejected by existing availability or relevance filters');
    return {
      mode: 'photo',
      query: recognized.title,
      offers: classified,
      cheapest,
      cheapestComparable,
      priceSpreadRub,
      sourceOutcomes,
      sourcesQueried: summary.sourcesQueried,
      sourcesOk: summary.sourcesOk,
      complete: completion === 'complete' && upstreamComplete,
      totalOffers: classified.length,
      coverageStatus: completion,
      upstreamTotalOffers: grouped.coverage.upstreamTotalOffers,
      receivedOffers: grouped.coverage.receivedOffers,
      upstreamOmittedOffers: grouped.coverage.upstreamOmittedOffers,
      normalizedOffers: normalized.length,
      acceptedOffers: collected.length,
      rejectedOffers: Math.max(0, grouped.coverage.receivedOffers - collected.length),
      returnedOffers: classified.length,
      truncationRetries: grouped.coverage.truncationRetries,
      warnings,
      serverVersion: summary.serverVersion,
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
