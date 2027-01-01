import Fastify from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { Pool } from 'pg';
import { createClient } from 'redis';
import { existsSync, readFileSync } from 'node:fs';
import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  browserTicketAudience,
  loadBrowserTicketPrivateKey,
  signBrowserWorkerTicket,
} from './browser-ticket.js';
import { resolve } from 'node:path';
import { MarketplaceClient, McpBusyError, McpCallError } from './mcp.js';
import { registerImageProxy } from './image-proxy.js';
import { SearchPipeline, type SearchTraceContext } from './search/pipeline.js';
import { diagnosticSource } from './search/diagnostics.js';
import { installSafeErrorHandler, SafeFastifyLogController, safeErrorSerializer, safeErrorType, safeRequestSerializer } from './safe-error-handler.js';
import { JobStore, runSearchJob } from './search/jobs.js';
import { GuestDailySearchLimiter } from './search/guest-quota.js';
import { GuestSearchConcurrencyLimiter } from './search/guest-search-concurrency.js';
import { canAccessFeature, featureAccessSnapshot } from './search/entitlements.js';
import { resolveMarketplaceUrl, unsupportedUrlError } from './search/link.js';
import { normalizeCompareSources, normalizeOfferVerification, parseVerifyOfferInput } from './search/sourceTools.js';
import { normalizeProductCode, parseCommonOptions, SearchValidationError } from './search/normalize.js';
import { publicErrorCode, reasonCodeFor } from './search/public-errors.js';
import { sendSearchPipelineError } from './search/http-contract.js';
import { createVisionProviderFromEnv, validateVisionImage, VisionValidationError } from './search/vision.js';
import {
  SearchPipelineError,
  type CodeSearchRequest,
  type LinkSearchRequest,
  type PhotoSearchRequest,
  type SearchRequest,
  type TextSearchRequest,
} from './search/types.js';

// TRUST_PROXY accepts:
// - unset        -> false (direct connections only)
// - "true"       -> trust the whole proxy chain (Render/Cloud Run load
//                   balancers). Safe there because the container is only
//                   reachable through the platform proxy, so X-Forwarded-For
//                   cannot be spoofed by clients; without it every user
//                   shares the proxy's single rate-limit bucket.
// - "ip,cidr..." -> trust only those hops (preferred when ranges are known)
const trustProxyEnv = process.env.TRUST_PROXY?.trim();
const trustProxy = !trustProxyEnv
  ? false
  : trustProxyEnv === 'true'
    ? true
    : trustProxyEnv.split(',').map((entry) => entry.trim()).filter(Boolean);

const app = Fastify({
  logger: {
    level: process.env.LOG_LEVEL ?? 'info',
    redact: ['req.headers.authorization', 'req.headers.cookie'],
    serializers: {
      err: safeErrorSerializer,
      req: safeRequestSerializer,
    },
  },
  // Fastify's built-in request lifecycle logs include request URLs and may
  // serialize raw errors. Explicit app logs use bounded fields instead.
  logController: new SafeFastifyLogController(),
  bodyLimit: 32 * 1024,
  trustProxy,
});
installSafeErrorHandler(app);

/** Log only fixed error classes; arbitrary exception messages may contain upstream labels or credentials. */
function safeErrorFields(error: unknown): { errorType: string } {
  return { errorType: safeErrorType(error) };
}

// Empty JSON bodies are valid for body-less requests (e.g. the mobile client's
// DELETE /api/search/jobs/:id cancel, which always sends Content-Type:
// application/json with no payload). Fastify's default parser rejects those
// with FST_ERR_CTP_EMPTY_JSON_BODY (400) before the route runs, which silently
// broke job cancellation from the app. Treat an empty body as {} instead.
app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
  if (!body || (typeof body === 'string' && body.trim() === '')) {
    done(null, {});
    return;
  }
  try {
    // Tolerate a UTF-8 BOM (Windows PowerShell 5.1 Out-File/Set-Content emit
    // one); JSON.parse rejects it, but the payload itself is valid UTF-8 JSON.
    done(null, JSON.parse((body as string).replace(/^\uFEFF/, '')));
  } catch (err) {
    // Match Fastify's default parser contract: malformed JSON is a client
    // error (400), not a 500. The default parser annotates statusCode=400;
    // a bare SyntaxError would otherwise surface as a server error.
    (err as { statusCode?: number }).statusCode = 400;
    done(err as Error, undefined);
  }
});
const marketplace = new MarketplaceClient();
const vision = createVisionProviderFromEnv();
const pipeline = new SearchPipeline(marketplace, vision);
const jobStore = new JobStore();

function logSearchJobTerminal(jobId: string, requestId: string, startedAt: number): void {
  const job = jobStore.get(jobId);
  const durationMs = Math.max(0, Date.now() - startedAt);
  if (!job) {
    app.log.warn({ event: 'search.job.failed', jobId, traceId: jobId, requestId, durationMs, errorCode: 'job_not_found_after_execution' }, 'search.job.failed');
    return;
  }
  if (job.status === 'succeeded' && job.result) {
    const outcomes = job.result.sourceOutcomes ?? [];
    const successfulResponses = outcomes.filter((outcome) => ['ok', 'success', 'no_offers'].includes(outcome.status)).length;
    app.log.info({
      event: 'search.job.completed', jobId, traceId: jobId, requestId, durationMs,
      offerCount: job.result.offers.length, queriedSourceCount: job.result.sourcesQueried.length,
      successfulResponses, failedResponses: Math.max(0, outcomes.length - successfulResponses),
      complete: job.result.complete, coverageStatus: job.result.coverageStatus ?? null,
    }, 'search.job.completed');
    return;
  }
  app.log.error({
    event: 'search.job.failed', jobId, traceId: jobId, requestId, durationMs,
    errorCode: job.error?.code ?? (job.status === 'cancelled' ? 'search_cancelled' : 'search_failed'),
    status: job.status,
  }, 'search.job.failed');
}

