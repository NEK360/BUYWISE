import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, chmod, rm, readFile } from 'node:fs/promises';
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
  assert.match(script, /CHROME_RENDERER_PROCESS_LIMIT="\$\{CHROME_RENDERER_PROCESS_LIMIT:-2\}"/);
  assert.match(script, /--renderer-process-limit="\$CHROME_RENDERER_PROCESS_LIMIT"/);
  assert.match(script, /setpriv --reuid="\$BROWSER_UID".*--no-new-privs/s);
  assert.match(script, /\/usr\/bin\/Xvfb "\$DISPLAY"/);
  assert.match(script, /Xvfb readiness poll/);
  assert.match(script, /alive\(\)[\s\S]*\/proc\/\$__alive_pid\/status/, 'PID liveness must be checked through procfs rather than signal permission');
  assert.doesNotMatch(script, /kill -0/, 'root supervisor must not require CAP_KILL to observe the separate browser UID');
  assert.match(script, /xauth -q -f "\$XAUTHORITY"/);
  assert.doesNotMatch(script, /\/usr\/bin\/xvfb-run/, 'the supervisor must track Xvfb directly');
  assert.doesNotMatch(script, /Xvfb[^\\n]*-ac/, 'Xvfb must require its private Xauthority cookie');
  assert.match(script, /MCP could not attach to the supervised Chromium instance/);
  assert.match(script, /browser_process_started\(\)/);
  assert.match(script, /browser_process_exited\(\)/);
  assert.match(script, /"browser\.process\.started"/);
  assert.match(script, /"browser\.process\.exited"/);
  assert.match(script, /CHROME_PID=\$!/, 'the supervisor must track its single headed Chromium PID');
  assert.match(script, /! check_browser_children/, 'the worker loop must identify browser/display child health failures');
  assert.match(script, /\$CHROME_PID/, 'graceful shutdown must include Chromium in its tracked PID set');
  assert.match(script, /export CHROME_HEADLESS=0/);
  assert.match(script, /x11vnc/);
  assert.match(script, /websockify/);

  assert.match(script, /browser_process_started\(\)/, 'the supervisor must record process starts');
  assert.match(script, /browser_process_exited\(\)/, 'the supervisor must record child exit diagnostics');
  assert.match(script, /"browser\.process\.started"/);
  assert.match(script, /"browser\.process\.exited"/);
  assert.match(script, /CHROME_PID=\$!/, 'the headed Chromium PID must be tracked by the supervisor');
  assert.match(script, /! check_browser_children/, 'the worker loop must identify which supervised browser child became unhealthy');
  assert.match(script, /"\$CHROME_PID"/, 'graceful shutdown must wait for the supervised Chromium process');
  assert.match(script, /CHROME_HEADLESS=0|export CHROME_HEADLESS=0/);
  assert.match(script, /x11vnc/);
  assert.match(script, /websockify/);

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

