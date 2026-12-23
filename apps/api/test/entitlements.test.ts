import test from 'node:test';
import assert from 'node:assert/strict';
import { canAccessFeature, featureAccessSnapshot, type EntitlementResolver } from '../src/search/entitlements.ts';

test('photo_search fails closed without a trusted entitlement resolver', async () => {
  assert.equal(await canAccessFeature('photo_search', { 'x-buywise-premium': 'true' }), false);
  assert.equal(featureAccessSnapshot().features.photo_search.available, false);
  assert.equal(featureAccessSnapshot().features.photo_search.purchaseAvailable, false);
});

test('link_search stays free and does not depend on subscription availability', async () => {
  assert.equal(await canAccessFeature('link_search', {}), true);
  assert.deepEqual(featureAccessSnapshot().features.link_search, {
    available: true,
    requiresSubscription: false,
    purchaseAvailable: false,
    reason: 'free',
  });
});

test('only a trusted resolver can grant photo_search entitlement', async () => {
  const headers = { authorization: 'Bearer opaque-token' };
  let received: unknown;
  const resolver: EntitlementResolver = {
    async resolve(input) {
      received = input;
      return { subject: 'verified-subject', entitlements: new Set(['photo_search']) };
    },
  };
  assert.equal(await canAccessFeature('photo_search', headers, resolver), true);
  assert.equal(received, headers);
});
