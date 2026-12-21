import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { API_BASE_URL, apiUrl } from '../src/api.ts';

test('uses same-origin routes by default for Vite proxy and production reverse-proxy deployments', () => {
  assert.equal(API_BASE_URL, '');
  assert.equal(apiUrl('/api/status'), '/api/status');
  assert.equal(apiUrl('api/search'), '/api/search');
});

test('mobile breakpoints and static-app rules exist without caching API responses', async () => {
  const css = await readFile(new URL('../src/style.css', import.meta.url), 'utf8');
  const worker = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8');
  assert.match(css, /@media\s*\(max-width:\s*650px\)/);
  assert.match(css, /@media\s*\(max-width:\s*900px\)/);
  assert.match(worker, /url\.pathname\.startsWith\('\/api\/'\)/);
  assert.match(worker, /url\.pathname === '\/healthz'/);
});
