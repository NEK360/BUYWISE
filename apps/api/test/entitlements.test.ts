import test from 'node:test';
import assert from 'node:assert/strict';
import { featureAccessInfo, featureAccessSnapshot } from '../src/search/entitlements.ts';

test('photo search is free, but availability requires a configured vision provider', () => {
  assert.deepEqual(featureAccessSnapshot().features.photo_search, {
    available: false,
    requiresSubscription: false,
    purchaseAvailable: false,
    reason: 'provider_not_configured',
  });
  assert.deepEqual(featureAccessInfo('photo_search', true), {
    available: true,
    requiresSubscription: false,
    purchaseAvailable: false,
    reason: 'free',
  });
});

test('link search remains available for free', () => {
  assert.deepEqual(featureAccessSnapshot().features.link_search, {
    available: true,
    requiresSubscription: false,
    purchaseAvailable: false,
    reason: 'free',
  });
});
