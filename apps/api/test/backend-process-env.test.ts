/**
 * Runtime regression: the real deployment/backend/entrypoint.sh is started with
 * API-only secrets in its environment. Mock MCP and API children report which
 * secret-like variable NAMES they inherited (never values), plus a SHA-256
 * fingerprint of the MCP token, so the test can prove isolation without
 * printing secrets.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, chmod, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import net from 'node:net';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const entrypointPath = resolve(root, 'deployment/backend/entrypoint.sh');

// Synthetic fixture computed at runtime (not a literal), so no secret scanner sees a key-shaped string.
const PRIVATE_KEY_VALUE = Buffer.from('PRIVATE-KEY-MATERIAL-1234567890', 'utf8').toString('base64');
const DB_VALUE = 'postgres://buywise:pw-never-print@db.invalid/buywise';
const HANDOFF_VALUE = 'handoff-secret-never-print-0001';
const GUEST_VALUE = 'guest-hmac-never-print-0002';
const REDIS_VALUE = 'redis://:redis-never-print@cache.invalid:6379/0';
const MCP_TOKEN = 'mcp-token-test-only-0003';
const TENANT = 'tenant-test-only';

const SECRET_VALUES = [PRIVATE_KEY_VALUE, DB_VALUE, HANDOFF_VALUE, GUEST_VALUE, REDIS_VALUE];
const SECRET_NAME_PATTERN = /PRIVATE_KEY|SECRET|PASSWORD|DATABASE|REDIS|KEY/;

// Mock children print only names and a token fingerprint.
const reporter = `const names = Object.keys(process.env).filter((n) => ${SECRET_NAME_PATTERN}.test(n)).sort();
const digest = process.env.MCP_HTTP_AUTH_TOKEN ? require('node:crypto').createHash('sha256').update(process.env.MCP_HTTP_AUTH_TOKEN).digest('hex') : null;
`;

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function baseEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH ?? '/usr/bin:/bin',
    LANG: 'C.UTF-8',
    MCP_HTTP_AUTH_TOKEN: MCP_TOKEN,
    MCP_HTTP_TENANT_ID: TENANT,
    ...extra,
  };
}

test('combined mode: MCP inherits no API-only secret; the API keeps its own', async () => {
  const directory = await mkdtemp(resolve(tmpdir(), 'buywise-process-env-'));
  try {
    const port = await new Promise<number>((done, reject) => {
      const server = net.createServer();
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const p = (server.address() as net.AddressInfo).port;
        server.close(() => done(p));
      });
    });
    const mcpPath = resolve(directory, 'mock-compare-mcp');
    const apiPath = resolve(directory, 'mock-buywise-api');
    // Each mock reports, then exits by itself after a few seconds. The test-mode
    // entrypoint stops once a child exits, so the run is bounded without signals.
    await writeFile(mcpPath, `#!/usr/bin/env node
${reporter}console.log('PROC_ENV mcp ' + JSON.stringify({ names, tokenSha256: digest }));
require('node:net').createServer().listen(Number(process.env.MCP_HTTP_PORT), '127.0.0.1');
setTimeout(() => { console.log('PROC_EXIT mcp'); process.exit(0); }, 6000);
`);
    await writeFile(apiPath, `#!/usr/bin/env node
${reporter}console.log('PROC_ENV api ' + JSON.stringify({ names, tokenSha256: digest }));
setTimeout(() => { console.log('PROC_EXIT api'); process.exit(0); }, 6000);
`);
    await chmod(mcpPath, 0o755);
    await chmod(apiPath, 0o755);

    const result = spawnSync('/bin/sh', [entrypointPath], {
      cwd: root,
      env: baseEnv({
        MCP_HTTP_PORT: String(port),
        COMPARE_MCP_BIN: mcpPath,
        BUYWISE_API_CMD: apiPath,
        BUYWISE_ENTRYPOINT_TEST_MODE: 'true',
        BROWSER_ENABLED: 'false',
        BROWSER_RUNTIME_DIR: resolve(directory, 'runtime'),
        BROWSER_TICKET_PRIVATE_KEY_B64: PRIVATE_KEY_VALUE,
        DATABASE_URL: DB_VALUE,
        BROWSER_HANDOFF_TOKEN_SECRET: HANDOFF_VALUE,
        GUEST_QUOTA_HMAC_SECRET: GUEST_VALUE,
        REDIS_URL: REDIS_VALUE,
      }),
      encoding: 'utf8',
      timeout: 90_000,
    });
    const stdout = result.stdout;
    const stderr = result.stderr;
    const lineOf = (prefix: string) => stdout.split('\n').find((l) => l.startsWith(prefix));
    const mcpLine = lineOf('PROC_ENV mcp ');
    const apiLine = lineOf('PROC_ENV api ');
    assert.ok(mcpLine && apiLine, `children did not report; status=${result.status} stdout=${stdout} stderr=${stderr}`);
    const mcp = JSON.parse(mcpLine!.slice('PROC_ENV mcp '.length)) as { names: string[]; tokenSha256: string | null };
    const api = JSON.parse(apiLine!.slice('PROC_ENV api '.length)) as { names: string[]; tokenSha256: string | null };

    // MCP: no signing key, no database/Redis URL, no HMAC or handoff secrets.
    for (const forbidden of ['BROWSER_TICKET_PRIVATE_KEY_B64', 'DATABASE_URL', 'REDIS_URL', 'BROWSER_HANDOFF_TOKEN_SECRET', 'GUEST_QUOTA_HMAC_SECRET']) {
      assert.ok(!mcp.names.includes(forbidden), `MCP must not inherit ${forbidden}; saw ${mcp.names.join(',')}`);
    }
    assert.equal(mcp.tokenSha256, sha256(MCP_TOKEN), 'MCP must still receive its Bearer token');

    // Combined mode: the API keeps the secrets it needs.
    assert.ok(api.names.includes('BROWSER_TICKET_PRIVATE_KEY_B64'), 'combined API must keep its ticket signing key');
    assert.ok(api.names.includes('DATABASE_URL'));
    assert.equal(api.tokenSha256, sha256(MCP_TOKEN));

    for (const value of SECRET_VALUES) {
      assert.ok(!stdout.includes(value) && !stderr.includes(value), 'a secret value leaked into supervisor output');
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('browser-worker refuses to start while it holds the API ticket signing key', async () => {
  const result = spawnSync('/bin/sh', [entrypointPath], {
    cwd: root,
    env: baseEnv({
      BROWSER_ENABLED: 'true',
      BROWSER_WORKER_ONLY: 'true',
      BROWSER_TICKET_PRIVATE_KEY_B64: PRIVATE_KEY_VALUE,
      BROWSER_TICKET_PUBLIC_KEY_B64: 'AAAA',
      BROWSER_TICKET_AUDIENCE: 'https://browser-worker.buy-wise.ru',
    }),
    encoding: 'utf8',
    timeout: 20_000,
  });
  assert.equal(result.status, 1, `expected fail-closed exit, got ${result.status}: ${result.stderr}`);
  assert.match(result.stderr, /must not be set on a browser-worker/);
  assert.doesNotMatch(result.stdout + result.stderr, /starting MCP|starting loopback browser-ticket verifier/, 'nothing may start before the refusal');
  for (const value of SECRET_VALUES) assert.ok(!(result.stdout + result.stderr).includes(value));
});

test('browser-worker entrypoint still runs its MCP launch path without the private key (static wiring)', async () => {
  const script = await readFile(entrypointPath, 'utf8');
  assert.match(script, /start_mcp_as_app "\$MCP_BIN" &/, 'MCP must be launched through the API-secret stripping helper');
  assert.match(script, /strip_api_only_env\(\) \{/);
  assert.match(script, /\*PRIVATE_KEY\*\|\*_SECRET\|/);
});
