export const ALLOWED_MCP_METHODS = Object.freeze([
  'initialize',
  'notifications/initialized',
  'tools/list',
]);

export const ALLOWED_API_PATHS = Object.freeze([
  '/healthz',
  '/api/status',
  '/api/marketplaces',
]);

export const REQUIRED_LISTED_TOOLS = Object.freeze([
  'compare_prices',
  'compare_from_url',
  'compare_basket',
]);

export function assertAllowedMcpMethod(method) {
  if (!ALLOWED_MCP_METHODS.includes(method)) {
    throw new Error('MCP method is not allowed in this smoke test');
  }
}

export function assertToolInvocationDisabled() {
  throw new Error('MCP tools/call is disabled in this smoke test');
}

export function assertAllowedApiPath(pathname) {
  if (!ALLOWED_API_PATHS.includes(pathname)) {
    throw new Error('API path is not allowed in this smoke test');
  }
}

export function assertInternalHttpUrl(raw, { hostname, port, pathname }) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('Invalid internal service URL');
  }
  if (url.protocol !== 'http:' || url.hostname !== hostname || url.port !== String(port)
      || url.pathname !== pathname || url.username || url.password || url.search || url.hash) {
    throw new Error('URL is outside the fixed Compose service allowlist');
  }
  return url;
}

export function hasIpv4DefaultRoute(routeTable) {
  return routeTable.split(/\r?\n/).slice(1).some((line) => {
    const fields = line.trim().split(/\s+/);
    return fields.length >= 8 && fields[1] === '00000000' && fields[7] === '00000000';
  });
}

export function hasIpv6DefaultRoute(routeTable) {
  return routeTable.split(/\r?\n/).some((line) => {
    const fields = line.trim().split(/\s+/);
    return fields.length >= 10 && /^0{32}$/i.test(fields[0]) && fields[1] === '00';
  });
}
