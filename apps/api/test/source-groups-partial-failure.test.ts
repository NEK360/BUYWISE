import test from 'node:test';
import assert from 'node:assert/strict';
import { compareInSourceGroups } from '../src/search/source-groups.ts';
import type { MarketplaceCaller } from '../src/search/pipeline.ts';

test('keeps successful source groups when a sibling group request fails', async () => {
  const sources = Array.from({ length: 20 }, (_, index) => `source-${index}`);
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  let compareIndex = 0;
  const caller: MarketplaceCaller = {
    configured: true,
    async callTool(name, args) {
      calls.push({ name, args });
      if (name === 'compare_sources') return { installed: sources, searchable: sources, presets: {} };
      const current = compareIndex++;
      const requested = args.sources as string[];
      if (current === 0) throw new Error('sensitive transport details must not escape');
      const offers = requested.slice(0, 1).map((source) => ({ source, product_id: `p-${source}`, title: 'synthetic offer', price_rub: 10, in_stock: true }));
      return {
        offers,
        source_outcomes: requested.map((source) => ({ source, status: 'ok', offers_returned: source === offers[0]?.source ? 1 : 0 })),
        sources_queried: requested,
        sources_ok: requested,
        complete: true,
        total_offers: offers.length,
        warnings: [],
      };
    },
  };
  const result = await compareInSourceGroups(caller, { query: 'synthetic item', per_source_limit: 5 });
  assert.equal(result.payload.offers.length, 2);
  assert.equal(result.payload.complete, false);
  assert.equal((result.payload.source_outcomes as Array<{ status: string }>).filter((outcome) => outcome.status === 'error').length, 9);
  assert.equal(result.coverage.sourceErrors, true);
  assert.equal(result.coverage.sourceGroups.some((group) => group.failed === true), true);
  assert.equal(JSON.stringify(result.payload).includes('sensitive transport details'), false);
});
