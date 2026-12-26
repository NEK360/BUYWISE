export type FeatureEntitlement = 'photo_search' | 'link_search';

export interface FeatureAccessInfo {
  available: boolean;
  requiresSubscription: boolean;
  purchaseAvailable: boolean;
  reason: 'free' | 'provider_not_configured';
}

/**
 * Photo search is a free feature. Availability is separate from entitlement:
 * the API advertises it only while a vision provider is configured, so clients
 * never invite a user to upload an image that the server cannot process.
 */
export function featureAccessInfo(feature: FeatureEntitlement, photoProviderConfigured = false): FeatureAccessInfo {
  if (feature === 'link_search') {
    return { available: true, requiresSubscription: false, purchaseAvailable: false, reason: 'free' };
  }
  return {
    available: photoProviderConfigured === true,
    requiresSubscription: false,
    purchaseAvailable: false,
    reason: photoProviderConfigured ? 'free' : 'provider_not_configured',
  };
}

export function featureAccessSnapshot(photoProviderConfigured = false) {
  return {
    features: {
      photo_search: featureAccessInfo('photo_search', photoProviderConfigured),
      link_search: featureAccessInfo('link_search'),
    },
  } as const;
}
