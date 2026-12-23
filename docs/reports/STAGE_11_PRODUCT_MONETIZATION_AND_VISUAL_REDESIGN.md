# Stage 11 — Product, monetization and visual redesign

**Status:** implementation and automated verification complete; visual/browser QA not performed.

**Scope:** web, mobile, API and report only. Existing marketplace connectors, search algorithms and currency handling were not intentionally changed.

## Product and access policy

- Removed the ad-eligibility API route and its policy implementation, the mobile ad/flag services, and the mobile results-screen ad placement. Search result navigation no longer waits for a presentation delay.
- Name/text and link searches remain free. No payment provider, purchase, price, plan, activation, or user subscription state has been implemented.
- Added `GET /api/features` as a factual access snapshot. `photo_search` is subscription-required but unavailable while there is no trusted identity/entitlement integration; `purchaseAvailable` is false. `link_search` is free.
- The API now denies both direct photo search and photo-mode search jobs unless `canAccessFeature` receives a verified principal from an injected trusted `EntitlementResolver`. No resolver is configured in this application, so it fails closed. A client header such as `x-buywise-premium` is not recognized as entitlement proof. Denials use HTTP 403 and `subscription_required` without suggesting a simulated purchase.
- Web and mobile present a photo-search subscription explanation with no checkout action. Mobile fails closed on feature-status fetch errors and does not select/upload an image. Both interfaces point users to free text/name and link search.

## Availability and search-result status

- Web status wording distinguishes the API service (`services.api`) from marketplace-comparison readiness (`services.compare`) and handles `ready`, `not_configured`, and unavailable states separately.
- Result summaries continue to use the API's `complete`, `sourceOutcomes`, `offers`, and `warnings` fields. Partial source responses are not represented as total failures; empty results remain empty, not sample data. The mobile result flow likewise retains per-source outcomes and completion state.
- Existing search/pipeline normalization and marketplace behavior were left intact. No claim is made that an unavailable API can return marketplace outcomes; request-level API failures remain errors, while a successful response with source outcomes is rendered from those actual fields.

## UI and responsive changes

- Kept the existing BUYWISE mark and Lucide icon systems. Added the subscription explanation dialog/card, API/marketplace status tones, compact-width web layout adjustments, and touch target sizing refinements in the existing Graphite Indigo / glass visual system.
- Web CSS already includes light/dark themes, reduced-motion handling, keyboard focus indicators, forced-colors handling, and breakpoint rules. Added Stage 11 refinements at small (including <=380 px), compact (<=760 px), desktop-large (>=1440 px) and wide (>=1800 px) widths; mobile remains native responsive layout.
- No screenshot files were generated: the earlier workspace audit found no browser executable or installed browser automation package. Therefore these viewport and visual changes have **not** been visually inspected and no visual-pass claim is made.

## Verification performed

| Check | Result |
| --- | --- |
| `npm test --workspace @buywise/api` | Pass — 52 tests |
| `npm test --workspace @buywise/web` | Pass — 17 tests |
| `npm test --workspace @buywise/mobile -- --runInBand` | Pass — 16 suites, 85 tests; existing UI test console warnings about overlapping `act()` calls were emitted |
| `npm run build --workspace @buywise/api && npm run build --workspace @buywise/web` | Pass — API TypeScript build and Vite/static output verification completed |
| `npm run typecheck --workspace @buywise/mobile` | Pass |
| Expo iOS export | Pass — Metro bundle exported to ignored `apps/mobile/dist-export/ios` |
| Expo Android export | Pass — Metro bundle exported to ignored `apps/mobile/dist-export/android` |
| Browser screenshots / visual inspection | Not available in this workspace; not run |
| Baseline-versus-patched comparison | Not performed |

The HTTP regression test uses a valid supported-marketplace URL to prove link requests pass the entitlement gate; in this unconfigured test environment the expected result is `mcp_not_configured` (503). The final HTTP suite passed.

## Limitations / follow-up

1. Photo search is unavailable to all users until the server is connected to a real verified identity and entitlement source. This is intentional fail-closed behavior, not a purchase simulation.
2. No billing, payment handling, subscription price, or entitlement activation is included.
3. No browser visual QA, screenshot evidence, simulator/device runtime, or on-device testing is included. Successful Expo exports only verify bundle generation; automated tests/builds do not establish visual correctness at the target widths.
4. Existing Stage 10.7.1 evidence, Stage 10.4 patch/submodule state, Stage 9 work and other pre-existing unrelated working-tree changes are to be preserved and excluded from any Stage 11 commit.
