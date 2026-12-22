import { useEffect, useState } from 'react';
import { apiClient } from '../api/client';
import type { AdsEligibility } from '../api/types';

export type { AdsEligibility };

/**
 * Photo-search ad eligibility (Stage 3 contract).
 * The server decides via GET /api/ads/eligibility; today it defaults to off
 * (no ad network, no payments). The UI may show a pause slot ONLY while the
 * photo search is still running and ONLY when every gate allows it — a
 * finished search is never delayed. Failure to reach the server means
 * "unknown" -> no ad slot (never a fake placeholder).
 */
export function useAdsEligibility(): AdsEligibility | null {
  const [eligibility, setEligibility] = useState<AdsEligibility | null>(null);
  useEffect(() => {
    let alive = true;
    void apiClient.adsEligibility().then((value) => {
      if (alive) setEligibility(value);
    });
    return () => {
      alive = false;
    };
  }, []);
  return eligibility;
}
