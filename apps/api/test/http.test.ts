import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

/**
 * Stage 4 HTTP regression: the mobile client always sends
 * `Content-Type: application/json` — including the body-less
 * DELETE /api/search/jobs/:id cancel. Fastify's default JSON parser rejects
 * an empty body with FST_ERR_CTP_EMPTY_JSON_BODY (400) before the route
 * runs, which silently broke server-side job cancellation from the app
 * (found live against the stub harness, 2026-12-22).
 */

const apiDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');

async function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const address = srv.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      srv.close(() => resolvePort(port));
    });
  });
}

async function startTestServer(options: { enforceGuestDailyQuota?: boolean } = {}): Promise<{ base: string; stop: () => Promise<void> }> {
  const port = await freePort();
  const child: ChildProcess = spawn(
    process.execPath,
    ['--import', 'tsx', 'src/index.ts'],
    {
      cwd: apiDir,
      env: {
        ...process.env,
        API_PORT: String(port),
        LOG_LEVEL: 'silent',
        BUYWISE_TEST_DISABLE_GUEST_DAILY_QUOTA: options.enforceGuestDailyQuota ? 'false' : 'true',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 30_000;
  let lastError: unknown = null;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) break;
    try {
      const res = await fetch(`${base}/healthz`);
      if (res.ok) {
        return {
          base,
          stop: async () => {
            child.kill('SIGTERM');
            await new Promise<void>((done) => {
              if (child.exitCode !== null) return done();
              child.once('exit', () => done());
              setTimeout(() => { child.kill('SIGKILL'); done(); }, 3_000).unref();
            });
          },
        };
      }
    } catch (error) {
      lastError = error;
    }
    await new Promise((done) => setTimeout(done, 250));
  }
  child.kill('SIGKILL');
  throw new Error(`test API did not become healthy: ${String(lastError)}`);
}

test('DELETE job cancel with JSON content-type and no body reaches the handler', async () => {
  const { base, stop } = await startTestServer();
  try {
    // Exact shape the mobile client sends: Content-Type set, no body.
    // Before the fix this was 400 FST_ERR_CTP_EMPTY_JSON_BODY; the handler
    // must now answer 404 job_not_found for an unknown id.
    const res = await fetch(`${base}/api/search/jobs/00000000-0000-4000-8000-000000000000`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
    });
    const body = (await res.json()) as { code?: string };
    assert.equal(res.status, 404);
    assert.equal(body.code, 'job_not_found');

    // Empty-body POST must also reach the route (route-level validation),
    // not die in the content-type parser.
    const post = await fetch(`${base}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    assert.equal(post.status, 400);
    const postBody = (await post.json()) as { code?: string };
    assert.notEqual(postBody.code, 'FST_ERR_CTP_EMPTY_JSON_BODY');

    // UTF-8 BOM (Windows PowerShell 5.1 Out-File/Set-Content emit one) must
    // not break parsing: BOM + valid JSON reaches the handler, which here
    // answers 503 mcp_not_configured (no MCP in the test env) — proof the
    // body was parsed, not rejected by the JSON layer.
    const bom = await fetch(`${base}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '\uFEFF' + JSON.stringify({ query: 'наушники' }),
    });
    assert.equal(bom.status, 503);
    const bomBody = (await bom.json()) as { code?: string };
    assert.equal(bomBody.code, 'mcp_not_configured');

    // Malformed JSON still fails fast with 400 at the parser layer.
    const bad = await fetch(`${base}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not json',
    });
    assert.equal(bad.status, 400);
  } finally {
    await stop();
  }
});

test('photo and link search remain free, without a hidden expiry date', async () => {
  const { base, stop } = await startTestServer();
  try {
    const accessResponse = await fetch(`${base}/api/features`);
    assert.equal(accessResponse.status, 200);
    const access = await accessResponse.json() as {
      features: {
        photo_search: { available: boolean; requiresSubscription: boolean; purchaseAvailable: boolean; reason: string; testing?: boolean; availableUntil?: string | null };
        link_search: { available: boolean; requiresSubscription: boolean; purchaseAvailable: boolean; reason: string };
      };
    };
    assert.deepEqual(access.features.photo_search, {
      available: true,
      requiresSubscription: false,
      purchaseAvailable: false,
      reason: 'free',
    });
    assert.deepEqual(access.features.link_search, { available: true, requiresSubscription: false, purchaseAvailable: false, reason: 'free' });

    // No premium header is needed during the explicit public test window.
    // Malformed image bytes are rejected by image validation, not subscription gating.
    const photo = await fetch(`${base}/api/search/photo`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ imageBase64: 'aW1hZ2U=', imageMimeType: 'image/jpeg' }),
    });
    assert.equal(photo.status, 400);
    assert.equal((await photo.json() as { code?: string }).code, 'invalid_image');

    // The request reaches image validation without being blocked by subscription access.
    const photoJob = await fetch(`${base}/api/search/jobs`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'photo', imageBase64: 'aW1hZ2U=', imageMimeType: 'image/jpeg' }),
    });
    assert.equal(photoJob.status, 400);
    assert.equal((await photoJob.json() as { code?: string }).code, 'invalid_image');

    // A supported marketplace URL reaches the ordinary free route; with no
    // MCP configured, its expected failure is infrastructure availability.
    const link = await fetch(`${base}/api/search/link`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: 'https://www.wildberries.ru/catalog/123/detail.aspx' }),
    });
    assert.equal(link.status, 503);
    assert.equal((await link.json() as { code?: string }).code, 'mcp_not_configured');
  } finally {
    await stop();
  }
});


test('guest daily search limit is shared across text and link search routes', async () => {
  const { base, stop } = await startTestServer({ enforceGuestDailyQuota: true });
  try {
    for (let index = 0; index < 10; index += 1) {
      const isLink = index % 2 === 1;
      const response = await fetch(`${base}${isLink ? '/api/search/link' : '/api/search'}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(isLink
          ? { url: 'https://www.wildberries.ru/catalog/123/detail.aspx' }
          : { query: 'iphone' }),
      });
      assert.equal(response.status, 503, `valid request ${index + 1} should reach the unconfigured MCP service`);
      assert.equal((await response.json() as { code?: string }).code, 'mcp_not_configured');
    }

    const blocked = await fetch(`${base}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'iphone' }),
    });
    assert.equal(blocked.status, 429);
    const body = await blocked.json() as { code?: string; limit?: number; retryAfterSeconds?: number };
    assert.equal(body.code, 'guest_daily_search_limit');
    assert.equal(body.limit, 10);
    assert.ok(typeof body.retryAfterSeconds === 'number' && body.retryAfterSeconds > 0);
    assert.ok(Number(blocked.headers.get('retry-after')) > 0);
  } finally {
    await stop();
  }
});

test('validation errors carry stable codes next to the message (Stage 6)', async () => {
  const { base, stop } = await startTestServer();
  try {
    const search = await fetch(`${base}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'x' }),
    });
    assert.equal(search.status, 400);
    const searchBody = (await search.json()) as { error?: string; code?: string };
    assert.equal(searchBody.code, 'invalid_query');
    assert.ok(searchBody.error);

    const basket = await fetch(`${base}/api/basket/compare`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: ['только один товар'] }),
    });
    assert.equal(basket.status, 400);
    const basketBody = (await basket.json()) as { error?: string; code?: string };
    assert.equal(basketBody.code, 'invalid_items');
    assert.ok(basketBody.error);

    const duplicateBasket = await fetch(`${base}/api/basket/compare`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: ['Молоко 1 л', ' молоко 1 л '] }),
    });
    assert.equal(duplicateBasket.status, 400);
    const duplicateBody = (await duplicateBasket.json()) as { error?: string; code?: string };
    assert.equal(duplicateBody.code, 'duplicate_items');
    assert.match(duplicateBody.error ?? '', /upstream не поддерживает количество товара/i);
  } finally {
    await stop();
  }
});
