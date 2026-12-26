import test from 'node:test';
import assert from 'node:assert/strict';
import { diagnosticSource } from '../src/search/diagnostics.ts';

function syntheticMarker(...parts: string[]): string { return parts.join(''); }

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
    syntheticMarker("ghp_abcd", "efghijkl", "mnopqrst", "uvwxyz01", "23456789"),
    syntheticMarker("api_secr", "et"),
    syntheticMarker("secret_t", "oken"),
    syntheticMarker("a").repeat(32),
    syntheticMarker("AKIAIOSF", "ODNN7EXA", "MPLE"),
    syntheticMarker("eyJhbGci", "OiJIUzI1", "NiJ9.eyJ", "zdWIiOiI", "xMjM0NTY", "3ODkwIn0", ".signatu", "retoken1", "2345"),
    syntheticMarker("unknown-", "source-n", "ame"),
    syntheticMarker("regard\n"),
    syntheticMarker("regard\u0000x"),
  ];
  for (const value of suspicious) assert.equal(diagnosticSource(value), 'unknown_source', value);
});
