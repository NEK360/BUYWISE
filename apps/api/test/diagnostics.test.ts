import test from 'node:test';
import assert from 'node:assert/strict';
import { diagnosticSource } from '../src/search/diagnostics.ts';

test('diagnostic source names are restricted to safe canonical tokens', () => {
  assert.equal(diagnosticSource('Yandex_Market'), 'yandex_market');
  assert.equal(diagnosticSource('regard'), 'regard');
  assert.equal(diagnosticSource('seller@example.invalid'), 'unknown');
  assert.equal(diagnosticSource('Регард / персональные данные'), 'unknown');
  assert.equal(diagnosticSource(''), 'unknown');
});
