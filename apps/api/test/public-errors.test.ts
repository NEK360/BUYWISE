import assert from 'node:assert/strict';
import test from 'node:test';
import { publicErrorCode, reasonCodeFor, PUBLIC_MARKETPLACE_UNAVAILABLE } from '../src/search/public-errors.ts';

test('MCP failure reasons map to the stable public marketplace code with the cause kept as reason', () => {
  for (const reason of ['mcp_call_timeout', 'mcp_transport_down', 'mcp_dns_error', 'mcp_remote_error']) {
    assert.equal(publicErrorCode(reason), PUBLIC_MARKETPLACE_UNAVAILABLE);
    assert.equal(reasonCodeFor(reason), reason);
  }
});

test('non-MCP codes pass through unchanged and carry no reason', () => {
  for (const code of ['mcp_not_configured', 'search_busy', 'invalid_sources', 'marketplace_unavailable']) {
    assert.equal(publicErrorCode(code), code);
    assert.equal(reasonCodeFor(code), undefined);
  }
});
