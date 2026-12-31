import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as netServer, type AddressInfo } from 'node:net';
import { SqliteBrowserTicketReplayStore } from '../src/browser-ticket-replay.js';
import { signBrowserWorkerTicket, verifyBrowserWorkerTicket } from '../src/browser-ticket.js';
import { createBrowserTicketVerifier } from '../src/browser-ticket-verifier.js';

const apiDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const AUDIENCE = 'https://browser-worker.buy-wise.ru';
const { publicKey, privateKey } = generateKeyPairSync('ed25519');

async function tempDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'bt-replay-'));
}

function freshTicket(overrides: { expiresAtMs?: number; issuedAtMs?: number } = {}): string {
  const now = Date.now();
  return signBrowserWorkerTicket({
    jobId: randomUUID(),
    audience: AUDIENCE,
    issuedAtMs: overrides.issuedAtMs ?? now,
    expiresAtMs: overrides.expiresAtMs ?? now + 120_000,
    privateKey,
  });
}

test('store refuses a second consumption of the same jti in the same process', async () => {
  const dir = await tempDir();
  const store = new SqliteBrowserTicketReplayStore(join(dir, 'r.sqlite'));
  try {
    const exp = Date.now() + 60_000;
    assert.equal(store.consume('jti-one-aaaaaaaaaaaaaaaaaa', exp), true);
    assert.equal(store.consume('jti-one-aaaaaaaaaaaaaaaaaa', exp), false);
    assert.equal(store.consume('jti-two-bbbbbbbbbbbbbbbbbb', exp), true);
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('persisted replay state survives closing and reopening the database (process restart)', async () => {
  const dir = await tempDir();
  const path = join(dir, 'r.sqlite');
  const exp = Date.now() + 60_000;
  const first = new SqliteBrowserTicketReplayStore(path);
  assert.equal(first.consume('jti-persist-cccccccccccccccc', exp), true);
  first.close();
  const second = new SqliteBrowserTicketReplayStore(path);
  try {
    assert.equal(second.consume('jti-persist-cccccccccccccccc', exp), false, 'consumed jti must stay consumed after restart');
  } finally {
    second.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('simultaneous presentation from eight competing processes admits exactly one consumer', async () => {
  const dir = await tempDir();
  const path = join(dir, 'race.sqlite');
  const jti = 'jti-race-dddddddddddddddddd';
  const exp = Date.now() + 60_000;
  // Initialise schema once so the racers only contend on the consume transaction.
  new SqliteBrowserTicketReplayStore(path).close();
  const startAt = Date.now() + 1500;
  const runs = Array.from({ length: 8 }, () => new Promise<string>((done, fail) => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'test/support/replay-racer.ts', path, jti, String(startAt), String(exp)], {
      cwd: apiDir,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (chunk) => { out += chunk.toString(); });
    child.on('error', fail);
    child.on('exit', () => done(out.trim()));
  }));
  try {
    const results = await Promise.all(runs);
    assert.equal(results.filter((r) => r === 'WON').length, 1, `results: ${results.join(',')}`);
    assert.equal(results.filter((r) => r === 'LOST').length, 7, `results: ${results.join(',')}`);
    assert.equal(results.filter((r) => r === 'ERROR').length, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('storage failure throws in the store and refuses the ticket in the verifier path', async () => {
  const dir = await tempDir();
  const store = new SqliteBrowserTicketReplayStore(join(dir, 'r.sqlite'));
  store.close();
  try {
    assert.throws(() => store.consume('jti-closed-eeeeeeeeeeeeeeee', Date.now() + 60_000));
    const token = freshTicket();
    const result = verifyBrowserWorkerTicket(token, { publicKey, audience: AUDIENCE, replayStore: store });
    assert.deepEqual(result, { ok: false, reason: 'storage_error' });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('an unwritable or missing state directory makes the store refuse to open', async () => {
  assert.throws(() => new SqliteBrowserTicketReplayStore('/nonexistent-buywise-dir/r.sqlite'));
  assert.throws(() => new SqliteBrowserTicketReplayStore('relative/r.sqlite'), /absolute/);
});

test('expired jtis are pruned and the same ticket is treated as expired, not as a new use', async () => {
  const dir = await tempDir();
  const store = new SqliteBrowserTicketReplayStore(join(dir, 'r.sqlite'));
  try {
    const shortExp = Date.now() + 1000;
    assert.equal(store.consume('jti-short-ffffffffffffffffff', shortExp), true);
    assert.equal(store.countRows(), 1);
    // After expiry, the next consume prunes the row in the same transaction.
    assert.equal(store.consume('jti-later-gggggggggggggggggg', Date.now() + 60_000, shortExp + 1), true);
    assert.equal(store.countRows(), 1, 'expired row must be deleted');
    // A ticket that expired is rejected by the expiry check before any consumption.
    const expired = signBrowserWorkerTicket({
      jobId: randomUUID(), audience: AUDIENCE, issuedAtMs: Date.now() - 200_000, expiresAtMs: Date.now() - 1000, privateKey,
    });
    assert.equal(
      (verifyBrowserWorkerTicket(expired, { publicKey, audience: AUDIENCE, replayStore: store }) as { reason?: string }).reason,
      'expired',
    );
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('verifier process: exchange once, restart, replay is still refused (persistent across restart)', async () => {
  const dir = await tempDir();
  const replayPath = join(dir, 'replay.sqlite');
  const port = await new Promise<number>((done, fail) => {
    const srv = netServer();
    srv.once('error', fail);
    srv.listen(0, '127.0.0.1', () => {
      const p = (srv.address() as AddressInfo).port;
      srv.close(() => done(p));
    });
  });
  const pub = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  const env = {
    ...process.env,
    BROWSER_TICKET_PUBLIC_KEY_B64: pub,
    BROWSER_TICKET_AUDIENCE: AUDIENCE,
    BROWSER_TICKET_REPLAY_DB: replayPath,
    BROWSER_TICKET_VERIFIER_PORT: String(port),
  };
  const start = () => new Promise<ReturnType<typeof spawn>>((done, fail) => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/browser-ticket-verifier.ts'], {
      cwd: apiDir, env, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let log = '';
    child.stdout?.on('data', (c) => { log += c.toString(); if (log.includes('listening')) done(child); });
    child.stderr?.on('data', (c) => { log += c.toString(); });
    child.on('exit', () => fail(new Error(`verifier exited: ${log}`)));
  });
  const exchange = (token: string) => fetch(`http://127.0.0.1:${port}/ticket`, {
    headers: { 'X-Original-URI': `/browser/access?ticket=${encodeURIComponent(token)}` },
  }).then((r) => r.status);
  const token = freshTicket();
  let verifier = await start();
  try {
    assert.equal(await exchange(token), 204, 'first exchange succeeds');
    assert.equal(await exchange(token), 401, 'replay in the same process is refused');
  } finally {
    verifier.kill('SIGTERM');
    await new Promise((done) => verifier.once('exit', done));
  }
  verifier = await start();
  try {
    assert.equal(await exchange(token), 401, 'replay after verifier restart is refused');
    assert.equal(await exchange(freshTicket()), 204, 'a new ticket still works after restart');
  } finally {
    verifier.kill('SIGTERM');
    await new Promise((done) => verifier.once('exit', done));
    await rm(dir, { recursive: true, force: true });
  }
});

test('verifier HTTP: ten simultaneous exchanges of one ticket yield exactly one 204', async () => {
  const dir = await tempDir();
  const store = new SqliteBrowserTicketReplayStore(join(dir, 'r.sqlite'), Date.now() - 1000);
  const server = createBrowserTicketVerifier({ publicKey, audience: AUDIENCE, replayStore: store });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()));
  const { port } = server.address() as AddressInfo;
  try {
    const token = freshTicket();
    const statuses = await Promise.all(Array.from({ length: 10 }, () =>
      fetch(`http://127.0.0.1:${port}/ticket`, {
        headers: { 'X-Original-URI': `/browser/access?ticket=${encodeURIComponent(token)}` },
      }).then((r) => r.status)));
    assert.equal(statuses.filter((s) => s === 204).length, 1, statuses.join(','));
    assert.equal(statuses.filter((s) => s === 401).length, 9);
  } finally {
    await new Promise<void>((done) => server.close(() => done()));
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('verifier refuses to start when the replay state directory is missing', async () => {
  const pub = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  const { spawnSync } = await import('node:child_process');
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/browser-ticket-verifier.ts'], {
    cwd: apiDir,
    env: {
      ...process.env,
      BROWSER_TICKET_PUBLIC_KEY_B64: pub,
      BROWSER_TICKET_AUDIENCE: AUDIENCE,
      BROWSER_TICKET_REPLAY_DB: '/nonexistent-buywise-dir/replay.sqlite',
      BROWSER_TICKET_VERIFIER_PORT: '3999',
    },
    encoding: 'utf8',
    timeout: 30_000,
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /refusing to start/);
  assert.doesNotMatch(result.stderr + result.stdout, /nonexistent-buywise-dir/, 'state path must not be echoed');
});

