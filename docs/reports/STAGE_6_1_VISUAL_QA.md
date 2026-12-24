# Stage 6.1 — Visual Preview & QA

**Date:** 2026-12-22 (UTC)  
**Branch:** `arena/463b9ee0-buywise`  
**Base implementation:** `4096d3c` — Stage 6 visual implementation  
**Status:** **Visual QA blocked; not passed.** The actual app was successfully exported for web and its Expo web development server compiled the app, but this environment could not launch a browser or a mobile simulator/device to render and capture the seven screens. No screenshots or pixel comparisons are claimed.

## Summary

- Expo Web support was added with `react-native-web@0.21.4`, matching the version pinned in the installed Expo SDK 58 bundled-module map. This is the real Expo Router app and existing React Native screens, not a separate HTML mockup.
- `npx expo export --platform web` succeeded; Metro bundled 3,797 modules. The dev server responded with HTTP 200 for `/preview` and built the route. This verifies bundle/export and route response only—not browser rendering, screen layout, or interaction.
- A dev-only preview launcher and isolated, conspicuously `DEMO`-labeled local store data were added. Demo offers contain no shop URLs or product photos and are not real offers. The route requires both `__DEV__` and `EXPO_PUBLIC_BUYWISE_PREVIEW=1`.
- An attempted headless Chromium launch failed before opening a page: the sandbox lacks the system shared library `libnspr4.so`. No system package installation was attempted. No `adb`, Android emulator, `xcrun`, iOS Simulator, or installed system browser was found.
- The owner's seven reference images are not present as files in this checkout. The existing design prototype folder contains earlier prototype assets, not the seven screen captures required for this comparison. No references were substituted or recreated.
- Consequently, no screenshot evidence is stored in `docs/reports/assets/stage-6-1/`; there are no genuine captures to include. Do not interpret the successful build/test checks below as visual QA evidence.

## Tool / version / limitation table

| Tool or environment | Version / result | What was verified | Limitation |
|---|---|---|---|
| Node.js / npm | Node `22.22.3`; npm `10.9.8` | Workspace scripts and exports | None material to the blocked capture |
| Expo CLI / SDK | CLI `58.1.26`; installed Expo `58.1.4` | Web export; iOS and Android JS bundle exports | Exports are not installable native builds or device screenshots |
| React Native / Web | React Native `0.88.2`; `react-native-web@0.21.4` | Expo SDK bundled-module compatibility; web bundle compiled | Browser execution not verified |
| Expo web dev server | `0.0.0.0:8081`; `/preview` returned HTTP 200 | HTML route response and Metro compile (3,797 modules) | HTTP 200 is not proof of a rendered page |
| Playwright / Chromium attempt | `playwright-core@1.59.0`; `@sparticuz/chromium@158.0.1` in `/tmp` | Chromium executable resolved to `/tmp/chromium` | Process exited before page launch because `libnspr4.so` is absent; no screenshot |
| Android tooling | `adb` and `emulator` not installed | Availability audit | Cannot boot or control an Android emulator/device here |
| iOS tooling | `xcrun` / Simulator not installed | Availability audit | Cannot boot or control an iOS Simulator/device here |
| System browsers / shared libraries | Chromium, Chrome, Firefox and `libnspr4.so` not found | Availability audit | Headless browser cannot run in this sandbox as-is |
| Reference captures | Not available among checkout files | Existing docs/design assets inspected | Exact owner-reference comparison cannot be made |

## Launch instructions and reproducible capture path

The preview uses the actual Expo app and existing navigation/screens. It seeds only the existing Zustand stores with local fabricated values, labeled `DEMO`; do not interpret its prices, stock, ratings, names, or sellers as marketplace data. The preview route is development-only and gated by `EXPO_PUBLIC_BUYWISE_PREVIEW=1`.

From the repository root on an owner machine with the project dependencies installed:

1. Start an iOS Simulator or Android Emulator (or connect a device), then run one of:
   - iOS: `cd apps/mobile && EXPO_PUBLIC_BUYWISE_PREVIEW=1 npx expo start --ios`
   - Android: `cd apps/mobile && EXPO_PUBLIC_BUYWISE_PREVIEW=1 npx expo start --android`
