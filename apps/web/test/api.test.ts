import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { API_BASE_URL, apiTimeoutMs, apiUrl, joinApiUrl, normalizeApiBase, readApiJson } from '../src/api.ts';

test('keeps relative same-origin API routes when no public API base is configured', () => {
  assert.equal(API_BASE_URL, '');
  assert.equal(apiUrl('/api/status'), '/api/status');
  assert.equal(apiUrl('api/search'), '/api/search');
});

test('supports a separate API origin without leaking configuration secrets', () => {
  const base = normalizeApiBase('https://api.example.com');
  assert.equal(joinApiUrl('/api/search', base), 'https://api.example.com/api/search');
});

test('supports API reverse-proxied under the same host /api path without duplicating the prefix', () => {
  const base = normalizeApiBase('https://example.com/api');
  assert.equal(joinApiUrl('/api/status', base), 'https://example.com/api/status');
});

test('bounds requests so a missing or stalled API cannot leave the UI waiting forever', () => {
  assert.equal(apiTimeoutMs('/api/status'), 10_000);
  assert.equal(apiTimeoutMs('/api/search'), 175_000);
  assert.equal(apiTimeoutMs('/api/basket/compare'), 220_000);
});

test('turns non-JSON API failures into a clear unavailable-service message', async () => {
  await assert.rejects(readApiJson(new Response('<html>proxy unavailable</html>', { status: 502 }), 'BUYWISE API сейчас недоступен.'), /BUYWISE API сейчас недоступен/);
  assert.deepEqual(await readApiJson<{ ok: boolean }>(new Response('{"ok":true}', { status: 200 }), 'unavailable'), { ok: true });
});

test('rejects insecure, credential-bearing, or unsupported API URLs', () => {
  for (const value of [
    'http://api.example.com',
    'https://user:password@example.com',
    'https://example.com/api/v1',
    'https://example.com/?token=secret',
  ]) assert.throws(() => normalizeApiBase(value));
});

test('mobile breakpoints and static-app rules exist without caching API responses', async () => {
  const css = await readFile(new URL('../src/style.css', import.meta.url), 'utf8');
  const worker = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8');
  assert.match(css, /@media\s*\(max-width:\s*650px\)/);
  assert.match(css, /@media\s*\(max-width:\s*900px\)/);
  assert.match(worker, /url\.pathname\.startsWith\('\/api\/'\)/);
  assert.match(worker, /url\.pathname === '\/healthz'/);
});
