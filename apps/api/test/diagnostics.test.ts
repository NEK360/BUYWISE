import test from 'node:test';
import assert from 'node:assert/strict';
import { diagnosticSource } from '../src/search/diagnostics.ts';

test('diagnostic sources keep only registered canonical IDs and resolve known aliases', () => {
  assert.equal(diagnosticSource('Yandex_Market'), 'yandex_market');
  assert.equal(diagnosticSource('regard'), 'regard');
  assert.equal(diagnosticSource('  regard  '), 'regard');
  assert.equal(diagnosticSource('wb'), 'wildberries');
  assert.equal(diagnosticSource('yandex'), 'yandex_market');
  assert.equal(diagnosticSource('seller@example.invalid'), 'unknown_source');
  assert.equal(diagnosticSource('fixture-shop-not-registered'), 'unknown_source');
  assert.equal(diagnosticSource('Регард / персональные данные'), 'unknown_source');
  assert.equal(diagnosticSource(''), 'unknown_source');
});

test('diagnostic sources reject secret-shaped values and control characters without retaining fragments', () => {
  const suspicious = [
    'ghp_abcdefghijklmnopqrstuvwxyz0123456789',
    'api_secret',
    'secret_token',
    'a'.repeat(32),
    'AKIAIOSFODNN7EXAMPLE',
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signaturetoken12345',
    'unknown-source-name',
    'regard\n',
    'regard\u0000x',
  ];
  for (const value of suspicious) assert.equal(diagnosticSource(value), 'unknown_source', value);
});