function createSearchTrace(requestId: string, jobId: string): SearchTraceContext {
  return {
    requestId,
    jobId,
    traceId: jobId,
    onEvent: (event, fields) => {
      app.log.info({ ...fields, event }, event);
    },
  };
}

const BROWSER_ACCESS_COOKIE = 'buywise_browser_access';
const BROWSER_ACCESS_TTL_MS = 5 * 60 * 1000;

function loadBrowserHandoffSecret(): string {
  const configured = process.env.BROWSER_HANDOFF_TOKEN_SECRET;
  if (configured) return configured;
  const secretPath = '/home/buywise-api/.browser-handoff.key';
  try {
    return existsSync(secretPath) ? readFileSync(secretPath, 'utf8').trim() : '';
  } catch {
    return '';
  }
}

/** Private Ed25519 signing key for split deployments. Set only on the Render API. */
function loadBrowserTicketSigningKey() {
  const configured = process.env.BROWSER_TICKET_PRIVATE_KEY_B64?.trim();
  if (!configured) return null;
  try {
    return loadBrowserTicketPrivateKey(configured);
  } catch {
    // Never echo key material into logs or responses.
    return null;
  }
}

function browserTicketSignature(payload: string, secret: string): Buffer {
  return createHmac('sha256', secret).update(payload).digest();
}

function createBrowserAccessTicket(jobId: string, expiresAtMs: number, secret: string): string {
  const payload = `${jobId}.${expiresAtMs}`;
  return `${payload}.${browserTicketSignature(payload, secret).toString('base64url')}`;
}

function cookieValue(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  for (const segment of cookieHeader.split(';')) {
    const trimmed = segment.trim();
    const prefix = `${name}=`;
    if (trimmed.startsWith(prefix)) return trimmed.slice(prefix.length);
  }
  return null;
}

/** Validate a short-lived HttpOnly ticket against its original live search handoff. */
function verifyBrowserAccessTicket(token: string | null, secret: string, now = Date.now()): boolean {
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [jobId, expiryText, signatureText] = parts;
  if (typeof jobId !== 'string' || typeof expiryText !== 'string' || typeof signatureText !== 'string') return false;
  if (!/^[0-9a-f-]{36}$/i.test(jobId) || !/^[0-9]{13}$/.test(expiryText) || !signatureText) return false;
  const expiresAt = Number(expiryText);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= now || expiresAt - now > BROWSER_ACCESS_TTL_MS) return false;
  const payload = `${jobId}.${expiryText}`;
  const expected = browserTicketSignature(payload, secret);
  let provided: Buffer;
  try { provided = Buffer.from(signatureText, 'base64url'); } catch { return false; }
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return false;
  if (!jobStore.canResume(jobId)) return false;
  const handoffExpiry = jobStore.getHandoffExpiry(jobId);
  const handoffExpiryMs = handoffExpiry ? Date.parse(handoffExpiry) : Number.NaN;
  return Number.isFinite(handoffExpiryMs) && expiresAt <= handoffExpiryMs;
}
const pool = process.env.DATABASE_URL ? new Pool({ connectionString: process.env.DATABASE_URL, max: 5, connectionTimeoutMillis: 3_000 }) : null;
const redis = process.env.REDIS_URL ? createClient({ url: process.env.REDIS_URL, socket: { connectTimeout: 3_000, reconnectStrategy: false } }) : null;
redis?.on('error', () => {
  app.log.warn({ event: 'guest_quota_redis_error' }, 'Guest quota datastore connection failed');
});
let redisConnectPromise: Promise<void> | null = null;

async function ensureRedisConnected(): Promise<void> {
  if (!redis) throw new Error('REDIS_URL is not configured');
  if (redis.isReady) return;
  if (!redisConnectPromise) {
    redisConnectPromise = redis.connect()
      .then(() => undefined)
      .finally(() => { redisConnectPromise = null; });
  }
  await redisConnectPromise;
  if (!redis.isReady) throw new Error('Guest quota datastore is not ready');
}

const webDist = resolve(process.cwd(), 'apps/web/dist');
const origins = (process.env.WEB_ORIGINS ?? '').split(',').map((origin) => origin.trim()).filter(Boolean);

await app.register(helmet, {
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:', 'https:'],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      frameAncestors: ["'none'"],
    },
  },
});
await app.register(cors, { origin: origins.length ? origins : false, credentials: false, methods: ['GET', 'POST', 'OPTIONS', 'DELETE'] });
await app.register(rateLimit, { global: false });

