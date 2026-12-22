# Stage 10.5 — currency provenance API integration

**Status:** implementation and local validation complete; changes are present in the worktree but are not committed or pushed.
**Repository HEAD at report creation:** `6215e2586ec922ead9bcc4568f59bc913ddcbbe8`
**Branch:** `arena/463b9ee0-buywise`
**PR #3:** OPEN, base `main`; PR head currently remains `6215e2586ec922ead9bcc4568f59bc913ddcbbe8`. The local Stage 10.5 diff is not yet included in that PR head.

## Contract and semantics

BUYWISE exposes additive `currencyExplicit: boolean | null` on each normalized offer.

- Upstream `currency_explicit === true` maps to `true`.
- Upstream `currency_explicit === false` maps to `false`.
- Missing, `null`, or any non-boolean value maps to `null`.
- No truthy/falsy coercion is used, and provenance is never inferred from `currency` (including `currency: "rub"`).
- Existing currency handling, price parsing, RUB ranking, and UI presentation were not changed.

`NormalizedOffer` is reused by `SearchResponse` for `offers`, `cheapest`, and `cheapestComparable`. The pipeline normalizes all three offer positions using the same parser, so the field is carried into Fastify's normal JSON response without a separate serializer change.

## Data path

1. `MarketplaceClient.callTool()` returns MCP `structuredContent` without stripping unknown offer fields (or falls back to parsed JSON text as before).
2. `normalizeOffer()` in `apps/api/src/offers.ts` reads only the strict upstream `currency_explicit` boolean and assigns `currencyExplicit` or `null`.
3. Search pipeline offer arrays and independent `cheapest` / `cheapest_comparable` objects share this normalizer. The API's `SearchResponse` DTO uses `NormalizedOffer`, and HTTP JSON serialization emits the resulting camelCase property.
4. Web receives the API response directly as `SearchResult`; `apps/web/src/types.ts` now declares the field. No UI rendering was added.
5. Mobile raw API types accept the raw snake_case and API camelCase spellings. `mapOffer()` maps only boolean values to its required domain field, otherwise `null`; `mapSearchResponse()` uses `mapOffer()` for offers and both cheapest fields.

## Compatibility and regression coverage

Added API unit coverage for true, false, null, missing and malformed upstream values, including a `currency: "rub"` legacy offer and a true provenance value with no currency. Added a structuredContent-shaped `CompareResponse` pipeline case covering multiple offers, legacy/malformed fields, `cheapest`, and `cheapest_comparable`; an MCP client mock also verifies that a structuredContent offer carrying `currency_explicit` is returned intact. Added mobile mapper cases for valid booleans and invalid/legacy values, including cheapest fields. Existing fixtures were retained.

**Fixture limitation:** this checkout has no persisted real MCP `structured_content` capture fixture for the new upstream field. The regression tests use the actual upstream `CompareResponse` snake_case/MCP structured-content shape, with field values supplied as offline test data. No live marketplace/MCP request was made. Therefore, the test demonstrates compatibility with the expected wire shape, not a production capture containing `currency_explicit`.

## Changed Stage 10.5 files

- `apps/api/src/offers.ts`
- `apps/api/test/core.test.ts`
- `apps/api/test/search.test.ts`
- `apps/web/src/types.ts`
- `apps/web/src/storage.ts` (legacy cart migration now fills the required additive field with `null`)
- `apps/mobile/src/api/types.ts`
- `apps/mobile/src/api/mappers.ts`
- `apps/mobile/src/types/offer.ts`
- `apps/mobile/src/api/__tests__/mappers.test.ts`
- Mobile offer fixtures/helpers updated to provide the required domain field: `apps/mobile/src/components/__tests__/ui.test.tsx`, `apps/mobile/src/dev-preview/seed.ts`, `apps/mobile/src/features/product/__tests__/ProductDetailsScreen.test.tsx`, `apps/mobile/src/features/results/__tests__/ResultsScreen.test.tsx`, `apps/mobile/src/features/results/__tests__/grouping.test.ts`, `apps/mobile/src/features/shop/__tests__/ShopScreens.test.tsx`, `apps/mobile/src/navigation/__tests__/tabs.test.tsx`, `apps/mobile/src/storage/__tests__/repositories.test.ts`, and `apps/mobile/src/stores/__tests__/shopStore.test.ts`.

Pre-existing Stage 9 reports, scripts, and tests in the worktree were preserved and are unrelated to this diff.

## Validation results

- `npm test --workspace @buywise/api` — **passed**, 49 tests.
- `npm test --workspace @buywise/web` — **passed**, 17 tests.
- `npm test --workspace @buywise/mobile -- --runInBand` — **passed**, 16 suites / 85 tests. Existing React `act()` overlap console warnings appeared in the UI test suite; they did not fail tests.
- `npx tsc --noEmit -p apps/web/tsconfig.json` — **passed**.
- `npm run typecheck:mobile` — **passed**.
- `npm run build --workspace @buywise/api` — **passed**.
- `npm run build --workspace @buywise/web` — **passed** (static output validation passed).
- `npm run export:ios --workspace @buywise/mobile` — **passed**.
- `npm run export:android --workspace @buywise/mobile` — **passed**.
- `python3 -m unittest discover -s tests` — **passed**, 11 smoke-suite tests.

## Scope and deployment boundary

- Upstream submodule gitlink was not updated. `vendor/ru-marketplace-mcp` remains pinned to `ad73bdf87c3ba368a47b9b3ae78bde807cfb955e`.
- The Stage 10.4 upstream patch was not applied to or committed in the vendored submodule as part of this stage.
- No upstream repository, production configuration, secrets, DNS, proxy/browser infrastructure, or marketplace service was changed or contacted.
- The code is additive and legacy-safe, but production availability of `currency_explicit` remains **unconfirmed** until production runs an upstream version that emits the field. Legacy production payloads will expose `currencyExplicit: null`.
- PR #3 was not merged; Stage 10.5 work remains uncommitted/unpushed in the current branch worktree.
