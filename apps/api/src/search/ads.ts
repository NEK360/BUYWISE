/**
 * Ads / Premium eligibility contract (Stage 3, backend side only).
 *
 * There is intentionally NO ad network, NO payment provider and NO ad SDK in
 * this stage. This module only decides, from server configuration, whether a
 * photo-search ad pause *may* be shown:
 *
 * - `ADS_ENABLED=true` (operator opt-in) AND
 * - `AD_NETWORK_CONFIGURED=true` (an ad network is actually connected) AND
 * - the client does not assert premium (`x-buywise-premium: true` header).
 *
 * `pausePolicy` is part of the contract, not a suggestion: the pause must
 * never delay a search that already finished (`blocksCompletedSearch: false`,
 * `maxPauseMs: 0`). Mobile renders the pause slot only while a photo search
 * is still running.
 *
 * The premium header is a placeholder for a future account system. Until
 * accounts exist it is client-asserted and therefore NOT a security boundary;
 * it only shapes the contract so a real entitlement check can replace it
 * without API changes.
 */
export interface AdsEligibility {
  surface: 'photo_search';
  adsEnabled: boolean;
  premium: boolean;
  paymentsEnabled: false;
  reason: 'eligible' | 'ads_not_enabled' | 'ad_network_not_configured' | 'premium_active';
  pausePolicy: {
    maxPauseMs: 0;
    blocksCompletedSearch: false;
    onlyWhileSearching: true;
  };
}

const envFlag = (value: string | undefined): boolean => value?.trim().toLowerCase() === 'true';

export function evaluateAdsEligibility(
  headers: Record<string, string | string[] | undefined>,
  env: NodeJS.ProcessEnv = process.env,
): AdsEligibility {
  const premiumHeader = headers['x-buywise-premium'];
  const premium = (Array.isArray(premiumHeader) ? premiumHeader[0] : premiumHeader)?.trim().toLowerCase() === 'true';

  let reason: AdsEligibility['reason'];
  if (premium) reason = 'premium_active';
  else if (!envFlag(env.ADS_ENABLED)) reason = 'ads_not_enabled';
  else if (!envFlag(env.AD_NETWORK_CONFIGURED)) reason = 'ad_network_not_configured';
  else reason = 'eligible';

  return {
    surface: 'photo_search',
    adsEnabled: reason === 'eligible',
    premium,
    paymentsEnabled: false,
    reason,
    pausePolicy: { maxPauseMs: 0, blocksCompletedSearch: false, onlyWhileSearching: true },
  };
}