// Shared per-IP guest quota. Render Key Value keeps the 24-hour counter
// outside the free API process, so API spin-downs do not normally reset it.
// Local in-memory mode remains available for development/tests without Redis.
const guestQuotaHmacSecret = redis ? process.env.GUEST_QUOTA_HMAC_SECRET : undefined;
if (redis && !guestQuotaHmacSecret) {
  throw new Error('GUEST_QUOTA_HMAC_SECRET is required when REDIS_URL is configured');
}
const guestDailySearchLimit = new GuestDailySearchLimiter(
  redis ? {
    eval: (script, options) => redis.eval(script, options) as Promise<unknown>,
  } : undefined,
  guestQuotaHmacSecret ?? 'buywise-local-guest-quota',
);
const guestSearchConcurrencyLimit = new GuestSearchConcurrencyLimiter(2);

async function enforceGuestDailySearchLimit(
  request: import('fastify').FastifyRequest,
  reply: import('fastify').FastifyReply,
): Promise<boolean> {
  // Test harnesses may opt out while they exercise unrelated route contracts.
  // This flag is never set by Render or normal application startup.
  if (process.env.BUYWISE_TEST_DISABLE_GUEST_DAILY_QUOTA === 'true') return true;
  try {
    if (redis) await ensureRedisConnected();
    const result = await guestDailySearchLimit.consume(request.ip);
    if (result.allowed) return true;
    reply
      .code(429)
      .header('Retry-After', String(result.retryAfterSeconds))
      .send({
        error: 'Достигнут дневной лимит: 10 поисков за последние 24 часа. Попробуйте позже.',
        code: 'guest_daily_search_limit',
        limit: 10,
        retryAfterSeconds: result.retryAfterSeconds,
      });
    return false;
  } catch {
    request.log.warn({ event: 'guest_quota_unavailable' }, 'Guest search quota could not be checked');
    reply.code(503).send({
      error: 'Не удалось проверить дневной лимит поиска. Попробуйте ещё раз позже.',
      code: 'guest_quota_unavailable',
    });
    return false;
  }
}

async function acquireGuestSearchPermit(
  request: import('fastify').FastifyRequest,
  reply: import('fastify').FastifyReply,
): Promise<(() => void) | null> {
  const release = guestSearchConcurrencyLimit.tryAcquire(request.ip);
  if (!release) {
    reply
      .code(429)
      .header('Retry-After', '2')
      .send({
        error: 'У вас уже выполняются два поиска. Дождитесь завершения одного из них.',
        code: 'guest_concurrent_search_limit',
        limit: 2,
      });
    return null;
  }
  if (!(await enforceGuestDailySearchLimit(request, reply))) {
    release();
    return null;
  }
  return release;
}

registerImageProxy(app);
/**
 * Return live offers for one selected marketplace, grouped by the cart query.
 * This route intentionally reuses the normal search pipeline so stock,
 * relevance, currency, and offer normalization rules remain identical.
 */
app.post<{ Body: { source?: unknown; items?: unknown } }>('/api/basket/source-offers', {
  config: { rateLimit: { max: 4, timeWindow: '1 minute' } },
}, async (request, reply) => {
  const { source: rawSource, items: rawItems } = request.body ?? {};
  if (typeof rawSource !== 'string' || !rawSource.trim() || rawSource.trim().length > 80) {
    return reply.code(400).send({ error: 'Укажите корректную площадку.', code: 'invalid_source' });
  }
  if (!Array.isArray(rawItems) || rawItems.length < 1 || rawItems.length > 15
    || rawItems.some((item) => typeof item !== 'string' || item.trim().length < 2 || item.length > 200)) {
    return reply.code(400).send({ error: 'Для просмотра предложений передайте от 1 до 15 названий товаров.', code: 'invalid_items' });
  }
  const source = rawSource.trim();
  const queries = (rawItems as string[]).map((item) => item.trim());
  const queryKeys = queries.map((item) => item.toLocaleLowerCase('ru-RU'));
  if (new Set(queryKeys).size !== queryKeys.length) {
    return reply.code(400).send({ error: 'Список содержит повторяющиеся позиции.', code: 'duplicate_items' });
  }
  if (!marketplace.configured) {
    return reply.code(503).send({ error: 'MCP-поиск не настроен.', code: 'mcp_not_configured' });
  }
  const releaseSearch = await acquireGuestSearchPermit(request, reply);
  if (!releaseSearch) return;

  try {
  // Match the MCP client's two-call concurrency ceiling. Batching avoids
  // filling its 15-second waiter queue when a cart contains many items.
  const results: Array<{
    query: string;
    offers: Awaited<ReturnType<typeof pipeline.executeText>>['offers'];
    sourceOutcome: Awaited<ReturnType<typeof pipeline.executeText>>['sourceOutcomes'][number] | null;
    error?: string;
  }> = [];
  for (let offset = 0; offset < queries.length; offset += 2) {
    const batch = await Promise.all(queries.slice(offset, offset + 2).map(async (query) => {
      try {
        const result = await pipeline.executeText({ mode: 'text', query, sources: [source], inStockOnly: true });
        const offers = result.offers.filter((offer) => offer.source.toLocaleLowerCase('ru-RU') === source.toLocaleLowerCase('ru-RU'));
        const sourceOutcome = result.sourceOutcomes.find((outcome) => outcome.source.toLocaleLowerCase('ru-RU') === source.toLocaleLowerCase('ru-RU')) ?? null;
        return { query, offers, sourceOutcome };
      } catch (error) {
        request.log.warn(safeErrorFields(error), 'Basket marketplace offers lookup failed');
        return {
          query,
          offers: [],
          sourceOutcome: {
            source,
            status: error instanceof SearchPipelineError ? publicErrorCode(error.code) : 'error',
            offersReturned: 0,
            elapsedMs: null,
            errorCode: error instanceof SearchPipelineError ? publicErrorCode(error.code) : 'marketplace_unavailable',
            reasonCode: error instanceof SearchPipelineError ? (reasonCodeFor(error.code) ?? null) : null,
            errorMessage: error instanceof SearchPipelineError ? error.message : 'Не удалось получить предложения этой площадки.',
            retryAfterS: null,
            observedAt: null,
            detail: null,
            warnings: [],
            region: null,
            retryable: null,
            retryableNow: null,
            retryWhen: null,
            userAction: null,
            requiresUserAction: null,
            challengeType: null,
            handoffId: null,
            handoffExpiresAt: null,
          },
          error: error instanceof SearchPipelineError ? error.message : 'Не удалось получить предложения этой площадки.',
        };
      }
    }));
    results.push(...batch);
  }

  return reply.send({ source, checkedAt: new Date().toISOString(), items: results });
  } finally {
    releaseSearch();
  }
});

