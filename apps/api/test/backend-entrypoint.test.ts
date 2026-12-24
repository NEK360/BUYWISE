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

test('Render backend entrypoint enforces WB API-only mode and passes it to child processes', async () => {
  const script = await readFile(entrypointPath, 'utf8');
  const required = ['export WB_TRANSPORT=api', 'export WB_API_MODE=web', 'export WB_DOM_FALLBACK=0'];
  const mcpStart = script.indexOf('echo "buywise-backend: starting MCP');
  assert.ok(mcpStart > 0);
  for (const setting of required) { const position = script.indexOf(setting); assert.ok(position >= 0); assert.ok(position < mcpStart); }
  const directory = await mkdtemp(resolve(tmpdir(), 'buywise-entrypoint-'));
  let child; let portServer;
  try {
    const mcpPath = resolve(directory, 'mock-compare-mcp'); const apiPath = resolve(directory, 'mock-buywise-api');
    await writeFile(mcpPath, "#!/usr/bin/env node\nconst net = require('node:net');\nconst server = net.createServer();\nserver.listen(Number(process.env.MCP_HTTP_PORT), '127.0.0.1');\nprocess.on('SIGTERM', () => server.close(() => process.exit(0)));\n");
    await writeFile(apiPath, "#!/usr/bin/env node\nconsole.log('WB_CHILD_ENV=' + JSON.stringify({ WB_TRANSPORT: process.env.WB_TRANSPORT, WB_API_MODE: process.env.WB_API_MODE, WB_DOM_FALLBACK: process.env.WB_DOM_FALLBACK }));\n");
    await chmod(mcpPath, 0o755); await chmod(apiPath, 0o755);
    portServer = net.createServer();
    await new Promise((done, reject) => { portServer.once('error', reject); portServer.listen(0, '127.0.0.1', done); });
    const port = portServer.address().port;
    await new Promise((done, reject) => portServer.close(error => error ? reject(error) : done())); portServer = undefined;
    child = spawn('/bin/sh', [entrypointPath], { cwd: resolve(dirname(fileURLToPath(import.meta.url)), '../../../..'), env: { ...process.env, MCP_HTTP_AUTH_TOKEN: 'test-only-token', MCP_HTTP_TENANT_ID: 'test-only-tenant', MCP_HTTP_PORT: String(port), COMPARE_MCP_BIN: mcpPath, BUYWISE_API_CMD: apiPath, WB_TRANSPORT: 'dom', WB_API_MODE: 'official', WB_DOM_FALLBACK: '1', WEB_ORIGINS: 'http://127.0.0.1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = ''; let stderr = '';
    child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; }); child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    const timer = setTimeout(() => child.kill('SIGKILL'), 12000); const [code] = await once(child, 'close'); clearTimeout(timer);
    assert.ok(stdout.includes(JSON.stringify({ WB_TRANSPORT: 'api', WB_API_MODE: 'web', WB_DOM_FALLBACK: '0' })));
    assert.equal(code, 1); assert.match(stderr, /Wildberries forced to public API/);
  } finally { if (child && child.exitCode === null) child.kill('SIGKILL'); if (portServer && portServer.listening) await new Promise(done => portServer.close(() => done())); await rm(directory, { recursive: true, force: true }); }
});
