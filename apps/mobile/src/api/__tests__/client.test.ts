import { resolveApiBaseUrl } from '../client';

describe('mobile API base URL selection', () => {
  it('uses a same-origin relative API URL on web instead of browser localhost', () => {
    expect(resolveApiBaseUrl(undefined, 'web')).toBe('');
  });

  it('respects an explicit API origin on web', () => {
    expect(resolveApiBaseUrl('https://buywise.example/api/', 'web')).toBe('https://buywise.example/api');
  });

  it('keeps native emulator defaults', () => {
    expect(resolveApiBaseUrl(undefined, 'android')).toBe('http://10.0.2.2:3001');
    expect(resolveApiBaseUrl(undefined, 'ios')).toBe('http://localhost:3001');
  });
});
