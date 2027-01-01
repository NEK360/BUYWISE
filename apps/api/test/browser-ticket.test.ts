import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign as edSign } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteBrowserTicketReplayStore } from '../src/browser-ticket-replay.js';
import {
  BROWSER_TICKET_MAX_LIFETIME_MS,
  browserTicketAudience,
  browserTicketKeyId,
  loadBrowserTicketPrivateKey,
  loadBrowserTicketPublicKey,
  signBrowserWorkerTicket,
  verifyBrowserWorkerTicket,
} from '../src/browser-ticket.js';
import { createBrowserTicketVerifier } from '../src/browser-ticket-verifier.js';

const AUDIENCE = 'https://browser-worker.buy-wise.ru';
const pair = generateKeyPairSync('ed25519');
const otherPair = generateKeyPairSync('ed25519');
const publicKey = pair.publicKey;
const privateKey = pair.privateKey;
const NOW = Date.now();

function ticket(overrides: Partial<Parameters<typeof signBrowserWorkerTicket>[0]> = {}, key = privateKey): string {
  return signBrowserWorkerTicket({
    jobId: randomUUID(),
    audience: AUDIENCE,
    issuedAtMs: NOW,
    expiresAtMs: NOW + 120_000,
    privateKey: key,
    ...overrides,
  });
}

function reasonOf(result: ReturnType<typeof verifyBrowserWorkerTicket>): string | null {
  return result.ok ? null : result.reason;
}

test('valid ticket verifies with only the public key and matching audience', () => {
  const token = ticket();
  const result = verifyBrowserWorkerTicket(token, { publicKey, audience: AUDIENCE, now: NOW + 1_000 });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.claims.aud, AUDIENCE);
    assert.equal(result.claims.iss, 'buywise-api');
    assert.match(result.claims.jti, /^[A-Za-z0-9_-]{22,64}$/);
  }
});

test('ticket signed by a different key is rejected', () => {
  const token = ticket({}, otherPair.privateKey);
  assert.equal(reasonOf(verifyBrowserWorkerTicket(token, { publicKey, audience: AUDIENCE, now: NOW })), 'signature');
});

test('tampered payload or signature is rejected', () => {
  const token = ticket();
  const [version, payload, signature] = token.split('.') as [string, string, string];
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>;
  claims.exp = NOW + 290_000;
  const forgedPayload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  assert.equal(reasonOf(verifyBrowserWorkerTicket(`${version}.${forgedPayload}.${signature}`, { publicKey, audience: AUDIENCE, now: NOW })), 'signature');
  const flipped = signature.slice(0, -2) + (signature.endsWith('AA') ? 'BB' : 'AA');
  assert.equal(reasonOf(verifyBrowserWorkerTicket(`${version}.${payload}.${flipped}`, { publicKey, audience: AUDIENCE, now: NOW })), 'signature');
});

test('wrong audience (other Worker origin) is rejected', () => {
  const token = ticket({ audience: 'https://evil.example' });
  assert.equal(reasonOf(verifyBrowserWorkerTicket(token, { publicKey, audience: AUDIENCE, now: NOW })), 'audience');
});

test('expired ticket is rejected and a ticket exactly at expiry is not valid', () => {
  const token = ticket({ issuedAtMs: NOW - 200_000, expiresAtMs: NOW - 1_000 });
  assert.equal(reasonOf(verifyBrowserWorkerTicket(token, { publicKey, audience: AUDIENCE, now: NOW })), 'expired');
  const boundary = ticket({ issuedAtMs: NOW - 60_000, expiresAtMs: NOW });
  assert.equal(reasonOf(verifyBrowserWorkerTicket(boundary, { publicKey, audience: AUDIENCE, now: NOW })), 'expired');
});

test('ticket issued in the future beyond skew allowance is rejected', () => {
  const token = ticket({ issuedAtMs: NOW + 120_000, expiresAtMs: NOW + 240_000 });
  assert.equal(reasonOf(verifyBrowserWorkerTicket(token, { publicKey, audience: AUDIENCE, now: NOW })), 'not_yet_valid');
});

