/**
 * Local feature flags for UI-only surfaces that depend on a backend
 * capability that does not exist yet. All default to off; turning one on
 * must only happen together with the real backend integration.
 */
export type FeatureFlag =
  | 'photoSearch'
  | 'linkSearch'
  | 'skuSearch'
  | 'adsPhotoPause'
  | 'premiumPayments';

const FLAGS: Record<FeatureFlag, boolean> = {
  photoSearch: false,
  linkSearch: false,
  skuSearch: false,
  adsPhotoPause: false,
  premiumPayments: false,
};

export function featureEnabled(flag: FeatureFlag): boolean {
  return FLAGS[flag];
}
