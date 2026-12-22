/**
 * Local feature flags (Stage 3).
 * photoSearch/linkSearch/skuSearch are ON: the backend endpoints exist
 * (apps/api src/search/), and real availability is decided by server
 * configuration — when the deployed API lacks MCP or a vision key it answers
 * a typed error that the UI shows honestly. adsPhotoPause/premiumPayments
 * stay OFF: there is no ad network and no payments integration yet; the
 * server-side eligibility contract (/api/ads/eligibility) defaults to off.
 */
export type FeatureFlag =
  | 'photoSearch'
  | 'linkSearch'
  | 'skuSearch'
  | 'adsPhotoPause'
  | 'premiumPayments';

const FLAGS: Record<FeatureFlag, boolean> = {
  photoSearch: true,
  linkSearch: true,
  skuSearch: true,
  adsPhotoPause: false,
  premiumPayments: false,
};

export function featureEnabled(flag: FeatureFlag): boolean {
  return FLAGS[flag];
}
