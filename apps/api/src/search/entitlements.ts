export type FeatureEntitlement = 'photo_search' | 'link_search';

export interface VerifiedPrincipal {
  /** Stable subject from a future trusted identity provider, never client supplied. */
  subject: string;
  entitlements: ReadonlySet<FeatureEntitlement>;
}

export interface EntitlementResolver {
  resolve(headers: Readonly<Record<string, string | string[] | undefined>>): Promise<VerifiedPrincipal | null>;
}

const DEFAULT_PUBLIC_PHOTO_SEARCH_TEST_UNTIL = '2027-01-09T00:00:00.000Z';

function publicPhotoSearchExpiryMs(): number | null {
  const configured = process.env.BUYWISE_PUBLIC_PHOTO_SEARCH_TEST_UNTIL;
  const value = configured === undefined ? DEFAULT_PUBLIC_PHOTO_SEARCH_TEST_UNTIL : configured;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function isPublicPhotoSearchTestingEnabled(now = Date.now()): boolean {
  const expiry = publicPhotoSearchExpiryMs();
  const visionConfigured = Boolean(process.env.VISION_API_KEY?.trim());
  return visionConfigured && expiry !== null && now < expiry;
}

export interface FeatureAccessInfo {
  available: boolean;
  requiresSubscription: boolean;
  purchaseAvailable: boolean;
  reason: 'free' | 'entitled' | 'subscription_required' | 'entitlements_not_configured' | 'vision_not_configured';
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
  now = Date.now(),
): Promise<boolean> {
  if (feature === 'link_search') return true;
  if (feature === 'photo_search' && isPublicPhotoSearchTestingEnabled(now)) return true;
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

export function featureAccessSnapshot(now = Date.now()) {
  const expiry = publicPhotoSearchExpiryMs();
  const publicTesting = isPublicPhotoSearchTestingEnabled(now);
  return {
    features: {
      photo_search: publicTesting
        ? { available: true, requiresSubscription: false, purchaseAvailable: false, reason: 'free' as const, testing: true, availableUntil: expiry === null ? null : new Date(expiry).toISOString() }
        : !process.env.VISION_API_KEY?.trim()
          ? { available: false, requiresSubscription: false, purchaseAvailable: false, reason: 'vision_not_configured' as const }
          : featureAccessInfo('photo_search', false),
      link_search: featureAccessInfo('link_search'),
    },
  } as const;
}