2. Open the app route `/preview` in Expo Router. In the launcher open Home, Results, Product, Cart, Favorites, and Profile. Open **Filters and sorting** from Results for the seventh screen.
3. Capture the same device, orientation, viewport, and OS scale for all screens. Record device model, OS version, viewport/resolution, and whether status/navigation bars are visible. Capture the dark theme first. From Profile, switch the actual theme setting to light, then repeat all seven screens.
4. Save original screenshots without edits under `docs/reports/assets/stage-6-1/` with names such as `ios-dark-home.png` through `ios-dark-profile.png`, and corresponding `ios-light-*` names (or use `android-*`). Do not crop, annotate, recolor, composite, or otherwise alter evidence. If using a simulator, preserve its native safe-area/status-bar rendering.
5. On iOS Simulator, a genuine capture can be taken with `xcrun simctl io booted screenshot <path.png>`. On Android Emulator, use `adb exec-out screencap -p > <path.png>`. Repeat for each required screen and theme.
6. Compare each capture against the owner's corresponding reference at the same viewport. Record layout, safe-area, scroll, imagery, glass/material, theme, and interaction findings individually. Any issues found must be fixed without changing the approved Graphite Indigo palette A or the approved type/geometry/radii; rerun this report's checks afterward.

The web route can also be started from `apps/mobile` with `EXPO_PUBLIC_BUYWISE_PREVIEW=1 npx expo start --web --host lan --port 8081`, then opened at `/preview` in a supported browser. Web blur is CSS `backdrop-filter`; it **does not establish native iOS Liquid Glass quality** and is not a substitute for native-device validation. A browser owner capture should be labeled web, with viewport and browser version, not represented as an iOS/Android screen.

## Seven-screen reference comparison

**Comparison status for every row: not performed.** There was no rendered browser/device screenshot and no accessible set of the seven owner-reference files in the checkout. The notes under “Stage 6 implementation target” summarize the existing implementation intent only; they are not observational findings from this QA pass.

| Screen | Stage 6 implementation target / review focus | Actual screenshot and reference comparison |
|---|---|---|
| Home | Graphite Indigo surfaces; search and search-mode controls; content feed; floating navigation. Check header/safe areas, horizontal content scrolling, image loading, bottom-nav overlap. | Not captured; visual fit, scrolling and image behavior unknown. |
| Results | Honest API grouping/status, sorting and offer actions. Check title/count, result-card alignment, long text, scrolling and bottom controls. | Not captured; layout and interaction behavior unknown. Preview seed is fabricated and clearly marked DEMO. |
| Filters | Existing filter bottom sheet, draft/apply/reset, safe areas and pinned actions. Check height, scroll, keyboard and backdrop/material. | Not captured; sheet rendering and controls unknown. Intended path is Results → Filters and sorting. |
| Product | Existing gallery/details with pinned action area. Check image dimensions, metadata wrapping, safe areas and pinned-control overlap. | Not captured; imagery and layout unknown. Preview seed intentionally provides no product photos or shop links. |
| Cart | Existing store-grouped local cart and quantity/remove actions. Check list scrolling, empty/long states, totals, bottom safe area and action behavior. | Not captured; visual and interactive behavior unknown. |
| Favorites | Existing favorites list and local filters. Check list scrolling, card actions, empty state and count. | Not captured; visual and interactive behavior unknown. |
| Profile | Existing guest/settings rows and theme selection. Check safe areas, scroll, theme control and persistence. | Not captured; visual and interactive behavior unknown. |

No defect was identified from screenshots because none could be produced. No screenshot-driven visual fix is claimed. The compatibility work below addresses build/runtime platform requirements discovered while enabling the preview, not a visual comparison.

## Themes, glass, safe areas, scroll, photos, and interactions

