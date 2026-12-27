import test from 'node:test';
import assert from 'node:assert/strict';
import { searchFailureMessage } from '../src/api';

test('search failures never surface raw browser or abort text', () => {
  assert.match(searchFailureMessage(new DOMException('Request timed out', 'TimeoutError')), /не ответил вовремя/);
  assert.match(searchFailureMessage(new TypeError('Failed to fetch')), /Нет связи/);
  assert.equal(searchFailureMessage(new Error('Текст ошибки API')), 'Текст ошибки API');
});
