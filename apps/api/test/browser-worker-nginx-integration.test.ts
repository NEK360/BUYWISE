/**
 * Real Nginx integration test for the Browser Worker ticket exchange.
 *
 * Runs the actual nginx binary with the shipped template, the actual verifier and
 * the actual SQLite replay store. The first exchange must reach the verifier before
 * any redirect or cookie is produced; a rejected ticket gets 401 and no Set-Cookie.
 *
 * Requires an nginx binary (NGINX_BIN or `nginx` on PATH). In CI (CI=true) the test
 * fails when none is found; locally it is skipped with an explicit message.
 */
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createBrowserTicketVerifier } from '../src/browser-ticket-verifier.js';
import { loadBrowserTicketPublicKey } from '../src/browser-ticket.js';
import { SqliteBrowserTicketReplayStore, type BrowserTicketReplayStore } from '../src/browser-ticket-replay.js';
import {
  exchange,
  findNginx,
  freePort,
  makeKeyMaterial,
  makeScratchDir,
  mintTicket,
  otherPrivateKey,
  removeDir,
  replayDbIn,
  runVerifierExpectingExit,
  startNginx,
  startVerifier,
  TEMPLATE_PATH,
  type KeyMaterial,
  type RunningProcess,
} from './support/browser-worker-nginx.js';

const nginxBin = findNginx();
const requireNginx = process.env.CI === 'true' || process.env.CI === '1';
if (!nginxBin && requireNginx) {
  throw new Error('nginx binary is required for the Browser Worker integration test (install nginx or set NGINX_BIN)');
}
const suite = nginxBin ? describe : describe.skip;
if (!nginxBin) {
  console.warn('browser-worker-nginx-integration: nginx not found locally; skipping (CI requires it)');
}

const COOKIE_ATTRIBUTES = ['Path=/browser/', 'HttpOnly', 'Secure', 'SameSite=Strict', 'Max-Age=300'];

function assertRejected(result: { status: number; setCookie: string[]; location?: string }, label: string): void {
  assert.equal(result.status, 401, `${label}: expected 401, got ${result.status}`);
  assert.equal(result.location, undefined, `${label}: a rejected ticket must not redirect`);
  assert.deepEqual(result.setCookie, [], `${label}: a rejected ticket must not set a cookie`);
}

