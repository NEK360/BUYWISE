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

  it('keeps native emulator defaults for local development', () => {
    expect(resolveApiBaseUrl(undefined, 'android')).toBe('http://10.0.2.2:3001');
    expect(resolveApiBaseUrl(undefined, 'ios')).toBe('http://localhost:3001');
  });

  it('reports API unavailability instead of fabricating a successful response', async () => {
    const client = new BuywiseApiClient('https://buywise-api-w3cw.onrender.com', jest.fn().mockRejectedValue(new Error('offline')));
    await expect(client.searchText({ query: 'ноутбук' })).rejects.toMatchObject({
      kind: 'network',
      code: 'network_error',
    } as Partial<ApiError>);
  });
});
