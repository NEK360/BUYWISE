import test from 'node:test';
import assert from 'node:assert/strict';
import { apiTimeoutMs, searchFailureMessage } from '../src/api';

test('search failures never surface raw browser or abort text', () => {
  assert.match(searchFailureMessage(new DOMException('Request timed out', 'TimeoutError')), /не ответил вовремя/);
  assert.match(searchFailureMessage(new TypeError('Failed to fetch')), /Нет связи/);
  assert.equal(searchFailureMessage(new Error('Текст ошибки API')), 'Текст ошибки API');
});


test('asynchronous job creation and polling use short HTTP timeouts', () => {
  assert.equal(apiTimeoutMs('/api/search/jobs'), 10_000);
  assert.equal(apiTimeoutMs('/api/search/jobs/abc-123'), 10_000);
  assert.equal(apiTimeoutMs('/api/search/jobs/abc-123/browser-access'), 10_000);
});

test('legacy synchronous search timeout is not silently changed', () => {
  assert.equal(apiTimeoutMs('/api/search'), 175_000);
  assert.equal(apiTimeoutMs('/api/search/photo'), 175_000);
  assert.equal(apiTimeoutMs('/api/basket/compare'), 220_000);
});
