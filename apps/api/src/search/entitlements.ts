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
 * There is no identity, subscription database, or payment provider in BUYWISE
 * yet. Keep this resolver absent in production: paid access fails closed.
 * A future verified identity/billing integration can be injected here; headers
 * like x-buywise-premium are deliberately never treated as proof.
 */
export async function canAccessFeature(
  feature: FeatureEntitlement,
  headers: Readonly<Record<string, string | string[] | undefined>>,
  resolver?: EntitlementResolver,
): Promise<boolean> {
  if (feature === 'link_search') return true;
  if (!resolver) return false;
  const principal = await resolver.resolve(headers);
  return principal?.entitlements.has(feature) === true;
}

export function featureAccessInfo(feature: FeatureEntitlement, available = false): FeatureAccessInfo {
  if (feature === 'link_search') {
    return { available: true, requiresSubscription: false, purchaseAvailable: false, reason: 'free' };
  }
  return {
    available: available === true,
    requiresSubscription: true,
    purchaseAvailable: false,
    reason: available ? 'entitled' : 'entitlements_not_configured',
  };
}

export function featureAccessSnapshot() {
  return {
    features: {
      photo_search: featureAccessInfo('photo_search', false),
      link_search: featureAccessInfo('link_search'),
    },
  } as const;
}
