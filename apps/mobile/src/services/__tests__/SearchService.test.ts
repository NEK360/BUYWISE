import { SearchService } from '../SearchService';
import { ApiError } from '../../api/errors';
import type { BuywiseApiClient } from '../../api/client';
import type { TextSearchRequest } from '../../api/types';
import type { SearchResult } from '../../types/offer';

const fakeResult: SearchResult = {
  query: 'наушники',
  offers: [],
  cheapestComparable: null,
  sourceOutcomes: [],
  complete: false,
  warnings: [],
  checkedAt: null,
  maxPriceRub: null,
  preferredBrands: [],
};

function serviceWith(searchText: BuywiseApiClient['searchText']) {
  const client = { searchText } as unknown as BuywiseApiClient;
  return new SearchService(client);
}

describe('SearchService', () => {
  it('forwards text search params to the API client', async () => {
    let seen: TextSearchRequest | undefined;
    const svc = serviceWith(async (req) => {
      seen = req;
      return fakeResult;
    });
    const r = await svc.searchText({ query: 'наушники', sources: ['wb'], inStockOnly: true });
    expect(r).toBe(fakeResult);
    expect(seen).toEqual({ query: 'наушники', sources: ['wb'], inStockOnly: true });
  });

  it.each([
    ['photo', (svc: SearchService) => svc.searchByPhoto('file:///tmp/photo.jpg')],
    ['link', (svc: SearchService) => svc.searchByLink('https://example.com/p/1')],
    ['sku', (svc: SearchService) => svc.searchByCode('12345', 'wb')],
  ] as const)('%s search honestly reports not_connected (no fake results)', async (_name, run) => {
    const svc = serviceWith(async () => fakeResult);
    await expect(run(svc)).rejects.toMatchObject({
      kind: 'not_connected',
      code: 'backend_not_connected',
    });
    await expect(run(svc)).rejects.toBeInstanceOf(ApiError);
  });
});