test('entrypoint memory snapshot supports cgroup v1/v2 and tolerates missing stats', async () => {
  const script = await readFile(entrypointPath, 'utf8');
  assert.match(script, /memory_snapshot/);
  assert.match(script, /memory_sample_elapsed/);
  assert.match(script, /-ge 60/);

  const match = script.match(/^memory_snapshot\(\) \{[\s\S]*?^\}/m);
  assert.ok(match, 'entrypoint must define a standalone memory_snapshot function');

  const directory = await mkdtemp(resolve(tmpdir(), 'buywise-memory-snapshot-'));
  const procRoot = resolve(directory, 'proc');
  const chromiumStatus = resolve(procRoot, '101', 'status');
  const pythonStatus = resolve(procRoot, '102', 'status');
  const displayStatus = resolve(procRoot, '103', 'status');

  const runSnapshot = (cgroupRoot: string, processRoot: string) => {
    const result = spawnSync('/bin/sh', ['-c', match![0] + '\nmemory_snapshot'], {
      encoding: 'utf8',
      env: {
        ...process.env,
        BUYWISE_CGROUP_ROOT: cgroupRoot,
        BUYWISE_PROC_ROOT: processRoot,
      },
    });
    assert.equal(result.status, 0, 'memory snapshot shell function failed: ' + result.stderr);
    const line = result.stdout.trim().split('\n').at(-1);
    assert.ok(line, 'memory snapshot must emit one JSON log line');
    return JSON.parse(line) as {
      event: string;
      cgroup_current_bytes: number | null;
      cgroup_peak_bytes: number | null;
      cgroup_limit_bytes: number | null;
      cgroup_oom_kill_count: number | null;
      process_rss: Record<string, { processes: number; rss_kib: number }>;
    };
  };

  try {
    await mkdir(dirname(chromiumStatus), { recursive: true });
    await mkdir(dirname(pythonStatus), { recursive: true });
    await mkdir(dirname(displayStatus), { recursive: true });
    await writeFile(chromiumStatus, 'Name:\tchromium\nVmRSS:\t10000 kB\n');
    await writeFile(pythonStatus, 'Name:\tcompare-mcp\nVmRSS:\t40000 kB\n');
    await writeFile(displayStatus, 'Name:\tx11vnc\nVmRSS:\t3000 kB\n');

    const cgroupV2 = resolve(directory, 'cgroup-v2');
    await mkdir(cgroupV2, { recursive: true });
    await writeFile(resolve(cgroupV2, 'memory.current'), '268435456\n');
    await writeFile(resolve(cgroupV2, 'memory.peak'), '350000000\n');
    await writeFile(resolve(cgroupV2, 'memory.max'), '536870912\n');
    await writeFile(resolve(cgroupV2, 'memory.events'), 'low 0\nhigh 0\nmax 0\noom 0\noom_kill 2\n');

    const v2 = runSnapshot(cgroupV2, procRoot);
    assert.equal(v2.event, 'buywise.memory_snapshot');
    assert.equal(v2.cgroup_current_bytes, 268435456);
    assert.equal(v2.cgroup_peak_bytes, 350000000);
    assert.equal(v2.cgroup_limit_bytes, 536870912);
    assert.equal(v2.cgroup_oom_kill_count, 2);
    assert.deepEqual(v2.process_rss.chromium, { processes: 1, rss_kib: 10000 });
    assert.deepEqual(v2.process_rss.python, { processes: 1, rss_kib: 40000 });
    assert.deepEqual(v2.process_rss.display_bridge, { processes: 1, rss_kib: 3000 });

    const cgroupV1 = resolve(directory, 'cgroup-v1');
    const v1Memory = resolve(cgroupV1, 'memory');
    await mkdir(v1Memory, { recursive: true });
    await writeFile(resolve(v1Memory, 'memory.usage_in_bytes'), '70000000\n');
    await writeFile(resolve(v1Memory, 'memory.max_usage_in_bytes'), '80000000\n');
    await writeFile(resolve(v1Memory, 'memory.limit_in_bytes'), '536870912\n');

    const v1 = runSnapshot(cgroupV1, procRoot);
    assert.equal(v1.cgroup_current_bytes, 70000000);
    assert.equal(v1.cgroup_peak_bytes, 80000000);
    assert.equal(v1.cgroup_limit_bytes, 536870912);
    assert.equal(v1.cgroup_oom_kill_count, null);

    await writeFile(resolve(v1Memory, 'memory.limit_in_bytes'), '9223372036854771712\n');
    const v1Unlimited = runSnapshot(cgroupV1, procRoot);
    assert.equal(v1Unlimited.cgroup_limit_bytes, null, 'the cgroup v1 unlimited sentinel must not be reported as a real limit');

    const unavailable = runSnapshot(resolve(directory, 'missing-cgroup'), resolve(directory, 'missing-proc'));
    assert.equal(unavailable.cgroup_current_bytes, null);
    assert.equal(unavailable.cgroup_peak_bytes, null);
    assert.equal(unavailable.cgroup_limit_bytes, null);
    assert.equal(unavailable.cgroup_oom_kill_count, null);
    for (const group of ['chromium', 'python', 'node', 'display_bridge', 'nginx', 'other']) {
      assert.deepEqual(unavailable.process_rss[group], { processes: 0, rss_kib: 0 });
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});




test('browser child exit logger emits structured process, pid, exit code and reason', async () => {
  const script = await readFile(entrypointPath, 'utf8');
  const extractFunction = (name: string): string | undefined => {
    const start = script.indexOf(`${name}() {`);
    const end = start >= 0 ? script.indexOf(String.fromCharCode(10) + '}', start) : -1;
    return start >= 0 && end >= 0 ? script.slice(start, end + 2) : undefined;
  };
  const alive = extractFunction('alive');
  const reporter = extractFunction('browser_process_exited');
  assert.ok(alive, 'the supervisor must expose its procfs PID liveness check');
  assert.ok(reporter, 'the supervisor must expose structured child-exit diagnostics');

  const result = spawnSync('/bin/sh', ['-c', `#!/bin/sh
set -eu
${alive}
${reporter}
sleep 10 &
child_pid=$!
kill -TERM "$child_pid"
sleep 0.05
browser_process_exited xvfb "$child_pid" process_exited
`], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const event = result.stdout.trim().split(String.fromCharCode(10)).at(-1) ?? '';
  const parsed = JSON.parse(event) as { event: string; process: string; pid: number; exit_code: string; reason: string };
  assert.equal(parsed.event, 'browser.process.exited');
  assert.equal(parsed.process, 'xvfb');
  assert.ok(parsed.pid > 0);
  assert.equal(parsed.exit_code, '143');
  assert.equal(parsed.reason, 'process_exited');
});

test('public Nginx templates keep the internal verifier private and bind ticket exchange to its URL', async () => {
  const backendRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../deployment/backend');
  const normal = await readFile(resolve(backendRoot, 'nginx.conf.template'), 'utf8');
  const worker = await readFile(resolve(backendRoot, 'nginx-browser-worker.conf.template'), 'utf8');
  for (const template of [normal, worker]) {
    assert.match(template, /location = \/api\/internal\/browser-auth \{ return 404; \}/);
    assert.match(template, /location = \/api\/internal \{ return 404; \}/);
    assert.match(template, /location \^~ \/api\/internal\/ \{ return 404; \}/);
  }
  assert.match(worker, /location = \/_browser_ticket_auth \{[\s\S]*?proxy_set_header Authorization "";/);
  assert.match(worker, /proxy_set_header X-Original-URI \$request_uri;/);
  assert.doesNotMatch(worker, /Set-Cookie "buywise_browser_access=\$arg_ticket[^\n]*always/);
  assert.match(worker, /location = \/mcp \{[\s\S]*?proxy_set_header X-MCP-Tenant \$http_x_mcp_tenant;/);
});
