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
