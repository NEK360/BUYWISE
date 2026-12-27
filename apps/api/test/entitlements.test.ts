import test from 'node:test';
import assert from 'node:assert/strict';
import { canAccessFeature, featureAccessSnapshot } from '../src/search/entitlements.ts';

test('photo and link search stay free regardless of old expiry configuration', async () => {
  const previous = process.env.BUYWISE_PUBLIC_PHOTO_SEARCH_TEST_UNTIL;
  try {
    for (const expiry of ['2020-01-01T00:00:00.000Z', 'not-a-date']) {
      process.env.BUYWISE_PUBLIC_PHOTO_SEARCH_TEST_UNTIL = expiry;
      assert.equal(await canAccessFeature('photo_search', {}, undefined, Date.parse('2030-01-01T00:00:00.000Z')), true);
      assert.equal(await canAccessFeature('link_search', {}, undefined, Date.parse('2030-01-01T00:00:00.000Z')), true);
    }
    assert.deepEqual(featureAccessSnapshot(), {
      features: {
        photo_search: { available: true, requiresSubscription: false, purchaseAvailable: false, reason: 'free' },
        link_search: { available: true, requiresSubscription: false, purchaseAvailable: false, reason: 'free' },
      },
    });
  } finally {
    if (previous === undefined) delete process.env.BUYWISE_PUBLIC_PHOTO_SEARCH_TEST_UNTIL;
    else process.env.BUYWISE_PUBLIC_PHOTO_SEARCH_TEST_UNTIL = previous;
  }
});