test('signing refuses lifetimes longer than the five-minute cap', () => {
  assert.throws(() => ticket({ expiresAtMs: NOW + BROWSER_TICKET_MAX_LIFETIME_MS + 1 }), /lifetime/);
  assert.throws(() => ticket({ expiresAtMs: NOW }), /lifetime/);
});

test('verifier rejects a forged over-long lifetime even with a valid signature', () => {
  // Build a correctly signed token whose lifetime exceeds the cap by bypassing the signer.
  const claims = {
    iss: 'buywise-api',
    aud: AUDIENCE,
    kid: browserTicketKeyId(publicKey),
    sub: randomUUID(),
    iat: NOW,
    exp: NOW + 3_600_000,
    jti: 'abcdefghijklmnopqrstuv',
  };
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const input = `v2.${payload}`;
  const sig = edSign(null, Buffer.from(input), privateKey).toString('base64url');
  assert.equal(reasonOf(verifyBrowserWorkerTicket(`${input}.${sig}`, { publicKey, audience: AUDIENCE, now: NOW })), 'lifetime');
});

test('malformed, legacy HMAC-shaped and oversized tokens are rejected', () => {
  const opts = { publicKey, audience: AUDIENCE, now: NOW };
  for (const bad of [null, '', 'a.b', `${randomUUID()}.${NOW + 1000}.sig`, 'v2.x.y.z', 'v1.' + 'A'.repeat(20) + '.' + 'B'.repeat(86), 'v2.' + 'A'.repeat(3000) + '.c']) {
    assert.equal(reasonOf(verifyBrowserWorkerTicket(bad, opts)), 'malformed', String(bad).slice(0, 20));
  }
});

test('key id mismatch and wrong issuer are rejected', () => {
  const token = ticket();
  // A token validly signed by another key is caught by the signature check first;
  // a kid mismatch with a valid signature requires a claim the key does not own.
  const other = otherPair.publicKey;
  assert.equal(reasonOf(verifyBrowserWorkerTicket(token, { publicKey: other, audience: AUDIENCE, now: NOW })), 'signature');
  const kidClaims = { ...JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()), kid: '0000000000000000' };
  const kidInput = `v2.${Buffer.from(JSON.stringify(kidClaims)).toString('base64url')}`;
  const kidSig = edSign(null, Buffer.from(kidInput), privateKey).toString('base64url');
  assert.equal(reasonOf(verifyBrowserWorkerTicket(`${kidInput}.${kidSig}`, { publicKey, audience: AUDIENCE, now: NOW })), 'key_id');
  const claims = { ...JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()), iss: 'someone-else' };
  const input = `v2.${Buffer.from(JSON.stringify(claims)).toString('base64url')}`;
  const sig = edSign(null, Buffer.from(input), privateKey).toString('base64url');
  assert.equal(reasonOf(verifyBrowserWorkerTicket(`${input}.${sig}`, { publicKey, audience: AUDIENCE, now: NOW })), 'issuer');
});

