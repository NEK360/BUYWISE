/** Test-only: run the real API entry point as a child process. */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

const apiDir = fileURLToPath(new URL('../..', import.meta.url));

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}

export async function startApi(env: Record<string, string>, options: { captureLogs?: boolean } = {}) {
  const port = await freePort();
  const captureLogs = options.captureLogs === true;
  const stdio = captureLogs ? ['ignore', 'pipe', 'pipe'] as const : 'ignore';
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    cwd: apiDir,
    // Ambient service configuration is blanked so tests can never reach a real backend.
    env: {
      ...process.env,
      MCP_URL: '', MCP_HTTP_AUTH_TOKEN: '', MCP_HTTP_TENANT_ID: '', DATABASE_URL: '', REDIS_URL: '',
      ...env,
      BUYWISE_TEST_DISABLE_GUEST_DAILY_QUOTA: env.BUYWISE_TEST_DISABLE_GUEST_DAILY_QUOTA ?? 'true',
      API_PORT: String(port), LOG_LEVEL: captureLogs ? 'info' : 'silent',
    },
    stdio,
  });
  let logs = '';
  const appendLog = (chunk: Buffer | string) => {
    logs = (logs + chunk.toString()).slice(-256_000);
  };
  if (captureLogs) {
    child.stdout?.on('data', appendLog);
    child.stderr?.on('data', appendLog);
  }
  const base = `http://127.0.0.1:${port}`;
  const stop = async () => {
    if (child.exitCode !== null) return;
    const exited = new Promise((done) => child.once('exit', done));
    child.kill('SIGKILL');
    await exited;
  };
  const waitForLog = async (fragment: string, timeoutMs = 3_000): Promise<string> => {
    const deadline = Date.now() + timeoutMs;
    while (!logs.includes(fragment) && Date.now() < deadline && child.exitCode === null) {
      await new Promise((done) => setTimeout(done, 10));
    }
    if (!logs.includes(fragment)) throw new Error(`API log did not contain ${fragment}`);
    return logs;
  };
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline && child.exitCode === null) {
    try {
      if ((await fetch(`${base}/healthz`)).ok) return { base, stop, waitForLog, get logs() { return logs; } };
    } catch { /* not listening yet */ }
    await new Promise((done) => setTimeout(done, 100));
  }
  await stop();
  throw new Error('test API did not become healthy');
}
