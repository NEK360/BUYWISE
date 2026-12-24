import { SearchService } from '../SearchService';
import { ApiError } from '../../api/errors';
import type { BuywiseApiClient } from '../../api/client';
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

function serviceWith(patch: Partial<BuywiseApiClient>) {
  const client = { searchText: async () => fakeResult, ...patch } as unknown as BuywiseApiClient;
  return new SearchService(client);
}

describe('SearchService', () => {
  it('forwards text search params to the API client', async () => {
    let seen: unknown;
    const svc = serviceWith({
      searchText: async (req) => {
        seen = req;
        return fakeResult;
      },
    } as Partial<BuywiseApiClient>);
    const r = await svc.searchText({ query: 'наушники', sources: ['wb'], inStockOnly: true });
    expect(r).toBe(fakeResult);
    expect(seen).toEqual({ query: 'наушники', sources: ['wb'], inStockOnly: true });
  });

  it('wires link and code search to the API client with options', async () => {
    const calls: unknown[] = [];
    const svc = serviceWith({
      searchByLink: async (req) => { calls.push(['link', req]); return fakeResult; },
      searchByCode: async (req) => { calls.push(['code', req]); return fakeResult; },
    } as Partial<BuywiseApiClient>);
    await svc.searchByLink({ url: 'https://www.ozon.ru/product/1/', sources: ['ozon'] });
    await svc.searchByCode({ code: '12345', storeHint: 'wb', inStockOnly: true });
    expect(calls).toEqual([
      ['link', { url: 'https://www.ozon.ru/product/1/', sources: ['ozon'], inStockOnly: undefined }],
      ['code', { code: '12345', storeHint: 'wb', sources: undefined, inStockOnly: true }],
    ]);
  });

  it('runs photo search as a server job and polls for the result', async () => {
    const order: string[] = [];
    const svc = serviceWith({
      createSearchJob: async (req) => { order.push(`create:${req.mode}`); return { jobId: 'job-1' }; },
      pollSearchJob: async (id) => { order.push(`poll:${id}`); return fakeResult; },
    } as Partial<BuywiseApiClient>);
    const r = await svc.searchByPhoto({ uri: 'file:///photo.jpg', base64: 'ZmFrZQ==', mimeType: 'image/jpeg' });
    expect(r).toBe(fakeResult);
    expect(order).toEqual(['create:photo', 'poll:job-1']);
  });

  it('photo search without base64 rejects honestly instead of faking a result', async () => {
    const svc = serviceWith({});
    await expect(svc.searchByPhoto({ uri: 'file:///photo.jpg' })).rejects.toMatchObject({
      kind: 'validation',
      code: 'photo_unreadable',
    });
    await expect(svc.searchByPhoto({ uri: 'file:///photo.jpg' })).rejects.toBeInstanceOf(ApiError);
  });

  it('propagates backend not-configured errors unchanged (honest failure)', async () => {
    const svc = serviceWith({
      searchByLink: async () => {
        throw new ApiError('backend', 'MCP-поиск не настроен.', { code: 'mcp_not_configured', status: 503 });
      },
    } as Partial<BuywiseApiClient>);
    await expect(svc.searchByLink({ url: 'https://www.ozon.ru/product/1/' })).rejects.toMatchObject({
      code: 'mcp_not_configured',
    });
  });
});