test('exchange ticket is one-time: first use passes, replay is refused', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bt-once-'));
  const store = new SqliteBrowserTicketReplayStore(join(dir, 'r.sqlite'), NOW - 1000);
  try {
    const token = ticket();
    const opts = { publicKey, audience: AUDIENCE, now: NOW, replayStore: store };
    assert.equal(verifyBrowserWorkerTicket(token, opts).ok, true);
    assert.equal(reasonOf(verifyBrowserWorkerTicket(token, opts)), 'replayed');
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('a rejected ticket does not consume its jti', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bt-reject-'));
  const store = new SqliteBrowserTicketReplayStore(join(dir, 'r.sqlite'), NOW - 1000);
  try {
    const token = ticket();
    // Wrong audience is checked before consumption, so the legitimate use still works.
    assert.equal(reasonOf(verifyBrowserWorkerTicket(token, { publicKey, audience: 'https://other.example', now: NOW, replayStore: store })), 'audience');
    assert.equal(verifyBrowserWorkerTicket(token, { publicKey, audience: AUDIENCE, now: NOW, replayStore: store }).ok, true);
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('a ticket issued before the replay store existed is refused', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bt-epoch-'));
  const storeCreated = NOW;
  const store = new SqliteBrowserTicketReplayStore(join(dir, 'r.sqlite'), storeCreated);
  try {
    const old = ticket({ issuedAtMs: storeCreated - 120_000, expiresAtMs: storeCreated + 60_000 });
    assert.equal(reasonOf(verifyBrowserWorkerTicket(old, { publicKey, audience: AUDIENCE, now: NOW, replayStore: store })), 'issued_before_store');
    const fresh = ticket({ issuedAtMs: storeCreated, expiresAtMs: storeCreated + 60_000 });
    assert.equal(verifyBrowserWorkerTicket(fresh, { publicKey, audience: AUDIENCE, now: NOW, replayStore: store }).ok, true);
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

async function withVerifier<T>(run: (base: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'bt-http-'));
  const replayStore = new SqliteBrowserTicketReplayStore(join(dir, 'r.sqlite'), NOW - 1000);
  const server = createBrowserTicketVerifier({ publicKey, audience: AUDIENCE, replayStore });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()));
  const { port } = server.address() as AddressInfo;
  try {
    return await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((done) => server.close(() => done()));
    replayStore.close();
    await rm(dir, { recursive: true, force: true });
  }
}

test('verifier exchange endpoint: good ticket 204, replay 401, wrong path 401, duplicate ticket 401', async () => {
  await withVerifier(async (base) => {
    const token = ticket();
    const exchange = (uri: string) => fetch(`${base}/ticket`, { headers: { 'X-Original-URI': uri } });
    const first = await exchange(`/browser/access?ticket=${encodeURIComponent(token)}`);
    assert.equal(first.status, 204);
    assert.equal(first.headers.get('cache-control'), 'no-store');
    assert.equal((await exchange(`/browser/access?ticket=${encodeURIComponent(token)}`)).status, 401, 'replay');
    assert.equal((await exchange(`/browser/other?ticket=${encodeURIComponent(ticket())}`)).status, 401, 'wrong path');
    const t2 = ticket();
    assert.equal((await exchange(`/browser/access?ticket=${t2}&ticket=${t2}`)).status, 401, 'duplicate parameter');
    assert.equal((await exchange('/browser/access')).status, 401, 'missing ticket');
    const missingHeader = await fetch(`${base}/ticket`);
    assert.equal(missingHeader.status, 401);
  });
});

test('verifier session endpoint: bearer cookie ticket validates repeatedly without consuming', async () => {
  await withVerifier(async (base) => {
    const token = ticket();
    for (let i = 0; i < 3; i += 1) {
      const res = await fetch(`${base}/session`, { headers: { Authorization: `Bearer ${token}` } });
      assert.equal(res.status, 204, `attempt ${i}`);
    }
    assert.equal((await fetch(`${base}/session`)).status, 401, 'no credential');
    assert.equal((await fetch(`${base}/session`, { headers: { Authorization: 'Bearer ' } })).status, 401, 'empty bearer');
    assert.equal((await fetch(`${base}/session`, { headers: { Authorization: `Basic ${token}` } })).status, 401, 'wrong scheme');
    const forged = ticket({}, otherPair.privateKey);
    assert.equal((await fetch(`${base}/session`, { headers: { Authorization: `Bearer ${forged}` } })).status, 401, 'forged');
  });
});

test('verifier refuses non-GET methods and unknown routes', async () => {
  await withVerifier(async (base) => {
    assert.equal((await fetch(`${base}/session`, { method: 'POST' })).status, 405);
    assert.equal((await fetch(`${base}/ticket`, { method: 'PUT' })).status, 405);
    assert.equal((await fetch(`${base}/anything-else`)).status, 404);
    assert.equal((await fetch(`${base}/api/internal/browser-auth`)).status, 404, 'public verifier path must not exist here');
  });
});