if (existsSync(webDist)) {
  await app.register(fastifyStatic, { root: webDist, prefix: '/', wildcard: false, decorateReply: true });
}

/** Map domain errors to the API's established {error, code} wire shape. */
function sendError(reply: import('fastify').FastifyReply, error: unknown): void {
  if (error instanceof SearchPipelineError) {
    sendSearchPipelineError(reply, error);
    return;
  }
  if (error instanceof VisionValidationError) {
    reply.code(400).send({ error: error.message, code: error.code });
    return;
  }
  if (error instanceof SearchValidationError) {
    reply.code(400).send({ error: error.message, code: error.code });
    return;
  }
  reply.code(502).send({ error: 'Не удалось выполнить поиск. Попробуйте ещё раз позже.', code: 'search_failed' });
}

app.get('/healthz', async () => ({ status: 'ok', service: 'buywise-api' }));

app.get('/api/features', async () => featureAccessSnapshot());

function sendPhotoSubscriptionRequired(reply: import('fastify').FastifyReply) {
  return reply.code(403).send({
    error: 'Поиск по фото доступен по подписке. Оформление подписки пока не подключено.',
    code: 'subscription_required',
    feature: 'photo_search',
    purchaseAvailable: false,
  });
}

app.get('/api/status', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (_request, reply) => {
  const databaseCheck: Promise<'ready' | 'unavailable' | 'not_configured'> = pool
    ? pool.query('SELECT 1').then(() => 'ready' as const).catch(() => 'unavailable' as const)
    : Promise.resolve('not_configured');
  const cacheCheck: Promise<'ready' | 'unavailable' | 'not_configured'> = redis
    ? (async () => {
      try {
        await ensureRedisConnected();
        await redis.ping();
        return 'ready';
      } catch { return 'unavailable'; }
    })()
    : Promise.resolve('not_configured');
  const [database, cache] = await Promise.all([databaseCheck, cacheCheck]);
  let mcpTools: string[] | null = null;
  let mcp: 'ready' | 'unavailable' | 'not_configured' = marketplace.configured ? 'unavailable' : 'not_configured';
  if (marketplace.configured) {
    try {
      mcpTools = await marketplace.listTools();
      mcp = 'ready';
    } catch { mcp = 'unavailable'; }
  }
  const requiredCompareTools = ['compare_prices', 'compare_from_url', 'compare_basket'];
  const missingRequiredCompareTools = mcpTools === null ? requiredCompareTools : requiredCompareTools.filter((name) => !mcpTools!.includes(name));
  const compare = mcp === 'ready' && missingRequiredCompareTools.length === 0 ? 'ready' : mcp === 'not_configured' ? 'not_configured' : 'unavailable';
  const requiredReady = compare === 'ready' && (!pool || database === 'ready') && (!redis || cache === 'ready');
  return reply.code(requiredReady ? 200 : 503).send({
    status: requiredReady ? 'ready' : 'degraded',
    services: { api: 'ready', postgres: database, redis: cache, mcp, compare },
    mcpTools: mcpTools?.length ?? null,
    mcpToolNames: mcpTools,
    requiredCompareTools,
    missingRequiredCompareTools,
    helperTools: {
      compare_sources: mcpTools?.includes('compare_sources') ?? false,
      compare_verify_offer: mcpTools?.includes('compare_verify_offer') ?? false,
    },
    checkedAt: new Date().toISOString(),
  });
});

app.get('/api/marketplaces', {
  config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
}, async (request, reply) => {
  if (!marketplace.configured) return reply.code(503).send({ error: 'MCP-поиск не настроен.', code: 'mcp_not_configured' });
  try {
    const raw = await marketplace.callTool('compare_sources', {}, 10_000);
    return reply.send({ ...normalizeCompareSources(raw), checkedAt: new Date().toISOString(), liveHealthChecked: false });
  } catch (error) {
    if (error instanceof McpBusyError) return reply.code(503).send({ error: 'Сервис сравнения занят. Повторите позже.', code: 'search_busy' });
    request.log.warn(safeErrorFields(error), 'Marketplace inventory lookup failed');
    return reply.code(502).send({ error: 'Не удалось получить список возможностей источников.', code: 'marketplace_unavailable' });
  }
});

