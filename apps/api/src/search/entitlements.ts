export type FeatureEntitlement = 'photo_search' | 'link_search';

export interface VerifiedPrincipal {
  /** Stable subject from a future trusted identity provider, never client supplied. */
  subject: string;
  entitlements: ReadonlySet<FeatureEntitlement>;
}

export interface EntitlementResolver {
  resolve(headers: Readonly<Record<string, string | string[] | undefined>>): Promise<VerifiedPrincipal | null>;
}

export interface FeatureAccessInfo {
  available: boolean;
  requiresSubscription: boolean;
  purchaseAvailable: boolean;
  reason: 'free' | 'entitled' | 'subscription_required' | 'entitlements_not_configured';
}

/**
 * BUYWISE remains free during the product-testing period. There is no billing
 * provider or verified subscription identity in the app, so supported search
 * modes must not silently become paywalled by a date-based feature flag.
 */
export async function canAccessFeature(
  feature: FeatureEntitlement,
  _headers: Readonly<Record<string, string | string[] | undefined>>,
  _resolver?: EntitlementResolver,
  _now = Date.now(),
): Promise<boolean> {
  return feature === 'photo_search' || feature === 'link_search';
}

export function featureAccessInfo(_feature: FeatureEntitlement): FeatureAccessInfo {
  return {
    available: true,
    requiresSubscription: false,
    purchaseAvailable: false,
    reason: 'free',
  };
}

export function featureAccessSnapshot() {
  return {
    features: {
      photo_search: featureAccessInfo('photo_search'),
      link_search: featureAccessInfo('link_search'),
    },
  } as const;
}
