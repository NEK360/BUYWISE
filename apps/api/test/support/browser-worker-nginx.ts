/**
 * Real-process harness for the Browser Worker ticket exchange.
 *
 * Starts the actual Nginx binary with the rendered deployment template and the
 * actual browser-ticket verifier (apps/api/src/browser-ticket-verifier.ts) as a
 * child process, so tests exercise the real Nginx phase order, the real verifier
 * and the real SQLite replay store. Nothing here is mocked.
 *
 * Only paths and ports are rewritten when rendering the template; directives,
 * locations and headers are used exactly as shipped.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { generateKeyPairSync, randomUUID, type KeyObject } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { signBrowserWorkerTicket } from '../../src/browser-ticket.js';

const here = dirname(fileURLToPath(import.meta.url));
export const repoRoot = resolve(here, '../../../..');
export const TEMPLATE_PATH = resolve(repoRoot, 'deployment/backend/nginx-browser-worker.conf.template');
export const VERIFIER_SRC = resolve(repoRoot, 'apps/api/src/browser-ticket-verifier.ts');
export const API_DIR = resolve(repoRoot, 'apps/api');
export const WORKER_AUDIENCE = 'https://browser.buywise.test';

/** Nginx binary: NGINX_BIN, else `nginx` on PATH. Returns null when none is available. */
export function findNginx(): string | null {
  if (process.env.NGINX_BIN) return existsSync(process.env.NGINX_BIN) ? process.env.NGINX_BIN : null;
  for (const dir of (process.env.PATH ?? '').split(':')) {
    const candidate = join(dir, 'nginx');
    if (dir && existsSync(candidate)) return candidate;
  }
  return null;
}

export interface KeyMaterial {
  privateKey: KeyObject;
  publicKeyB64: string;
}

export function makeKeyMaterial(): KeyMaterial {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return {
    privateKey,
    publicKeyB64: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
  };
}

export function otherPrivateKey(): KeyObject {
  return generateKeyPairSync('ed25519').privateKey;
}

export interface MintOptions {
  audience?: string;
  issuedAtMs?: number;
  lifetimeMs?: number;
  jobId?: string;
  privateKey: KeyObject;
}

/** Mint a browser exchange ticket with the production signer. */
export function mintTicket(options: MintOptions): string {
  const issuedAtMs = options.issuedAtMs ?? Date.now();
  const lifetimeMs = options.lifetimeMs ?? 60_000;
  return signBrowserWorkerTicket({
    jobId: options.jobId ?? randomUUID(),
    audience: options.audience ?? WORKER_AUDIENCE,
    issuedAtMs,
    expiresAtMs: issuedAtMs + lifetimeMs,
    privateKey: options.privateKey,
  });
}

export async function freePort(): Promise<number> {
  return await new Promise<number>((done, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address() as net.AddressInfo;
      server.close(() => done(address.port));
    });
  });
}

async function waitForPort(port: number, isAlive: () => boolean, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isAlive()) throw new Error(`process on port ${port} exited before it listened`);
    const open = await new Promise<boolean>((done) => {
      const socket = net.connect({ host: '127.0.0.1', port }, () => {
        socket.end();
        done(true);
      });
      socket.once('error', () => done(false));
    });
    if (open) return;
    await new Promise((done) => setTimeout(done, 50));
  }
  throw new Error(`port ${port} did not start listening`);
}

export interface RunningProcess {
  child: ChildProcess;
  output: () => string;
  stop: () => Promise<void>;
}

function track(child: ChildProcess): RunningProcess {
  let buffer = '';
  child.stdout?.on('data', (chunk: Buffer) => (buffer += chunk.toString('utf8')));
  child.stderr?.on('data', (chunk: Buffer) => (buffer += chunk.toString('utf8')));
  return {
    child,
    output: () => buffer,
    stop: async () => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const exited = new Promise<void>((done) => child.once('exit', () => done()));
      child.kill('SIGTERM');
      const timer = setTimeout(() => child.kill('SIGKILL'), 5_000);
      await exited;
      clearTimeout(timer);
    },
  };
}

export interface VerifierOptions {
  publicKeyB64: string;
  replayDbPath: string;
  port: number;
  audience?: string;
}