app.post<{ Body: unknown }>('/api/offers/verify', {
  config: { rateLimit: { max: 6, timeWindow: '1 minute' } },
}, async (request, reply) => {
  if (!marketplace.configured) return reply.code(503).send({ error: 'MCP-поиск не настроен.', code: 'mcp_not_configured' });
  try {
    const inventory = normalizeCompareSources(await marketplace.callTool('compare_sources', {}, 10_000));
    const input = parseVerifyOfferInput(request.body, inventory.installed);
    const verification = await marketplace.callTool('compare_verify_offer', {
      source: input.source,
      product_id_or_url: input.productIdOrUrl,
      ...(input.expectedPriceRub !== undefined ? { expected_price_rub: input.expectedPriceRub } : {}),
      ...(input.expectedVariantId ? { expected_variant_id: input.expectedVariantId } : {}),
      ...(input.expectedIdentity ? { expected_identity: input.expectedIdentity } : {}),
    }, 90_000);
    return reply.send({ checkedAt: new Date().toISOString(), verification: normalizeOfferVerification(verification) });
  } catch (error) {
    if (error instanceof McpBusyError) return reply.code(503).send({ error: 'Сервис сравнения занят. Повторите позже.', code: 'search_busy' });
    if (error instanceof SearchPipelineError) return sendError(reply, error);
    request.log.warn(safeErrorFields(error), 'Marketplace offer verification failed');
    return reply.code(502).send({ error: 'Не удалось перепроверить предложение у магазина.', code: 'marketplace_unavailable' });
  }
});

app.post<{ Body: { query?: unknown; sources?: unknown; inStockOnly?: unknown } }>('/api/search', {
  config: { rateLimit: { max: 12, timeWindow: '1 minute' } },
}, async (request, reply) => {
  const { query } = request.body ?? {};
  if (typeof query !== 'string' || query.trim().length < 2 || query.length > 300) {
    return reply.code(400).send({ error: 'Введите запрос длиной от 2 до 300 символов.', code: 'invalid_query' });
  }
  let options: ReturnType<typeof parseCommonOptions>;
  try {
    options = parseCommonOptions(request.body as Record<string, unknown>);
  } catch (error) {
    return sendError(reply, error);
  }
  const releaseSearch = await acquireGuestSearchPermit(request, reply);
  if (!releaseSearch) return;
  try {
    const result = await pipeline.executeText({
      mode: 'text',
      query,
      ...options,
    }, undefined, (diagnostics) => {
      request.log.info({
        event: 'search_offer_diagnostics',
        category: diagnostics.category,
        rawOfferCount: diagnostics.rawOfferCount,
        normalizedOfferCount: diagnostics.normalizedOfferCount,
        recordsTruncated: diagnostics.recordsTruncated,
        coverageStatus: diagnostics.coverageStatus,
        upstreamTotalOffers: diagnostics.upstreamTotalOffers,
        receivedOffers: diagnostics.receivedOffers,
        upstreamOmittedOffers: diagnostics.upstreamOmittedOffers,
        normalizedOffers: diagnostics.normalizedOffers,
        acceptedOffers: diagnostics.acceptedOffers,
        rejectedOffers: diagnostics.rejectedOffers,
        returnedOffers: diagnostics.returnedOffers,
        truncationRetries: diagnostics.truncationRetries,
        sourceGroups: diagnostics.sourceGroups,
        records: diagnostics.records.map((record) => ({
          ...record,
          source: diagnosticSource(record.source),
        })),
      }, 'Text search offer filtering diagnostics');
    });
    return reply.send(result);
  } catch (error) {
    request.log.warn(safeErrorFields(error), 'Marketplace search failed');
    return sendError(reply, error);
  } finally {
    releaseSearch();
  }
});

const parseLinkUrl = (url: unknown): string => {
  if (typeof url !== 'string' || !url.trim()) {
    throw new SearchValidationError('invalid_url', 'Укажите ссылку на товар (https://…).');
  }
  const resolved = resolveMarketplaceUrl(url);
  if (!resolved) throw unsupportedUrlError();
  return resolved.url;
};

app.post<{ Body: { url?: unknown; sources?: unknown; inStockOnly?: unknown } }>('/api/search/link', {
  config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
}, async (request, reply) => {
  try {
    const url = parseLinkUrl(request.body?.url);
    const options = parseCommonOptions((request.body ?? {}) as Record<string, unknown>);
    const releaseSearch = await acquireGuestSearchPermit(request, reply);
    if (!releaseSearch) return;
    try {
      const result = await pipeline.executeLink({ mode: 'link', url, ...options });
      return reply.send(result);
    } finally {
      releaseSearch();
    }
  } catch (error) {
    request.log.warn(safeErrorFields(error), 'Link search failed');
    return sendError(reply, error);
  }
});

const parseStoreHint = (value: unknown): string | null => {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !value.trim() || value.length > 80) {
    throw new SearchValidationError('invalid_store_hint', 'Некорректный магазин.');
  }
  return value.trim();
};

