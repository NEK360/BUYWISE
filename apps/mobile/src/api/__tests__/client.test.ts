import { BuywiseApiClient, resolveApiBaseUrl } from '../client';
import { ApiError } from '../errors';

describe('mobile API base URL selection', () => {
  it('uses a same-origin relative API URL on web instead of browser localhost', () => {
    expect(resolveApiBaseUrl(undefined, 'web')).toBe('');
  });

  it('respects an explicit API origin on web', () => {
    expect(resolveApiBaseUrl('https://buywise.example/api/', 'web')).toBe('https://buywise.example/api');
  });

  it('resolves the production API origin for an internal Android APK build', () => {
    expect(resolveApiBaseUrl('https://buywise-api-w3cw.onrender.com', 'android')).toBe(
      'https://buywise-api-w3cw.onrender.com',
    );
  });

  it('does not guess emulator or loopback hosts for native builds', () => {
    expect(resolveApiBaseUrl(undefined, 'android')).toBe('');
    expect(resolveApiBaseUrl(undefined, 'ios')).toBe('');
  });

  it('reports missing native URL as a configuration error before networking', async () => {
    const fetcher = jest.fn();
    const client = new BuywiseApiClient('', fetcher);
    await expect(client.searchText({ query: 'ноутбук' })).rejects.toMatchObject({
      kind: 'configuration', code: 'api_url_missing',
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('sends stock-only even when a caller passes false', async () => {
    const fetcher = jest.fn().mockResolvedValue({
      ok: true, status: 200, headers: new Headers(), json: async () => ({ offers: [] }),
    });
    const client = new BuywiseApiClient('https://api.example', fetcher);
    await client.searchText({ query: 'товар', inStockOnly: false });
    expect(JSON.parse(fetcher.mock.calls[0]![1].body as string)).toMatchObject({ query: 'товар', inStockOnly: true });
  });

  it('posts distinct cart titles to the basket comparison endpoint and returns its result', async () => {
    const payload = { split_basket_total_rub: 4200, split_complete: true, items: [{ query: 'Наушники', best_offer: { price_rub: 4200 } }] };
    const fetcher = jest.fn().mockResolvedValue({
      ok: true, status: 200, headers: new Headers(),
      json: async () => ({ checkedAt: '2026-12-26T10:00:00.000Z', result: payload }),
    });
    const client = new BuywiseApiClient('https://api.example', fetcher);
    await expect(client.compareBasket([' Наушники ', 'Чехол'], ['Wildberries'])).resolves.toEqual(payload);
    expect(fetcher).toHaveBeenCalledWith(
      'https://api.example/api/basket/compare',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ items: ['Наушники', 'Чехол'], sources: ['Wildberries'] }),
        signal: expect.any(AbortSignal),
      }),
    );
  });

  it('rejects duplicate or invalid basket items before networking', async () => {
    const fetcher = jest.fn();
    const client = new BuywiseApiClient('https://api.example', fetcher);
    await expect(client.compareBasket(['Наушники', 'наушники'])).rejects.toMatchObject({ kind: 'validation', code: 'invalid_basket_items' });
    await expect(client.compareBasket(['Один товар'])).rejects.toMatchObject({ kind: 'validation', code: 'invalid_basket_items' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('keeps HTTP failures distinct from network failures', async () => {
    const client = new BuywiseApiClient('https://api.example', jest.fn().mockResolvedValue({
      ok: false, status: 503, headers: new Headers(), json: async () => ({ error: 'unavailable', code: 'search_busy' }),
    }));
    await expect(client.searchText({ query: 'товар' })).rejects.toMatchObject({ kind: 'http', status: 503, code: 'search_busy' });
  });

  it('reports API unavailability instead of fabricating a successful response', async () => {
    const client = new BuywiseApiClient('https://buywise-api-w3cw.onrender.com', jest.fn().mockRejectedValue(new Error('offline')));
    await expect(client.searchText({ query: 'ноутбук' })).rejects.toMatchObject({
      kind: 'network',
      code: 'network_error',
    } as Partial<ApiError>);
  });
});
