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

export async function startApi(env: Record<string, string>) {
  const port = await freePort();
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    cwd: apiDir,
    // Ambient service configuration is blanked so tests can never reach a real backend.
    env: {
      ...process.env,
      MCP_URL: '', MCP_HTTP_AUTH_TOKEN: '', MCP_HTTP_TENANT_ID: '', DATABASE_URL: '', REDIS_URL: '',
      ...env, API_PORT: String(port), LOG_LEVEL: 'silent',
    },
    stdio: 'ignore',
  });
  const base = `http://127.0.0.1:${port}`;
  const stop = async () => {
    if (child.exitCode !== null) return;
    const exited = new Promise((done) => child.once('exit', done));
    child.kill('SIGKILL');
    await exited;
  };
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline && child.exitCode === null) {
    try {
      if ((await fetch(`${base}/healthz`)).ok) return { base, stop };
    } catch { /* not listening yet */ }
    await new Promise((done) => setTimeout(done, 100));
  }
  await stop();
  throw new Error('test API did not become healthy');
}