app.post<{ Body: { code?: unknown; storeHint?: unknown; sources?: unknown; inStockOnly?: unknown } }>('/api/search/code', {
  config: { rateLimit: { max: 12, timeWindow: '1 minute' } },
}, async (request, reply) => {
  try {
    const code = normalizeProductCode(request.body?.code);
    if (!code) {
      throw new SearchValidationError('invalid_code', 'Укажите артикул товара (от 3 до 64 символов: буквы, цифры и дефис).');
    }
    const options = parseCommonOptions((request.body ?? {}) as Record<string, unknown>);
    const storeHint = parseStoreHint(request.body?.storeHint);
    const releaseSearch = await acquireGuestSearchPermit(request, reply);
    if (!releaseSearch) return;
    try {
      const result = await pipeline.executeCode({ mode: 'sku', code, storeHint, ...options });
      return reply.send(result);
    } finally {
      releaseSearch();
    }
  } catch (error) {
    request.log.warn(safeErrorFields(error), 'Code search failed');
    return sendError(reply, error);
  }
});

// Photo payloads (base64 image) need a larger body cap than the JSON default.
// The decoded image itself is hard-capped at MAX_IMAGE_BYTES in vision.ts.
const PHOTO_BODY_LIMIT = 2_500_000;

app.post<{ Body: { imageBase64?: unknown; imageMimeType?: unknown; sources?: unknown; inStockOnly?: unknown } }>('/api/search/photo', {
  bodyLimit: PHOTO_BODY_LIMIT,
  config: { rateLimit: { max: 6, timeWindow: '1 minute' } },
}, async (request, reply) => {
  if (!(await canAccessFeature('photo_search', request.headers))) return sendPhotoSubscriptionRequired(reply);
  try {
    const image = validateVisionImage(request.body?.imageBase64, request.body?.imageMimeType);
    const options = parseCommonOptions((request.body ?? {}) as Record<string, unknown>);
    const releaseSearch = await acquireGuestSearchPermit(request, reply);
    if (!releaseSearch) return;
    try {
      const result = await pipeline.executePhoto({ mode: 'photo', imageBase64: image.base64, imageMimeType: image.mimeType, ...options });
      return reply.send(result);
    } finally {
      releaseSearch();
    }
  } catch (error) {
    request.log.warn(safeErrorFields(error), 'Photo search failed');
    return sendError(reply, error);
  }
});

function parseJobRequest(body: Record<string, unknown>): SearchRequest {
  const mode = body.mode;
  if (mode !== 'text' && mode !== 'photo' && mode !== 'link' && mode !== 'sku') {
    throw new SearchValidationError('invalid_mode', 'Некорректный режим поиска.');
  }
  const options = parseCommonOptions(body);
  switch (mode) {
    case 'text': {
      const query = body.query;
      if (typeof query !== 'string' || query.trim().length < 2 || query.length > 300) {
        throw new SearchValidationError('invalid_query', 'Введите запрос длиной от 2 до 300 символов.');
      }
      const request: TextSearchRequest = { mode, query, ...options };
      return request;
    }
    case 'link': {
      const request: LinkSearchRequest = { mode, url: parseLinkUrl(body.url), ...options };
      return request;
    }
    case 'sku': {
      const code = normalizeProductCode(body.code);
      if (!code) {
        throw new SearchValidationError('invalid_code', 'Укажите артикул товара (от 3 до 64 символов: буквы, цифры и дефис).');
      }
      const request: CodeSearchRequest = { mode, code, storeHint: parseStoreHint(body.storeHint), ...options };
      return request;
    }
    case 'photo': {
      const image = validateVisionImage(body.imageBase64, body.imageMimeType);
      const request: PhotoSearchRequest = { mode, imageBase64: image.base64, imageMimeType: image.mimeType, ...options };
      return request;
    }
  }
}

