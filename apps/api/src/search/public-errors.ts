/**
 * Public wire contract for marketplace failures.
 *
 * Clients have always received `code: 'marketplace_unavailable'` for an
 * upstream MCP failure. Internally the API distinguishes timeout, transport,
 * DNS and remote-refusal failures (they drive retry and group status logic).
 * Those internal codes are mapped here so the public `code` stays stable and
 * the detailed cause travels separately as `reasonCode`.
 */
export const PUBLIC_MARKETPLACE_UNAVAILABLE = 'marketplace_unavailable';

const MCP_FAILURE_REASONS: ReadonlySet<string> = new Set([
  'mcp_call_timeout',
  'mcp_transport_down',
  'mcp_dns_error',
  'mcp_remote_error',
]);

export function publicErrorCode(code: string): string {
  return MCP_FAILURE_REASONS.has(code) ? PUBLIC_MARKETPLACE_UNAVAILABLE : code;
}

/** Returns the detailed MCP failure reason, or undefined for non-MCP codes. */
export function reasonCodeFor(code: string): string | undefined {
  return MCP_FAILURE_REASONS.has(code) ? code : undefined;
}