/** Start the real verifier on loopback. Resolves once it listens. */
export async function startVerifier(options: VerifierOptions): Promise<RunningProcess> {
  const child = spawn(process.execPath, ['--import', 'tsx', VERIFIER_SRC], {
    cwd: API_DIR,
    env: {
      PATH: process.env.PATH ?? '/usr/bin:/bin',
      HOME: process.env.HOME ?? tmpdir(),
      BROWSER_TICKET_PUBLIC_KEY_B64: options.publicKeyB64,
      BROWSER_TICKET_AUDIENCE: options.audience ?? WORKER_AUDIENCE,
      BROWSER_TICKET_REPLAY_DB: options.replayDbPath,
      BROWSER_TICKET_VERIFIER_PORT: String(options.port),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const running = track(child);
  await waitForPort(options.port, () => child.exitCode === null && child.signalCode === null);
  return running;
}

/** Start the real verifier and expect it to refuse to start. Returns its exit code and output. */
export async function runVerifierExpectingExit(options: VerifierOptions): Promise<{ code: number | null; output: string }> {
  const child = spawn(process.execPath, ['--import', 'tsx', VERIFIER_SRC], {
    cwd: API_DIR,
    env: {
      PATH: process.env.PATH ?? '/usr/bin:/bin',
      HOME: process.env.HOME ?? tmpdir(),
      BROWSER_TICKET_PUBLIC_KEY_B64: options.publicKeyB64,
      BROWSER_TICKET_AUDIENCE: options.audience ?? WORKER_AUDIENCE,
      BROWSER_TICKET_REPLAY_DB: options.replayDbPath,
      BROWSER_TICKET_VERIFIER_PORT: String(options.port),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const running = track(child);
  const code = await new Promise<number | null>((done) => {
    const timer = setTimeout(() => child.kill('SIGKILL'), 30_000);
    child.once('exit', (exitCode) => {
      clearTimeout(timer);
      done(exitCode);
    });
  });
  return { code, output: running.output() };
}

/**
 * Render the shipped template for a local run. Only paths, the listen port and the
 * verifier port change; every directive, location and header is kept verbatim.
 */
export function renderTemplate(template: string, options: { dir: string; port: number; verifierPort: number }): string {
  const { dir, port, verifierPort } = options;
  let conf = template
    .replace(/^user .*\n/m, '')
    .replace(/^\s*include \/etc\/nginx\/mime\.types;\n/m, '')
    .replace('pid /tmp/nginx.pid;', `pid ${dir}/nginx.pid;`)
    .replace(/\/tmp\/nginx\//g, `${dir}/tmp/`)
    .replace(/\$\{PORT\}/g, String(port))
    .replace(/127\.0\.0\.1:3002\//g, `127.0.0.1:${verifierPort}/`);
  if (conf.includes('${')) throw new Error('unrendered template placeholder left in nginx config');
  // Node passes child stdio as sockets, which nginx cannot open as /dev/stdout.
  conf = conf
    .replace('error_log stderr notice;', `error_log ${dir}/error.log notice;`)
    .replace('access_log /dev/stdout;', `access_log ${dir}/access.log;`);
  return conf;
}

export interface NginxOptions {
  nginxBin: string;
  dir: string;
  port: number;
  verifierPort: number;
  template?: string;
}

/** Start the real Nginx binary with the rendered template. Resolves once it listens. */
export async function startNginx(options: NginxOptions): Promise<RunningProcess & { confPath: string }> {
  for (const sub of ['logs', 'tmp/body', 'tmp/proxy', 'tmp/fastcgi', 'tmp/uwsgi', 'tmp/scgi']) {
    mkdirSync(join(options.dir, sub), { recursive: true });
  }
  const confPath = join(options.dir, 'nginx.conf');
  const template = options.template ?? readFileSync(TEMPLATE_PATH, 'utf8');
  writeFileSync(confPath, renderTemplate(template, options), { mode: 0o600 });
  const child = spawn(options.nginxBin, ['-p', options.dir, '-c', confPath, '-g', 'daemon off;'], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const running = track(child);
  try {
    await waitForPort(options.port, () => child.exitCode === null && child.signalCode === null);
  } catch (error) {
    throw new Error(`${(error as Error).message}\n${running.output().slice(-2000)}`);
  }
  return Object.assign(running, { confPath });
}

export interface ExchangeResult {
  status: number;
  location?: string;
  setCookie: string[];
  headers: IncomingHttpHeaders;
}

/** Raw GET /browser/access?ticket=... without following redirects. */
export function exchange(port: number, ticket: string | null, extraPath = ''): Promise<ExchangeResult> {
  const query = ticket === null ? '' : `?ticket=${encodeURIComponent(ticket)}`;
  return new Promise<ExchangeResult>((done, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, path: `/browser/access${query}${extraPath}`, method: 'GET' }, (res) => {
      res.resume();
      res.on('end', () => {
        const setCookie = res.headers['set-cookie'];
        done({
          status: res.statusCode ?? 0,
          location: typeof res.headers.location === 'string' ? res.headers.location : undefined,
          setCookie: Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [],
          headers: res.headers,
        });
      });
    });
    req.on('error', reject);
    req.setTimeout(10_000, () => req.destroy(new Error('exchange timed out')));
    req.end();
  });
}

export function makeScratchDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function removeDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

/** Path of the replay database inside a state volume directory (created if missing). */
export function replayDbIn(volumeDir: string): string {
  mkdirSync(volumeDir, { recursive: true });
  return join(volumeDir, 'browser-ticket-replay.sqlite');
}