app.post<{ Body: Record<string, unknown> }>('/api/search/jobs', {
  bodyLimit: PHOTO_BODY_LIMIT,
  config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
}, async (request, reply) => {
  const body = request.body ?? {};
  if (body.mode === 'photo' && !(await canAccessFeature('photo_search', request.headers))) {
    return sendPhotoSubscriptionRequired(reply);
  }

  let releaseSearch: (() => void) | null = null;
  let handedOff = false;
  try {
    const searchRequest = parseJobRequest(body);
    pipeline.assertRunnable(searchRequest.mode);
    releaseSearch = await acquireGuestSearchPermit(request, reply);
    if (!releaseSearch) return;

    const release = releaseSearch;
    const job = jobStore.create(searchRequest.mode, searchRequest);
    const requestId = request.id;
    const startedAt = Date.now();
    const trace = createSearchTrace(requestId, job.id);
    app.log.info({
      event: 'search.job.started', jobId: job.id, traceId: job.id, requestId, mode: searchRequest.mode,
      hasSelectedSources: Boolean(searchRequest.sources?.length), selectedSourceCount: searchRequest.sources?.length ?? 0,
    }, 'search.job.started');
    void runSearchJob(jobStore, job.id, async (signal, setStage) => {
      try {
        return await pipeline.execute(searchRequest, signal, setStage, job.id, trace);
      } finally {
        release();
      }
    }).then(() => logSearchJobTerminal(job.id, requestId, startedAt));
    handedOff = true;
    return reply.code(202).send({
      jobId: job.id,
      traceId: job.id,
      requestId,
      mode: job.mode,
      status: job.status,
      createdAt: job.createdAt,
      pollPath: `/api/search/jobs/${job.id}`,
    });
  } catch (error) {
    if (releaseSearch && !handedOff) releaseSearch();
    request.log.warn(safeErrorFields(error), 'Search job creation failed');
    return sendError(reply, error);
  }
});
app.get<{ Params: { id: string } }>('/api/search/jobs/:id/browser-access', {
  config: { rateLimit: { max: 6, timeWindow: '1 minute' } },
}, async (request, reply) => {
  const id = request.params.id;
  const job = jobStore.get(id);
  const handoffExpiry = jobStore.getHandoffExpiry(id);
  const handoffExpiryMs = handoffExpiry ? Date.parse(handoffExpiry) : Number.NaN;
  if (!job || !jobStore.canResume(id) || !Number.isFinite(handoffExpiryMs) || handoffExpiryMs <= Date.now()) {
    return reply.code(410).send({ error: 'Сеанс проверки магазина истёк. Запустите новый поиск.', code: 'browser_handoff_expired' });
  }
  const now = Date.now();
  const expiresAtMs = Math.min(now + BROWSER_ACCESS_TTL_MS, handoffExpiryMs);
  const maxAge = Math.max(1, Math.floor((expiresAtMs - now) / 1000));
  const browserPublicUrl = process.env.BROWSER_PUBLIC_URL?.trim().replace(/\/+$/, '');
  reply.header('Cache-Control', 'no-store').header('Pragma', 'no-cache').header('Referrer-Policy', 'no-referrer');
  if (browserPublicUrl) {
    // Split deployment: the Worker verifies Ed25519 tickets locally with the
    // public key. The HMAC handoff secret never leaves this API process.
    let target: URL;
    try {
      target = new URL(browserPublicUrl);
    } catch {
      return reply.code(503).send({ error: 'Окно проверки магазина временно недоступно.', code: 'browser_handoff_not_configured' });
    }
    if (target.protocol !== 'https:') {
      return reply.code(503).send({ error: 'Окно проверки магазина временно недоступно.', code: 'browser_handoff_not_configured' });
    }
    const privateKey = loadBrowserTicketSigningKey();
    if (!privateKey) {
      request.log.warn({ event: 'browser_ticket_key_missing' }, 'Split browser ticket signing key is not configured');
      return reply.code(503).send({ error: 'Окно проверки магазина временно недоступно.', code: 'browser_handoff_not_configured' });
    }
    const ticket = signBrowserWorkerTicket({
      jobId: id,
      audience: browserTicketAudience(target),
      expiresAtMs,
      issuedAtMs: now,
      privateKey,
    });
    return reply.redirect(`${browserPublicUrl}/browser/access?ticket=${encodeURIComponent(ticket)}`, 302);
  }
  const secret = loadBrowserHandoffSecret();
  if (!secret) {
    request.log.warn({ event: 'browser_handoff_secret_missing' }, 'Browser handoff access is not configured');
    return reply.code(503).send({ error: 'Окно проверки магазина временно недоступно.', code: 'browser_handoff_not_configured' });
  }
  const ticket = createBrowserAccessTicket(id, expiresAtMs, secret);
  const expiresAt = new Date(expiresAtMs).toUTCString();
  reply.header('Set-Cookie', `${BROWSER_ACCESS_COOKIE}=${ticket}; Path=/; Max-Age=${maxAge}; Expires=${expiresAt}; HttpOnly; Secure; SameSite=Strict`);
  return reply.redirect('/browser/vnc.html?autoconnect=1&path=browser/websockify');
});

app.get('/api/internal/browser-auth', async (request, reply) => {
  const secret = loadBrowserHandoffSecret();
  const authorization = request.headers.authorization;
  const bearer = authorization?.match(/^Bearer\s+(.+)$/i)?.[1] ?? null;
  const originalUriHeader = request.headers['x-original-uri'];
  let forwardedTicket: string | null = null;
  if (typeof originalUriHeader === 'string') {
    try {
      const originalUri = new URL(originalUriHeader, 'https://buywise-browser.invalid');
      if (originalUri.pathname === '/browser/access') {
        forwardedTicket = originalUri.searchParams.get('ticket');
      }
    } catch {
      forwardedTicket = null;
    }
  }
  const token = bearer || forwardedTicket || cookieValue(request.headers.cookie, BROWSER_ACCESS_COOKIE);
  const allowed = Boolean(secret && verifyBrowserAccessTicket(token, secret));
  reply.header('Cache-Control', 'no-store').header('Pragma', 'no-cache');
  if (!allowed) return reply.code(401).send();
  return reply.code(204).send();
});

app.get<{ Params: { id: string } }>('/api/search/jobs/:id', {
  config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
}, async (request, reply) => {
  const job = jobStore.get(request.params.id);
  if (!job) return reply.code(404).send({ error: 'Задача поиска не найдена или устарела.', code: 'job_not_found' });
  return reply.send(job);
});

