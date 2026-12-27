import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, chmod, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import net from 'node:net';

const entrypointPath = resolve(dirname(fileURLToPath(import.meta.url)), '../../../deployment/backend/entrypoint.sh');

test('Render backend entrypoint forces WB API-only env into MCP and stops both children cleanly', async () => {
  const script = await readFile(entrypointPath, 'utf8');
  const required = ['export WB_TRANSPORT=api', 'export WB_API_MODE=web', 'export WB_DOM_FALLBACK=0'];
  assert.ok(script.includes('export MARKETPLACE_SOURCES="${MARKETPLACE_SOURCES-}"'), 'empty marketplace selection must stay empty and mean all upstream sources');
  const mcpStart = script.indexOf('echo "buywise-backend: starting MCP');
  assert.ok(mcpStart > 0);
  for (const setting of required) {
    const position = script.indexOf(setting);
    assert.ok(position >= 0, `entrypoint must force ${setting}`);
    assert.ok(position < mcpStart, `${setting} must be set before MCP starts`);
  }

  const directory = await mkdtemp(resolve(tmpdir(), 'buywise-entrypoint-'));
  let child: ReturnType<typeof spawn> | undefined;
  let portServer: net.Server | undefined;
  let forceKillTimer: NodeJS.Timeout | undefined;
  try {
    const mcpPath = resolve(directory, 'mock-compare-mcp');
    const apiPath = resolve(directory, 'mock-buywise-api');
    await writeFile(mcpPath, `#!/usr/bin/env node
const net = require('node:net');
const env = { WB_TRANSPORT: process.env.WB_TRANSPORT, WB_API_MODE: process.env.WB_API_MODE, WB_DOM_FALLBACK: process.env.WB_DOM_FALLBACK, MARKETPLACE_SOURCES: process.env.MARKETPLACE_SOURCES };
console.log('WB_MCP_CHILD_ENV=' + JSON.stringify(env));
const server = net.createServer();
server.listen(Number(process.env.MCP_HTTP_PORT), '127.0.0.1');
process.on('SIGTERM', () => server.close(() => { console.log('WB_MCP_CHILD_STOPPED'); process.exit(0); }));
`);
    await writeFile(apiPath, `#!/usr/bin/env node
const env = { WB_TRANSPORT: process.env.WB_TRANSPORT, WB_API_MODE: process.env.WB_API_MODE, WB_DOM_FALLBACK: process.env.WB_DOM_FALLBACK, MARKETPLACE_SOURCES: process.env.MARKETPLACE_SOURCES };
console.log('WB_API_CHILD_ENV=' + JSON.stringify(env));
process.on('SIGTERM', () => { console.log('WB_API_CHILD_STOPPED'); process.exit(0); });
setInterval(() => {}, 1000);
`);
    await chmod(mcpPath, 0o755);
    await chmod(apiPath, 0o755);

    portServer = net.createServer();
    await new Promise<void>((done, reject) => {
      portServer!.once('error', reject);
      portServer!.listen(0, '127.0.0.1', done);
    });
    const port = (portServer.address() as net.AddressInfo).port;
    await new Promise<void>((done, reject) => portServer!.close((error) => error ? reject(error) : done()));
    portServer = undefined;

    child = spawn('/bin/sh', [entrypointPath], {
      cwd: resolve(dirname(fileURLToPath(import.meta.url)), '../../../..'),
      env: {
        ...process.env,
        MCP_HTTP_AUTH_TOKEN: 'test-only-token',
        MCP_HTTP_TENANT_ID: 'test-only-tenant',
        MCP_HTTP_PORT: String(port),
        COMPARE_MCP_BIN: mcpPath,
        BUYWISE_API_CMD: apiPath,
        // Deliberately conflicting inherited settings: the entrypoint must override these.
        WB_TRANSPORT: 'dom',
        WB_API_MODE: 'official',
        WB_DOM_FALLBACK: '1',
        WEB_ORIGINS: 'http://127.0.0.1',
        // Empty means all upstream text-searchable marketplaces, not the old 29-source allowlist.
        MARKETPLACE_SOURCES: '',
      },
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });

    const mcpExpected = `WB_MCP_CHILD_ENV=${JSON.stringify({ WB_TRANSPORT: 'api', WB_API_MODE: 'web', WB_DOM_FALLBACK: '0', MARKETPLACE_SOURCES: '' })}`;
    const apiExpected = `WB_API_CHILD_ENV=${JSON.stringify({ WB_TRANSPORT: 'api', WB_API_MODE: 'web', WB_DOM_FALLBACK: '0', MARKETPLACE_SOURCES: '' })}`;
    const outputDeadline = Date.now() + 10_000;
    while ((!stdout.includes(mcpExpected) || !stdout.includes(apiExpected)) && Date.now() < outputDeadline && child.exitCode === null) {
      await new Promise((done) => setTimeout(done, 20));
    }
    assert.ok(stdout.includes(mcpExpected), `MCP child did not receive API-only settings. stdout=${stdout} stderr=${stderr}`);
    assert.ok(stdout.includes(apiExpected), 'API supervisor child should inherit the same environment');

    const closed = once(child, 'close');
    child.kill('SIGTERM');
    forceKillTimer = setTimeout(() => {
      if (child?.pid && child.exitCode === null) {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
      }
    }, 12_000);
    const [code] = await closed;
    clearTimeout(forceKillTimer);
    forceKillTimer = undefined;

    assert.equal(code, 0, `entrypoint should stop cleanly: ${stderr}`);
    assert.ok(stdout.includes('WB_MCP_CHILD_STOPPED'), 'mock MCP child should handle shutdown');
    assert.ok(stdout.includes('WB_API_CHILD_STOPPED'), 'API child should handle shutdown');
    assert.match(stderr, /Wildberries forced to public API; Chrome\/CDP fallback disabled/);
    assert.match(stderr, /termination signal received, stopping children/);
    assert.doesNotMatch(stderr, /test-only-token|test-only-tenant/);
  } finally {
    if (forceKillTimer) clearTimeout(forceKillTimer);
    if (child && child.exitCode === null && child.pid) {
      try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
      await once(child, 'close');
    }
    if (portServer?.listening) await new Promise<void>((done) => portServer!.close(() => done()));
    await rm(directory, { recursive: true, force: true });
  }
});