suite('Browser Worker ticket exchange through real Nginx and the real verifier', () => {
  let keys: KeyMaterial;
  const running: RunningProcess[] = [];
  const scratch: string[] = [];

  before(() => {
    keys = makeKeyMaterial();
  });

  after(async () => {
    for (const process of running.splice(0)) await process.stop();
    for (const dir of scratch.splice(0)) removeDir(dir);
  });

  async function stackOn(volumeDb: string) {
    const dir = makeScratchDir('bw-ngx-');
    scratch.push(dir);
    const verifierPort = await freePort();
    const nginxPort = await freePort();
    const verifier = await startVerifier({ publicKeyB64: keys.publicKeyB64, replayDbPath: volumeDb, port: verifierPort });
    running.push(verifier);
    const nginx = await startNginx({ nginxBin: nginxBin!, dir: join(dir, 'nginx'), port: nginxPort, verifierPort });
    running.push(nginx);
    return { verifier, nginx, nginxPort, verifierPort };
  }

  test('valid ticket: 302 with a secure cookie; the same ticket is 401 with no cookie', async () => {
    const volume = makeScratchDir('bw-vol-');
    scratch.push(volume);
    const db = replayDbIn(volume);
    const stack = await stackOn(db);
    const ticket = mintTicket({ privateKey: keys.privateKey });

    const first = await exchange(stack.nginxPort, ticket);
    assert.equal(first.status, 302, 'first exchange must redirect to the viewer');
    assert.match(first.location ?? '', /\/browser\/vnc\.html\?autoconnect=1&path=browser\/websockify$/);
    assert.equal(first.setCookie.length, 1, 'exactly one cookie on success');
    const cookie = first.setCookie[0] ?? '';
    assert.ok(cookie.startsWith(`buywise_browser_access=${ticket};`), 'cookie carries the ticket');
    for (const attribute of COOKIE_ATTRIBUTES) assert.ok(cookie.includes(attribute), attribute);

    const second = await exchange(stack.nginxPort, ticket);
    assertRejected(second, 'replayed ticket on the same verifier');
  });

  test('replay stays 401 across verifier restart and container recreation on the same volume', async () => {
    const volume = makeScratchDir('bw-vol-');
    scratch.push(volume);
    const db = replayDbIn(volume);
    const used = mintTicket({ privateKey: keys.privateKey });

    const first = await stackOn(db);
    assert.equal((await exchange(first.nginxPort, used)).status, 302, 'ticket accepted once');

    // Verifier process restart, same state volume.
    await first.verifier.stop();
    running.splice(running.indexOf(first.verifier), 1);
    const restarted = await startVerifier({ publicKeyB64: keys.publicKeyB64, replayDbPath: db, port: first.verifierPort });
    running.push(restarted);
    assertRejected(await exchange(first.nginxPort, used), 'replay after verifier restart');

    // Container recreation: new Nginx and verifier processes, new config directory,
    // same named volume (same SQLite file).
    await first.nginx.stop();
    await restarted.stop();
    running.splice(running.indexOf(first.nginx), 1);
    running.splice(running.indexOf(restarted), 1);
    const recreated = await stackOn(db);
    assertRejected(await exchange(recreated.nginxPort, used), 'replay after container recreation');

    // The recreated stack still accepts a fresh ticket, so the rejection above is due
    // to the persisted jti and not to a broken stack.
    const fresh = mintTicket({ privateKey: keys.privateKey });
    assert.equal((await exchange(recreated.nginxPort, fresh)).status, 302, 'fresh ticket accepted by recreated stack');
  });

  test('rejected tickets never redirect or set a cookie', async () => {
    const volume = makeScratchDir('bw-vol-');
    scratch.push(volume);
    const stack = await stackOn(replayDbIn(volume));
    const now = Date.now();

    assertRejected(await exchange(stack.nginxPort, mintTicket({ privateKey: otherPrivateKey() })), 'wrong signing key');
    assertRejected(
      await exchange(stack.nginxPort, mintTicket({ privateKey: keys.privateKey, issuedAtMs: now - 200_000, lifetimeMs: 60_000 })),
      'expired',
    );
    assertRejected(
      await exchange(stack.nginxPort, mintTicket({ privateKey: keys.privateKey, audience: 'https://evil.buywise.test' })),
      'wrong audience',
    );
    assertRejected(await exchange(stack.nginxPort, 'not-a-ticket'), 'malformed');
    assertRejected(await exchange(stack.nginxPort, null), 'missing ticket');
    const twice = mintTicket({ privateKey: keys.privateKey });
    assertRejected(await exchange(stack.nginxPort, twice, `&ticket=${encodeURIComponent(twice)}`), 'duplicate ticket parameter');
  });

  test('replay-state volume loss: a ticket issued before the store existed is refused', async () => {
    const volume = makeScratchDir('bw-vol-');
    scratch.push(volume);
    const stack = await stackOn(replayDbIn(volume));
    // The store is created now; a ticket issued two minutes ago cannot be proven unused.
    const old = mintTicket({ privateKey: keys.privateKey, issuedAtMs: Date.now() - 120_000, lifetimeMs: 180_000 });
    assertRejected(await exchange(stack.nginxPort, old), 'ticket issued before store creation');
    assert.equal((await exchange(stack.nginxPort, mintTicket({ privateKey: keys.privateKey }))).status, 302);
  });

  test('storage unavailable at start: verifier refuses to start and the exchange fails closed', async () => {
    const volume = makeScratchDir('bw-vol-');
    scratch.push(volume);
    const missingDir = join(volume, 'does-not-exist', 'replay.sqlite');
    const refused = await runVerifierExpectingExit({
      publicKeyB64: keys.publicKeyB64,
      replayDbPath: missingDir,
      port: await freePort(),
    });
    assert.equal(refused.code, 1, 'verifier must not start without its replay store');

    // Existing store in a read-only directory: SQLite cannot create its WAL/SHM files.
    const readOnlyDir = join(volume, 'readonly');
    const readOnlyDb = replayDbIn(readOnlyDir);
    const seed = new SqliteBrowserTicketReplayStore(readOnlyDb);
    seed.close();
    chmodSync(readOnlyDir, 0o500);
    try {
      const unwritable = await runVerifierExpectingExit({
        publicKeyB64: keys.publicKeyB64,
        replayDbPath: readOnlyDb,
        port: await freePort(),
      });
      assert.equal(unwritable.code, 1, 'verifier must not start on an unwritable replay store');
    } finally {
      chmodSync(readOnlyDir, 0o700);
    }

    // Nothing listens on the verifier port, so Nginx cannot prove the ticket valid.
    const dir = makeScratchDir('bw-ngx-');
    scratch.push(dir);
    const nginxPort = await freePort();
    const nginx = await startNginx({ nginxBin: nginxBin!, dir: join(dir, 'nginx'), port: nginxPort, verifierPort: await freePort() });
    running.push(nginx);
    const result = await exchange(nginxPort, mintTicket({ privateKey: keys.privateKey }));
    assert.notEqual(result.status, 302, 'no redirect without verification');
    assert.ok(result.status >= 500, `expected a server error, got ${result.status}`);
    assert.deepEqual(result.setCookie, [], 'no cookie without verification');
  });

  test('storage failure during operation: the verifier refuses the ticket and Nginx fails closed', async () => {
    // The verifier is the real createBrowserTicketVerifier with the real SQLite store,
    // wrapped so that writes fail on demand (as SQLITE_FULL or a lost volume would).
    // A consumed-but-unwritable jti must never be admitted.
    const volume = makeScratchDir('bw-vol-');
    scratch.push(volume);
    const real = new SqliteBrowserTicketReplayStore(replayDbIn(volume));
    let failing = false;
    const flaky: BrowserTicketReplayStore = {
      createdAtMs: real.createdAtMs,
      consume(jti, expiresAtMs, now) {
        if (failing) throw new Error('SQLITE_FULL: database or disk is full');
        return real.consume(jti, expiresAtMs, now);
      },
      close: () => real.close(),
    };
    const verifierPort = await freePort();
    let storageErrors = 0;
    const verifierServer = createBrowserTicketVerifier({
      publicKey: loadBrowserTicketPublicKey(keys.publicKeyB64),
      audience: 'https://browser.buywise.test',
      replayStore: flaky,
      onStorageError: () => (storageErrors += 1),
    });
    await new Promise<void>((done) => verifierServer.listen(verifierPort, '127.0.0.1', () => done()));
    const dir = makeScratchDir('bw-ngx-');
    scratch.push(dir);
    const nginxPort = await freePort();
    const nginx = await startNginx({ nginxBin: nginxBin!, dir: join(dir, 'nginx'), port: nginxPort, verifierPort });
    running.push(nginx);
    try {
      failing = true;
      assertRejected(await exchange(nginxPort, mintTicket({ privateKey: keys.privateKey })), 'exchange while storage fails');
      assert.equal(storageErrors, 1, 'storage error reported by the verifier');
      failing = false;
      assert.equal((await exchange(nginxPort, mintTicket({ privateKey: keys.privateKey }))).status, 302, 'recovers once storage works');
    } finally {
      await new Promise<void>((done) => verifierServer.close(() => done()));
      real.close();
    }
  });

  test('the shipped template runs verification before any redirect or cookie', () => {
    const conf = readFileSync(TEMPLATE_PATH, 'utf8');
    const start = conf.indexOf('location = /browser/access {');
    const end = conf.indexOf('location @browser_access_granted {', start);
    const access = conf.slice(start, end);
    assert.ok(start >= 0 && end > start, 'exchange location and its named handler exist');
    assert.match(access, /auth_request \/_browser_ticket_auth;/);
    assert.doesNotMatch(access, /\breturn\b/, 'no rewrite-phase return may precede auth_request');
    assert.doesNotMatch(access, /Set-Cookie/, 'no cookie in the access-phase location');
    const granted = conf.slice(end, conf.indexOf('}', end) + 1);
    assert.match(granted, /internal;/);
    assert.match(granted, /Set-Cookie "buywise_browser_access=\$arg_ticket;/);
    assert.match(granted, /return 302 \/browser\/vnc\.html/);
  });
});
