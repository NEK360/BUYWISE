import test from 'node:test';
import assert from 'node:assert/strict';
import { SearchPipeline, type MarketplaceCaller } from '../src/search/pipeline.js';
import { SearchPipelineError } from '../src/search/types.js';
import type { VisionImage, VisionProvider } from '../src/search/vision.js';

const ONE_PIXEL_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lJ8AAAAASUVORK5CYII=';

function callerForPhoto(): MarketplaceCaller {
  return {
    configured: true,
    async callTool(name, args) {
      if (name === 'compare_sources') {
        return {
          installed: ['wildberries'],
          registered: ['wildberries'],
          loaded: [],
          not_loaded: ['wildberries'],
          failed: [],
          source_errors: {},
          source_status: [{
            source: 'wildberries', registered: true, status: 'not_loaded',
            module: 'compare_connector.sources.wildberries', error_type: null, error: null,
          }],
          searchable: ['wildberries'],
          not_installed: [],
          deselected: [],
          categories: { wildberries: ['fashion'] },
          presets: {},
          notes: {},
          source_timeout_s: 20,
          server_version: 'test',
          server_started_at: new Date().toISOString(),
          process_id: 1,
        };
      }
      assert.equal(name, 'compare_prices');
      assert.equal(args.query, 'Samsung Galaxy S25 Ultra');
      assert.deepEqual(args.sources, ['wildberries']);
      return {
        offers: [],
        source_outcomes: [{ source: 'wildberries', status: 'no_offers', offers_returned: 0, detail: 'No matching real offers' }],
        sources_queried: ['wildberries'],
        sources_ok: [],
        complete: true,
        total_offers: 0,
        warnings: [],
      };
    },
  };
}

test('photo search validates supplied image in memory, identifies product and queries the real marketplace', async () => {
  let described: VisionImage | null = null;
  let stages: string[] = [];
  const vision: VisionProvider = {
    async describe(image) {
      described = image;
      return {
        title: 'Galaxy S25 Ultra',
        brand: 'Samsung',
        model: 'Galaxy S25 Ultra',
        category: 'смартфон',
        visibleText: 'S25 Ultra',
        confidence: 'high',
      };
    },
  };
  const pipeline = new SearchPipeline(callerForPhoto(), vision);
  const response = await pipeline.executePhoto({
    mode: 'photo',
    imageBase64: ONE_PIXEL_PNG,
    imageMimeType: 'image/png',
    sources: ['wildberries'],
  }, undefined, (stage) => stages.push(stage), 'job-photo');

  assert.deepEqual(described, { base64: ONE_PIXEL_PNG, mimeType: 'image/png' });
  assert.deepEqual(stages, ['identifying', 'comparing']);
  assert.equal(response.mode, 'photo');
  assert.equal(response.query, 'Galaxy S25 Ultra');
  assert.equal(response.recognizedProduct?.brand, 'Samsung');
  assert.deepEqual(response.sourcesQueried, ['wildberries']);
  assert.deepEqual(response.sourceOutcomes.map((item) => item.status), ['no_offers']);
  assert.equal(response.offers.length, 0, 'photo identification must never fabricate a product offer');
  assert.equal(response.complete, true, 'a successful no-offer response is still a completed source response');
  assert.ok(response.warnings.some((warning) => warning.includes('no_offers_received')));
});

test('photo search with no vision provider fails explicitly and never fabricates recognition', async () => {
  const pipeline = new SearchPipeline(callerForPhoto(), null);
  await assert.rejects(
    pipeline.executePhoto({ mode: 'photo', imageBase64: ONE_PIXEL_PNG, imageMimeType: 'image/png' }),
    (error: unknown) => error instanceof SearchPipelineError
      && error.status === 503 && error.code === 'vision_not_configured',
  );
});

test('photo search rejects invalid image magic bytes before calling the vision provider', async () => {
  let describeCalls = 0;
  const vision: VisionProvider = {
    async describe() {
      describeCalls += 1;
      return { title: 'not used', brand: null, model: null, category: null, visibleText: null, confidence: 'low' };
    },
  };
  const pipeline = new SearchPipeline(callerForPhoto(), vision);
  await assert.rejects(
    pipeline.executePhoto({ mode: 'photo', imageBase64: 'aGVsbG8=', imageMimeType: 'image/png' }),
    (error: unknown) => error instanceof Error && error.name === 'VisionValidationError',
  );
  assert.equal(describeCalls, 0);
});