app.post<{ Params: { id: string } }>('/api/search/jobs/:id/continue', {
  config: { rateLimit: { max: 12, timeWindow: '1 minute' } },
}, async (request, reply) => {
  const id = request.params.id;
  const job = jobStore.get(id);
  if (!job) return reply.code(404).send({ error: 'Задача поиска не найдена или устарела.', code: 'job_not_found' });
  if (job.status !== 'succeeded') {
    return reply.code(409).send({ error: 'Сначала дождитесь завершения текущего этапа поиска.', code: 'job_not_ready_to_resume' });
  }
  if (!jobStore.canResume(id)) {
    return reply.code(409).send({
      error: 'У этой задачи нет активной проверки человека. Запустите новый поиск, чтобы получить свежий сеанс.',
      code: 'browser_handoff_not_available',
    });
  }
  const originalRequest = jobStore.getRequest(id);
  if (!originalRequest) {
    return reply.code(410).send({ error: 'Исходный запрос поиска больше не сохранён. Запустите новый поиск.', code: 'job_request_expired' });
  }
  const requestId = request.id;
  const startedAt = Date.now();
  const trace = createSearchTrace(requestId, job.id);
  app.log.info({ event: 'search.job.started', jobId: job.id, traceId: job.id, requestId, mode: job.mode, resumed: true }, 'search.job.started');
  void runSearchJob(jobStore, id, async (signal, setStage) =>
    pipeline.execute(originalRequest, signal, setStage, job.id, trace), true)
    .then(() => logSearchJobTerminal(job.id, requestId, startedAt));
  return reply.code(202).send({
    jobId: id,
    traceId: id,
    requestId,
    mode: job.mode,
    status: 'running',
    pollPath: `/api/search/jobs/${id}`,
  });
});

app.delete<{ Params: { id: string } }>('/api/search/jobs/:id', {
  config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
}, async (request, reply) => {
  const job = jobStore.get(request.params.id);
  if (!job) return reply.code(404).send({ error: 'Задача поиска не найдена или устарела.', code: 'job_not_found' });
  jobStore.cancel(job.id);
  return reply.code(202).send(jobStore.get(job.id));
});

app.post<{ Body: { items?: unknown; sources?: unknown; inStockOnly?: unknown } }>('/api/basket/compare', {
  config: { rateLimit: { max: 6, timeWindow: '1 minute' } },
}, async (request, reply) => {
  const { items, sources, inStockOnly } = request.body ?? {};
  if (!Array.isArray(items) || items.length < 2 || items.length > 15 || items.some((item) => typeof item !== 'string' || item.trim().length < 2 || item.length > 200)) {
    return reply.code(400).send({ error: 'Для сравнения добавьте от 2 до 15 товаров. Название каждого — от 2 до 200 символов.', code: 'invalid_items' });
  }
  const normalizedItems = (items as string[]).map((item) => item.trim());
  const itemKeys = normalizedItems.map((item) => item.toLocaleLowerCase('ru-RU'));
  if (new Set(itemKeys).size !== itemKeys.length) {
    return reply.code(400).send({
      error: 'Сравнение корзины пока принимает только разные позиции: upstream не поддерживает количество товара. Укажите каждую позицию один раз.',
      code: 'duplicate_items',
    });
  }
  if (sources !== undefined && (!Array.isArray(sources) || sources.some((source) => typeof source !== 'string' || source.length > 80))) {
    return reply.code(400).send({ error: 'Некорректный список магазинов.', code: 'invalid_sources' });
  }
  const releaseSearch = await acquireGuestSearchPermit(request, reply);
  if (!releaseSearch) return;
  try {
    const payload = await marketplace.callTool('compare_basket', {
      items: normalizedItems,
      per_source_limit: 5,
      ...(Array.isArray(sources) && sources.length ? { sources } : {}),
      in_stock_only: inStockOnly === true,
      sort_by: 'price',
    }, 150_000);
    return reply.send({ checkedAt: new Date().toISOString(), result: payload });
  } catch (error) {
    if (error instanceof McpBusyError) {
      return reply.code(503).send({
        error: 'Сервис сравнения сейчас перегружен. Попробуйте ещё раз через минуту.',
        code: 'search_busy',
      });
    }
    if (error instanceof McpCallError) {
      const status = error.kind === 'timeout' ? 504 : error.kind === 'transport_down' ? 503 : 502;
      request.log.warn(safeErrorFields(error), 'Marketplace basket comparison failed');
      return reply.code(status).send({
        error: error.message,
        code: publicErrorCode(error.code),
        reasonCode: reasonCodeFor(error.code),
      });
    }
    request.log.warn(safeErrorFields(error), 'Marketplace basket comparison failed');
    return reply.code(marketplace.configured ? 502 : 503).send({
      error: marketplace.configured ? 'Не удалось сравнить корзину. Часть магазинов может быть недоступна; попробуйте ещё раз.' : 'MCP-поиск не настроен. Сравнение корзины доступно после подключения ru-marketplace-mcp.',
      code: marketplace.configured ? 'marketplace_unavailable' : 'mcp_not_configured',
    });
  } finally {
    releaseSearch();
  }
});

if (existsSync(webDist)) {
  app.setNotFoundHandler((request, reply) => {
    if (request.method === 'GET' && !request.url.startsWith('/api/') && request.url !== '/healthz') return reply.sendFile('index.html');
    return reply.code(404).send({ error: 'Not found' });
  });
}

const port = Number(process.env.API_PORT ?? 3001);
try {
  await app.listen({ port, host: process.env.API_HOST ?? '0.0.0.0' });
} catch (error) {
  app.log.error(safeErrorFields(error));
  process.exit(1);
}

const shutdown = async () => {
  await app.close();
  await marketplace.close();
  await pool?.end().catch(() => undefined);
  if (redis?.isOpen) await redis.quit().catch(() => undefined);
  process.exit(0);
};
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
