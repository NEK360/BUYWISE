import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, chmod, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import net from 'node:net';

const entrypointPath = resolve(dirname(fileURLToPath(import.meta.url)), '../../../deployment/backend/entrypoint.sh');
const browserLauncherPath = resolve(dirname(fileURLToPath(import.meta.url)), '../../../deployment/backend/buywise-chromium');
const nginxTemplatePath = resolve(dirname(fileURLToPath(import.meta.url)), '../../../deployment/backend/nginx.conf.template');

test('Render backend entrypoint forces WB API-only env into MCP and stops both children cleanly', async () => {
  const script = await readFile(entrypointPath, 'utf8');
  const browserLauncher = await readFile(browserLauncherPath, 'utf8');
  const nginxTemplate = await readFile(nginxTemplatePath, 'utf8');
  assert.ok(nginxTemplate.startsWith('user www-data www-data;\n'), 'Nginx workers must belong to the group that can read the protected browser auth files');
  assert.match(script, /alias \/usr\/share\/novnc\//, 'noVNC files must be served from the installed package directory');
  assert.doesNotMatch(script, /try_files \$request_filename/, 'Nginx alias routes must not prepend the physical request filename a second time');
  const required = ['export WB_TRANSPORT=api', 'export WB_API_MODE=web', 'export WB_DOM_FALLBACK=0'];
  const mcpStart = script.indexOf('echo "buywise-backend: starting MCP');
  const browserStart = script.indexOf('launch_browser_session /usr/bin/chromium');
  const apiStart = script.indexOf('start_exec_as_api /bin/sh -c "exec $API_CMD"');
  assert.ok(browserStart > 0 && apiStart > browserStart, 'the isolated browser must start before the API');
  assert.ok(script.includes('setpriv --reuid="$BROWSER_UID" --regid="$BROWSER_GID" --clear-groups'));
  assert.match(script, /env -i/);
  assert.match(script, /--no-sandbox/);
  assert.match(script, /setpriv --reuid="\$BROWSER_UID".*--no-new-privs/s);
  assert.match(script, /\/usr\/bin\/Xvfb "\$DISPLAY"/);
  assert.match(script, /Xvfb readiness poll/);
  assert.match(script, /alive\(\)[\s\S]*\/proc\/\$__alive_pid\/status/, 'PID liveness must be checked through procfs rather than signal permission');
  assert.doesNotMatch(script, /kill -0/, 'root supervisor must not require CAP_KILL to observe the separate browser UID');
  assert.match(script, /xauth -q -f "\$XAUTHORITY"/);
  assert.doesNotMatch(script, /\/usr\/bin\/xvfb-run/, 'the supervisor must track Xvfb directly');
  assert.doesNotMatch(script, /Xvfb[^\\n]*-ac/, 'Xvfb must require its private Xauthority cookie');
  assert.match(script, /MCP could not attach to the supervised Chromium instance/);
  assert.match(script, /export WB_DOM_FALLBACK=1/);
  assert.match(script, /mcp_http_ready\(\)/);
  assert.match(script, /api_http_ready\(\)/);
  assert.match(script, /buywise-backend: API HTTP listener is ready/);
  assert.match(script, /mkdir -p \/tmp\/nginx\/body[\s\S]*chown -R www-data:www-data \/tmp\/nginx/);
  assert.match(script, /chmod 0700 \/tmp\/nginx/);
  assert.match(browserLauncher, /Refusing connector-side Chromium launch/);
  assert.match(browserLauncher, /exit 126/);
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
const env = { WB_TRANSPORT: process.env.WB_TRANSPORT, WB_API_MODE: process.env.WB_API_MODE, WB_DOM_FALLBACK: process.env.WB_DOM_FALLBACK };
console.log('WB_MCP_CHILD_ENV=' + JSON.stringify(env));
const server = net.createServer();
server.listen(Number(process.env.MCP_HTTP_PORT), '127.0.0.1');
process.on('SIGTERM', () => server.close(() => { console.log('WB_MCP_CHILD_STOPPED'); process.exit(0); }));
`);
    await writeFile(apiPath, `#!/usr/bin/env node
const env = { WB_TRANSPORT: process.env.WB_TRANSPORT, WB_API_MODE: process.env.WB_API_MODE, WB_DOM_FALLBACK: process.env.WB_DOM_FALLBACK };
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
        BUYWISE_ENTRYPOINT_TEST_MODE: 'true',
        BROWSER_ENABLED: 'false',
        BROWSER_RUNTIME_DIR: resolve(directory, 'runtime'),
      },
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });

    const mcpExpected = `WB_MCP_CHILD_ENV=${JSON.stringify({ WB_TRANSPORT: 'api', WB_API_MODE: 'web', WB_DOM_FALLBACK: '0' })}`;
    const apiExpected = `WB_API_CHILD_ENV=${JSON.stringify({ WB_TRANSPORT: 'api', WB_API_MODE: 'web', WB_DOM_FALLBACK: '0' })}`;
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

test('entrypoint memory snapshot reports cgroup and categorized process RSS without process arguments', async () => {
  const script = await readFile(entrypointPath, 'utf8');
  assert.match(script, /memory_snapshot/);
  assert.match(script, /memory_sample_elapsed/);
  assert.match(script, /-ge 60/);

  const match = script.match(/^memory_snapshot\(\) \{[\s\S]*?^\}/m);
  assert.ok(match, 'entrypoint must define a standalone memory_snapshot function');
  const result = spawnSync('/bin/sh', ['-c', match[0] + '\nmemory_snapshot'], { encoding: 'utf8' });
  assert.equal(result.status, 0, 'memory snapshot shell function failed: ' + result.stderr);
  const line = result.stdout.trim().split('\n').at(-1);
  assert.ok(line, 'memory snapshot must emit one JSON log line');
  const snapshot = JSON.parse(line) as {
    event: string;
    cgroup_current_bytes: number | null;
    cgroup_peak_bytes: number | null;
    cgroup_limit_bytes: number | null;
    cgroup_oom_kill_count: number | null;
    process_rss: Record<string, { processes: number; rss_kib: number }>;
  };
  assert.equal(snapshot.event, 'buywise.memory_snapshot');
  for (const field of ['cgroup_current_bytes', 'cgroup_peak_bytes', 'cgroup_limit_bytes', 'cgroup_oom_kill_count'] as const) {
    assert.ok(snapshot[field] === null || (Number.isSafeInteger(snapshot[field]) && snapshot[field]! >= 0), field + ' must be a non-negative integer or null');
  }
  for (const group of ['chromium', 'python', 'node', 'display_bridge', 'nginx', 'other']) {
    assert.ok(snapshot.process_rss[group], 'missing process RSS group ' + group);
    assert.ok(Number.isInteger(snapshot.process_rss[group].processes));
    assert.ok(Number.isInteger(snapshot.process_rss[group].rss_kib));
  }
  assert.equal('cmdline' in snapshot, false, 'process arguments must not be logged');
  assert.equal('argv' in snapshot, false, 'process arguments must not be logged');
});

