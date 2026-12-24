import test from 'node:test';
import assert from 'node:assert/strict';
import { diagnosticNormalizedTitle, diagnosticSource, diagnosticTitle } from '../src/search/diagnostics.ts';

test('diagnostic source names are restricted to safe canonical tokens', () => {
  assert.equal(diagnosticSource('Yandex_Market'), 'yandex_market');
  assert.equal(diagnosticSource('regard'), 'regard');
  assert.equal(diagnosticSource('seller@example.invalid'), 'unknown');
  assert.equal(diagnosticSource('Регард / персональные данные'), 'unknown');
  assert.equal(diagnosticSource(''), 'unknown');
  assert.equal(diagnosticSource('ghp_0123456789ABCDEFGHIJKLMN'), 'unknown');
  assert.equal(diagnosticSource('session_id_private_value'), 'unknown');
  assert.equal(diagnosticSource('yandex_market'), 'yandex_market');
});

test('diagnostic titles are normalized, bounded, and scrub common personal or secret fragments', () => {
  const title = 'Sneakers  \u00a0 Nike Air Max 90; mail jane@example.invalid; phone +1 555 123 4567; API key=secret-value https://shop.invalid/item';
  const safe = diagnosticTitle(title);
  assert.equal(safe?.includes('jane@example.invalid'), false);
  assert.equal(safe?.includes('555 123 4567'), false);
  assert.equal(safe?.includes('secret-value'), false);
  assert.equal(safe?.includes('https://shop.invalid'), false);
  assert.match(safe ?? '', /\[redacted-email\]/u);
  assert.match(safe ?? '', /\[redacted-phone\]/u);
  assert.match(safe ?? '', /\[redacted-secret\]/u);
  const credentialTitle = [
    'Authorization: Bearer bearer-token-value',
    'token="json-token-value"',
    'sk_live_1234567890abcdefghijklm',
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature-segment-value',
    '-----BEGIN PRIVATE KEY-----private-key-material-----END PRIVATE KEY-----',
    'opaque_identifier_that_is_long_enough_to_be_secret_1234567890',
    'listing_id=private-listing-42',
    'AKIA1234567890ABCDEF',
    'seller: Alice Example; rest of item',
    'session_id=short-session-secret',
    'cookie=session=private-cookie-secret; csrf=private-csrf-value',
  ].join(' ');
  const credentialSafe = diagnosticTitle(credentialTitle) ?? '';
  for (const sensitive of ['bearer-token-value', 'json-token-value', 'sk_live_1234567890abcdefghijklm', 'eyJhbGciOiJIUzI1NiJ9', 'signature-segment-value', 'private-key-material', 'opaque_identifier_that_is_long_enough_to_be_secret_1234567890', 'private-listing-42', 'AKIA1234567890ABCDEF', 'Alice Example', 'short-session-secret', 'private-cookie-secret', 'private-csrf-value']) {
    assert.equal(credentialSafe.includes(sensitive), false, `masked diagnostics must not retain ${sensitive}`);
  }
  assert.equal(safe?.includes('Nike Air Max 90'), true);
  assert.equal(diagnosticNormalizedTitle(title)?.startsWith('sneakers nike air max 90'), true);
  assert.equal(diagnosticTitle('Sneaker '.repeat(100))?.length, 180);
});
