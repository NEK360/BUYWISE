import test from 'node:test';
import assert from 'node:assert/strict';
import { canAccessFeature, featureAccessSnapshot, type EntitlementResolver } from '../src/search/entitlements.ts';

async function withExpiry<T>(expiry: string, run: () => Promise<T>): Promise<T> {
  const previous = process.env.BUYWISE_PUBLIC_PHOTO_SEARCH_TEST_UNTIL;
  process.env.BUYWISE_PUBLIC_PHOTO_SEARCH_TEST_UNTIL = expiry;
  try { return await run(); }
  finally {
    if (previous === undefined) delete process.env.BUYWISE_PUBLIC_PHOTO_SEARCH_TEST_UNTIL;
    else process.env.BUYWISE_PUBLIC_PHOTO_SEARCH_TEST_UNTIL = previous;
  }
}

test('photo_search is temporarily public during the explicit test window', async () => {
  await withExpiry('2027-01-09T00:00:00.000Z', async () => {
    const beforeExpiry = Date.parse('2027-01-08T23:59:59.000Z');
    assert.equal(await canAccessFeature('photo_search', {}, undefined, beforeExpiry), true);
    assert.deepEqual(featureAccessSnapshot(beforeExpiry).features.photo_search, {
      available: true,
      requiresSubscription: false,
      purchaseAvailable: false,
      reason: 'free',
      testing: true,
      availableUntil: '2027-01-09T00:00:00.000Z',
    });
  });
});

test('photo_search fails closed after the public test window and for invalid expiry', async () => {
  await withExpiry('2027-01-09T00:00:00.000Z', async () => {
    const afterExpiry = Date.parse('2027-01-09T00:00:00.000Z');
    assert.equal(await canAccessFeature('photo_search', { 'x-buywise-premium': 'true' }, undefined, afterExpiry), false);
    assert.equal(featureAccessSnapshot(afterExpiry).features.photo_search.available, false);
    assert.equal(featureAccessSnapshot(afterExpiry).features.photo_search.purchaseAvailable, false);
  });
  await withExpiry('not-a-date', async () => {
    assert.equal(await canAccessFeature('photo_search', {}), false);
    assert.equal(featureAccessSnapshot().features.photo_search.available, false);
  });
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

test('only a trusted resolver can grant photo_search after testing ends', async () => {
  await withExpiry('2020-01-01T00:00:00.000Z', async () => {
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
});
