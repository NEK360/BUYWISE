import { readFile } from 'node:fs/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport, StreamableHTTPError } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  ALLOWED_MCP_METHODS,
  REQUIRED_LISTED_TOOLS,
  assertAllowedApiPath,
  assertAllowedMcpMethod,
  assertInternalHttpUrl,
  assertToolInvocationDisabled,
  hasIpv4DefaultRoute,
  hasIpv6DefaultRoute,
} from './smoke-policy.mjs';

const token = process.env.MCP_HTTP_AUTH_TOKEN;
const tenant = process.env.MCP_HTTP_TENANT_ID;
if (!token || !tenant) throw new Error('Ephemeral MCP test identity is missing');

const mcpUrl = assertInternalHttpUrl(process.env.MCP_URL, {
  hostname: 'mcp', port: 8000, pathname: '/mcp',
});
const apiUrl = assertInternalHttpUrl(process.env.API_URL, {
  hostname: 'api', port: 3001, pathname: '/',
});

async function assertNoDefaultRoute() {
  const v4 = await readFile('/proc/net/route', 'utf8');
  if (hasIpv4DefaultRoute(v4)) throw new Error('IPv4 default route is present');
  const v6 = await readFile('/proc/net/ipv6_route', 'utf8');
  if (hasIpv6DefaultRoute(v6)) throw new Error('IPv6 default route is present');
}

function createClient(headers) {
  const client = new Client({ name: 'buywise-stage17-b3-smoke', version: '1.0.0' }, { capabilities: {} });
  const transport = new StreamableHTTPClientTransport(mcpUrl, {
    requestInit: { headers, signal: AbortSignal.timeout(12_000) },
  });
  return { client, transport };
}

async function expectInitializationDenied(label, headers) {
  assertAllowedMcpMethod('initialize');
  assertAllowedMcpMethod('notifications/initialized');
  const { client, transport } = createClient(headers);
  let rejection;
  try {
    await client.connect(transport);
  } catch (error) {
    rejection = error;
  } finally {
    await client.close().catch(() => undefined);
    await transport.close().catch(() => undefined);
  }
  if (!(rejection instanceof StreamableHTTPError) || ![401, 403].includes(rejection.code)) {
    throw new Error(`${label}: expected an HTTP authorization denial`);
  }
  console.log(`${label}: rejected as expected`);
}

async function fetchApi(pathname) {
  assertAllowedApiPath(pathname);
  const response = await fetch(new URL(pathname, apiUrl), {
    method: 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
    headers: { accept: 'application/json' },
  });
  return response;
}

async function waitForApi() {
  for (let attempt = 0; attempt < 24; attempt += 1) {
    try {
      const response = await fetchApi('/healthz');
      if (response.ok) return;
    } catch {
      // Bounded retry against the fixed internal API service only.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('Internal API readiness check failed');
}

async function main() {
  // This is the first runtime check in the smoke container. If route isolation
  // cannot be verified, no API or MCP protocol request is attempted.
  await assertNoDefaultRoute();
  console.log('Network route guard: passed');

  await expectInitializationDenied('No bearer token', { 'X-MCP-Tenant': tenant });
  await expectInitializationDenied('Incorrect bearer token', {
    Authorization: 'Bearer invalid-stage17-b3-test-credential',
    'X-MCP-Tenant': tenant,
  });
  await expectInitializationDenied('Incorrect tenant', {
    Authorization: `Bearer ${token}`,
    'X-MCP-Tenant': `${tenant}-wrong`,
  });
  await expectInitializationDenied('No MCP tenant', {
    Authorization: `Bearer ${token}`,
  });

  assertAllowedMcpMethod('initialize');
  assertAllowedMcpMethod('notifications/initialized');
  const { client, transport } = createClient({
    Authorization: `Bearer ${token}`,
    'X-MCP-Tenant': tenant,
  });
  let tools;
  try {
    await client.connect(transport);
    assertAllowedMcpMethod('tools/list');
    tools = (await client.listTools()).tools;
  } finally {
    await client.close().catch(() => undefined);
    await transport.close().catch(() => undefined);
  }

  if (!Array.isArray(tools) || tools.length === 0) throw new Error('MCP tools/list returned no tools');
  const byName = new Map();
  for (const tool of tools) {
    if (!tool || typeof tool.name !== 'string' || !tool.name || byName.has(tool.name)) {
      throw new Error('MCP tools/list returned an invalid tool entry');
    }
    if (!tool.inputSchema || typeof tool.inputSchema !== 'object' || Array.isArray(tool.inputSchema)) {
      throw new Error('MCP tool schema is missing or invalid');
    }
    byName.set(tool.name, tool);
  }
  for (const required of REQUIRED_LISTED_TOOLS) {
    if (!byName.has(required)) throw new Error('A required compare tool is missing from tools/list');
  }
  // The direct smoke MCP client has no tools/call implementation. The one
  // compare_sources invocation is intentionally mediated by the exact API route
  // allowlisted below; no other MCP tool is invoked.
  console.log(`MCP initialize/tools/list: passed (${tools.length} schemas)`);

  await waitForApi();
  const health = await fetchApi('/healthz');
  const healthBody = await health.json();
  if (health.status !== 200 || healthBody.status !== 'ok' || healthBody.service !== 'buywise-api') {
    throw new Error('API health check failed');
  }

  const status = await fetchApi('/api/status');
  const statusText = await status.text();
  if (statusText.includes(token)) throw new Error('MCP credential appeared in an API response');
  let statusBody;
  try {
    statusBody = JSON.parse(statusText);
  } catch {
    throw new Error('API status response was not valid JSON');
  }
  if (status.status !== 200 || statusBody.services?.mcp !== 'ready'
      || statusBody.services?.compare !== 'ready'
      || !Array.isArray(statusBody.mcpToolNames)) {
    throw new Error('API-to-MCP status check failed');
  }
  for (const required of REQUIRED_LISTED_TOOLS) {
    if (!statusBody.mcpToolNames.includes(required)) throw new Error('API status omitted a required MCP tool');
  }
  console.log('API /healthz and /api/status: passed');

  // The API route invokes only compare_sources, whose upstream implementation
  // returns static installation/capability metadata and does not search stores.
  const inventory = await fetchApi('/api/marketplaces');
  const inventoryText = await inventory.text();
  if (inventoryText.includes(token) || inventoryText.includes(tenant)) {
    throw new Error('MCP credential appeared in the marketplace inventory response');
  }
  let inventoryBody;
  try {
    inventoryBody = JSON.parse(inventoryText);
  } catch {
    throw new Error('Marketplace inventory response was not valid JSON');
  }
  if (inventory.status !== 200 || !Array.isArray(inventoryBody.installed)
      || !Array.isArray(inventoryBody.searchable) || inventoryBody.liveHealthChecked !== false
      || !inventoryBody.installed.includes('wildberries')
      || !inventoryBody.searchable.includes('wildberries')) {
    throw new Error('API marketplace inventory check failed');
  }
  console.log('API /api/marketplaces: passed (compare_sources metadata only)');

  // Defensive policy assertion: no direct MCP tool invocation is permitted here.
  try {
    assertToolInvocationDisabled();
  } catch {
    console.log(`Direct MCP tools/call remains disabled (${ALLOWED_MCP_METHODS.length} direct protocol methods only)`);
    return;
  }
  throw new Error('MCP tool-call guard unexpectedly allowed invocation');
}

main().catch(() => {
  // Never print request objects, response bodies, credentials, or raw SDK errors.
  console.error('Stage 17-B3 smoke failed; details are intentionally redacted.');
  process.exitCode = 1;
});