- **Themes:** the preview seed initializes the existing store to dark; Profile exposes the existing light/dark/system setting. Neither theme was visually inspected in a rendered app. Seven dark plus seven light captures remain outstanding.
- **Glass:** `GlassContainer.web.tsx` supplies a web-specific Expo BlurView surface. The web implementation is CSS backdrop filtering; browser appearance is unverified here and cannot validate native iOS Liquid Glass or native blur/material quality.
- **Safe areas and scrolling:** no rendered screen was available for inspection. Automated UI tests do not establish viewport-specific safe-area or scroll behavior.
- **Photos:** no screenshot evidence exists. The isolated demo seed deliberately has no product image URLs; upstream app image behavior remains unverified visually.
- **Interactions:** existing automated tests cover application components/stores, but this pass did not exercise the preview screen actions in a browser/device. Filter apply/reset, favorites/cart interactions, theme changes, and native share/navigation behaviors still need device/browser QA.
- **Data integrity:** preview values are explicitly fabricated and isolated in `apps/mobile/src/dev-preview/seed.ts`; they are never evidence of working offers or integrations. No backend, API contract, search logic, or production environment was changed.

## Compatibility fixes / changed files

Preview compatibility changes:

- `apps/mobile/package.json`, `package-lock.json` — add Expo-compatible `react-native-web@0.21.4`.
- `apps/mobile/src/components/GlassContainer.web.tsx` — web platform glass fallback; native platform implementation remains separate.
- `apps/mobile/src/hooks/useAccessibility.ts` — make the Reduce Transparency query optional where React Native Web does not implement it.
- `apps/mobile/src/api/client.ts` — web default uses same-origin relative API paths; explicit configured origin and native emulator URLs remain supported.
- `apps/mobile/src/api/__tests__/client.test.ts` — cover web default, configured origin, and native emulator URL behavior.
- `apps/mobile/app/preview.tsx`, `apps/mobile/src/dev-preview/seed.ts` — dev-only, explicitly DEMO-labeled preview launcher and local seed.
- `docs/reports/STAGE_6_1_VISUAL_QA.md` — this report.

No Stage 6 screen redesign or screenshot-derived visual fix was made in Stage 6.1. The API/backend, marketplace integrations, production configuration and deployment were not changed.

## Required checks and outcomes

All local checks below were run against the Stage 6.1 working tree before the report was added. `git diff --check` is rerun after report creation and before commit.

| Required check | Result |
|---|---|
| Mobile Jest | **PASS** — 15 suites, 76 tests. Existing non-failing React warnings about overlapping `act()` calls appeared in `components/__tests__/ui.test.tsx`. |
| API tests | **PASS** — 36/36. |
| Web tests | **PASS** — 7/7. |
| Mobile TypeScript | **PASS** — `npm run typecheck:mobile` / `tsc --noEmit`. |
| Web TypeScript | **PASS** — `npx tsc --noEmit -p apps/web/tsconfig.json`. |
| API build | **PASS** — TypeScript build. |
| Web build | **PASS** — Vite and static-output preparation. |
| Expo Web export | **PASS** — 24 web bundles exported to `/tmp/buywise-stage61-web`; export is not screenshot evidence. |
| Expo iOS export | **PASS** — iOS JS bundle and metadata exported to `/tmp/buywise-stage61-ios`; not a signed/native install build. |
| Expo Android export | **PASS** — Android JS bundle and metadata exported to `/tmp/buywise-stage61-android`; not a signed/native install build. |
| `npm audit --audit-level=moderate` | **PASS** — 0 vulnerabilities reported. |
| `git diff --check` | **PASS** before report creation; rerun after report before commit. |
| GitHub CI / Gitleaks | **PASS** — after pushing Stage 6.1, PR #3 checks `verify` and `gitleaks` both passed. GitHub started duplicate workflow runs for the pushed head; all reported check conclusions were pass. |

## Remaining unknowns / owner follow-up

1. No genuine screenshots or image comparisons were possible in this environment. Visual QA remains **blocked**, not passed.
2. Obtain the seven owner reference images in the local review context, then compare all seven screens in both themes at a consistent native viewport (14 captures if both themes are supported).
3. On simulator/device, inspect actual safe areas, clipping/overlap, scroll affordances, image loading, native materials, and the named actions. Fix concrete issues while preserving the approved visual direction and production-data honesty.
4. Re-run checks after any device-QA fixes and append device/browser versions, capture filenames, per-screen findings, and CI/Gitleaks results. Store only genuine unedited screenshots as evidence.
5. Web CSS blur is not native iOS glass certification; native iOS and Android appearance must be separately reviewed.

Stage 6.1 has completed feasible build/test and preview-enablement work, but the screenshot-and-reference-comparison acceptance criterion remains open until owner-device QA is performed.
