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
  const synthetic = {
    bearer: ['bearer', '-', 'token', '-', 'value'].join(''),
    jsonToken: ['json', '-', 'token', '-', 'value'].join(''),
    stripeToken: ['sk', '_', 'live', '_', '1234567890', 'abcdefghijklm'].join(''),
    jwtHeader: ['eyJhbGci', 'OiJIUzI1NiJ9'].join(''),
    jwtPayload: ['eyJzdWIi', 'OiIxMjM0NTY3ODkwIn0'].join(''),
    jwtSignature: ['signature', 'segment', 'value'].join('-'),
    privateKey: ['-----BEGIN ', 'PRIVATE KEY', '-----', 'private', '-', 'key', '-', 'material', '-----END ', 'PRIVATE KEY', '-----'].join(''),
    opaqueId: ['opaque_identifier_', 'that_is_long_', 'enough_to_be_', 'secret_1234567890'].join(''),
    listingId: ['private-', 'listing-', '42'].join(''),
    awsKey: ['AK', 'IA', '123456', '7890', 'ABCDEF'].join(''),
    seller: ['Alice', 'Example'].join(' '),
    sessionId: ['short-', 'session-', 'secret'].join(''),
    cookie: ['private-', 'cookie-', 'secret'].join(''),
    csrf: ['private-', 'csrf-', 'value'].join(''),
    apiKey: ['api', '_', 'key=', 'secret', '-', 'value'].join(''),
  };
  assert.equal(synthetic.stripeToken.length, 31, 'runtime fixture has a complete Stripe-shaped token');
  assert.equal(synthetic.jwtHeader.length > 10 && synthetic.jwtPayload.length > 10 && synthetic.jwtSignature.length > 10, true);
  assert.equal(synthetic.awsKey.length, 20, 'runtime fixture has a complete AWS-shaped access key');
  const credentialTitle = [
    `Authorization: Bearer ${synthetic.bearer}`,
    `token="${synthetic.jsonToken}"`,
    synthetic.stripeToken,
    [synthetic.jwtHeader, synthetic.jwtPayload, synthetic.jwtSignature].join('.'),
    synthetic.privateKey,
    synthetic.opaqueId,
    `listing_id=${synthetic.listingId}`,
    synthetic.awsKey,
    `seller: ${synthetic.seller}; rest of item`,
    `session_id=${synthetic.sessionId}`,
    `cookie=session=${synthetic.cookie}; csrf=${synthetic.csrf}`,
    synthetic.apiKey,
  ].join(' ');
  const credentialSafe = diagnosticTitle(credentialTitle) ?? '';
  for (const sensitive of Object.values(synthetic).concat([synthetic.jwtHeader, synthetic.jwtPayload, synthetic.jwtSignature])) {
    assert.equal(credentialSafe.includes(sensitive), false, 'masked diagnostics must not retain any runtime-generated sensitive value');
  }
  assert.equal(safe?.includes('Nike Air Max 90'), true);
  assert.equal(diagnosticNormalizedTitle(title)?.startsWith('sneakers nike air max 90'), true);
  assert.equal(diagnosticTitle('Sneaker '.repeat(100))?.length, 180);
});
