import { BuywiseApiClient } from './client';
import { ApiError } from './errors';

function response(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    json: async () => body,
  } as unknown as Response;
}

test('Mobile job polling preserves the stable public code and detailed reasonCode', async () => {
  const fetcher = async () => response({
    id: 'job-reason-code',
    status: 'failed',
    result: null,
    error: {
      code: 'marketplace_unavailable',
      reasonCode: 'mcp_transport_down',
      message: 'Соединение с сервисом сравнения потеряно.',
    },
  });
  const api = new BuywiseApiClient('https://api.example.test', fetcher as typeof fetch);

  await expect(api.pollSearchJob('job-reason-code', { timeoutMs: 10_000 }))
    .rejects.toMatchObject({
      kind: 'backend',
      code: 'marketplace_unavailable',
      reasonCode: 'mcp_transport_down',
    });
});

test('Mobile HTTP errors preserve status, code and reasonCode from the API body', async () => {
  const fetcher = async () => response({
    error: 'Соединение с сервисом сравнения потеряно.',
    code: 'marketplace_unavailable',
    reasonCode: 'mcp_transport_down',
  }, 503);
  const api = new BuywiseApiClient('https://api.example.test', fetcher as typeof fetch);

  await expect(api.searchText({ query: 'смартфоны' }))
    .rejects.toMatchObject({
      kind: 'http',
      status: 503,
      code: 'marketplace_unavailable',
      reasonCode: 'mcp_transport_down',
    });
});
