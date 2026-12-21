import Fastify from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { Pool } from 'pg';
import { createClient } from 'redis';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { MarketplaceClient } from './mcp.js';
import { collectOffers, filterOffers, findField, normalizeOffer, promoteComparableOffer, type JsonObject } from './offers.js';
import { parseIntent } from './intent.js';

const app = Fastify({
  logger: {
    level: process.env.LOG_LEVEL ?? 'info',
    redact: ['req.headers.authorization', 'req.headers.cookie'],
  },
  bodyLimit: 32 * 1024,
  trustProxy: process.env.TRUST_PROXY?.split(',').map((entry) => entry.trim()).filter(Boolean) ?? false,
});
const marketplace = new MarketplaceClient();
const pool = process.env.DATABASE_URL ? new Pool({ connectionString: process.env.DATABASE_URL, max: 5, connectionTimeoutMillis: 3_000 }) : null;
const redis = process.env.REDIS_URL ? createClient({ url: process.env.REDIS_URL, socket: { connectTimeout: 3_000, reconnectStrategy: false } }) : null;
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
await app.register(cors, { origin: origins.length ? origins : false, credentials: false, methods: ['GET', 'POST', 'OPTIONS'] });
await app.register(rateLimit, { global: false });
if (existsSync(webDist)) {
  await app.register(fastifyStatic, { root: webDist, prefix: '/', wildcard: false, decorateReply: true });
}

app.get('/healthz', async () => ({ status: 'ok', service: 'buywise-api' }));

app.get('/api/status', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (_request, reply) => {
  const databaseCheck: Promise<'ready' | 'unavailable' | 'not_configured'> = pool
    ? pool.query('SELECT 1').then(() => 'ready' as const).catch(() => 'unavailable' as const)
    : Promise.resolve('not_configured');
  const cacheCheck: Promise<'ready' | 'unavailable' | 'not_configured'> = redis
    ? (async () => {
      try {
        if (!redis.isOpen) await redis.connect();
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
  const requiredReady = mcp === 'ready' && (!pool || database === 'ready') && (!redis || cache === 'ready');
  return reply.code(requiredReady ? 200 : 503).send({
    status: requiredReady ? 'ready' : 'degraded',
    services: { api: 'ready', postgres: database, redis: cache, mcp },
    mcpTools: mcpTools?.length ?? null,
    checkedAt: new Date().toISOString(),
  });
});

app.post<{ Body: { query?: unknown; sources?: unknown; inStockOnly?: unknown } }>('/api/search', {
  config: { rateLimit: { max: 12, timeWindow: '1 minute' } },
}, async (request, reply) => {
  const { query, sources, inStockOnly } = request.body ?? {};
  if (typeof query !== 'string' || query.trim().length < 2 || query.length > 300) {
    return reply.code(400).send({ error: 'Введите запрос длиной от 2 до 300 символов.' });
  }
  if (sources !== undefined && (!Array.isArray(sources) || sources.some((source) => typeof source !== 'string' || source.length > 80))) {
    return reply.code(400).send({ error: 'Некорректный список магазинов.' });
  }
  if (inStockOnly !== undefined && typeof inStockOnly !== 'boolean') return reply.code(400).send({ error: 'Некорректный фильтр наличия.' });
  const intent = parseIntent(query);
  try {
    const payload = await marketplace.callTool('compare_prices', {
      query: intent.searchQuery,
      per_source_limit: 5,
      ...(sources?.length ? { sources } : {}),
      in_stock_only: inStockOnly === true,
      sort_by: 'price',
    }, 100_000);
    const offers = filterOffers(collectOffers(payload), intent.maxPriceRub, intent.preferredBrands);
    const response = payload as JsonObject;
    const rawCheapestComparable = normalizeOffer(findField(payload, 'cheapest_comparable'));
    const candidate = rawCheapestComparable
      ? filterOffers([rawCheapestComparable], intent.maxPriceRub, intent.preferredBrands)[0] ?? null
      : null;
    const cheapestComparable = candidate ? { ...candidate, comparable: true } : null;
    const rankedOffers = promoteComparableOffer(offers, candidate);
    const sourceOutcomes = findField(payload, 'source_outcomes') ?? [];
    return reply.send({
      query: intent.query,
      intent: { maxPriceRub: intent.maxPriceRub, preferredBrands: intent.preferredBrands },
      offers: rankedOffers,
      sourceOutcomes,
      cheapestComparable,
      complete: findField(payload, 'complete') === true,
      totalOffers: rankedOffers.length,
      warnings: Array.isArray(response.warnings) ? response.warnings : [],
      checkedAt: new Date().toISOString(),
    });
  } catch (error) {
    request.log.warn({ err: error }, 'Marketplace search failed');
    const configured = marketplace.configured;
    return reply.code(configured ? 502 : 503).send({
      error: configured ? 'Не удалось получить ответ от сервиса сравнения. Попробуйте ещё раз позже.' : 'MCP-поиск не настроен. Добавьте конфигурацию ru-marketplace-mcp для получения реальных цен.',
      code: configured ? 'marketplace_unavailable' : 'mcp_not_configured',
    });
  }
});

app.post<{ Body: { items?: unknown; sources?: unknown; inStockOnly?: unknown } }>('/api/basket/compare', {
  config: { rateLimit: { max: 6, timeWindow: '1 minute' } },
}, async (request, reply) => {
  const { items, sources, inStockOnly } = request.body ?? {};
  if (!Array.isArray(items) || items.length < 2 || items.length > 15 || items.some((item) => typeof item !== 'string' || item.trim().length < 2 || item.length > 200)) {
    return reply.code(400).send({ error: 'Для сравнения добавьте от 2 до 15 товаров. Название каждого — от 2 до 200 символов.' });
  }
  if (sources !== undefined && (!Array.isArray(sources) || sources.some((source) => typeof source !== 'string' || source.length > 80))) {
    return reply.code(400).send({ error: 'Некорректный список магазинов.' });
  }
  try {
    const payload = await marketplace.callTool('compare_basket', {
      items: items.map((item) => (item as string).trim()),
      per_source_limit: 5,
      ...(Array.isArray(sources) && sources.length ? { sources } : {}),
      in_stock_only: inStockOnly === true,
      sort_by: 'price',
    }, 150_000);
    return reply.send({ checkedAt: new Date().toISOString(), result: payload });
  } catch (error) {
    request.log.warn({ err: error }, 'Marketplace basket comparison failed');
    return reply.code(marketplace.configured ? 502 : 503).send({
      error: marketplace.configured ? 'Не удалось сравнить корзину. Часть магазинов может быть недоступна; попробуйте ещё раз.' : 'MCP-поиск не настроен. Сравнение корзины доступно после подключения ru-marketplace-mcp.',
      code: marketplace.configured ? 'marketplace_unavailable' : 'mcp_not_configured',
    });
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
  await app.listen({ port, host: '0.0.0.0' });
} catch (error) {
  app.log.error(error);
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
