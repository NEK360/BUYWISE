import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const template = () => readFile(resolve(root, 'deployment/backend/nginx-browser-worker.conf.template'), 'utf8');

/** Extract the body of `location <matcher> { ... }` (no nested braces in this template). */
function locationBlock(conf: string, matcher: string): string {
  const start = conf.indexOf(`location ${matcher} {`);
  assert.ok(start >= 0, `missing location ${matcher}`);
  const end = conf.indexOf('}', start);
  return conf.slice(start, end + 1);
}

/** RFC 6265 section 5.1.4 path-match: request path equals cookie path or starts with it at a "/" boundary. */
function cookieSentTo(cookiePath: string, requestPath: string): boolean {
  if (requestPath === cookiePath) return true;
  if (!requestPath.startsWith(cookiePath)) return false;
  return cookiePath.endsWith('/') || requestPath[cookiePath.length] === '/';
}

test('browser cookie is scoped to Path=/browser/ with all required attributes', async () => {
  const conf = await template();
  const line = conf.split('\n').find((l) => l.includes('add_header Set-Cookie'));
  assert.ok(line, 'Set-Cookie line exists');
  assert.match(line!, /Path=\/browser\//);
  assert.doesNotMatch(line!, /Path=\/[;"\s]/, 'must not be Path=/');
  for (const attr of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Max-Age=300']) assert.ok(line!.includes(attr), attr);
});

test('Set-Cookie is only added on success (no always) and responses are no-store', async () => {
  const conf = await template();
  // The cookie is produced only by the content-phase handler, reached after the verifier answered 204.
  const granted = locationBlock(conf, '@browser_access_granted');
  const cookieLine = granted.split('\n').find((l) => l.includes('add_header Set-Cookie'))!;
  assert.ok(cookieLine, 'cookie is set by the granted handler');
  assert.doesNotMatch(cookieLine, /\balways\b/);
  assert.match(granted, /add_header Cache-Control "no-store" always;/);
  const block = locationBlock(conf, '= /browser/access');
  assert.match(block, /auth_request \/_browser_ticket_auth;/);
  assert.doesNotMatch(block, /add_header Set-Cookie/);
});

test('cookie path is not sent to /mcp or /healthz (browser path-match rule)', async () => {
  const conf = await template();
  const cookiePath = '/browser/';
  for (const p of ['/mcp', '/healthz', '/', '/api/internal/browser-auth', '/browser', '/browser-session-ended.html']) {
    assert.equal(cookieSentTo(cookiePath, p), p.startsWith('/browser/'), `path ${p}`);
  }
  for (const p of ['/browser/vnc.html', '/browser/websockify', '/browser/session-check', '/browser/access']) {
    assert.equal(cookieSentTo(cookiePath, p), true, `path ${p} must receive cookie`);
  }
  // /mcp and /healthz locations never reference the cookie or auth_request.
  for (const matcher of ['= /mcp', '= /healthz']) {
    const block = locationBlock(conf, matcher);
    assert.doesNotMatch(block, /auth_request|cookie_buywise_browser_access|Set-Cookie/, matcher);
  }
});

test('only the exchange location sets the cookie', async () => {
  const conf = await template();
  const occurrences = conf.split('\n').filter((l) => l.includes('add_header Set-Cookie')).length;
  assert.equal(occurrences, 1);
});

test('exchange location is the only unauthenticated browser entry point', async () => {
  const conf = await template();
  // Every browser location except the exchange and the static session-ended page requires auth_request.
  for (const matcher of ['= /browser/websockify', '= /browser/session-check', '^~ /browser/']) {
    assert.match(locationBlock(conf, matcher), /auth_request \/_browser_auth;/, matcher);
  }
});

test('unauthenticated request cannot obtain a cookie: exchange cookie depends on a successful auth_request', async () => {
  const conf = await template();
  const block = locationBlock(conf, '= /browser/access');
  // auth_request denial (401/403) ends the request in the access phase, so the content-phase
  // handler that sets the cookie is never reached.
  assert.match(block, /auth_request \/_browser_ticket_auth;/);
  assert.match(block, /try_files \/buywise-browser-access-granted @browser_access_granted;/);
  assert.doesNotMatch(conf, /add_header Set-Cookie[^;]*always/);
  // Internal exchange location must not forward the caller's Authorization/Cookie to the verifier.
  const internal = locationBlock(conf, '= /_browser_ticket_auth');
  assert.match(internal, /proxy_set_header Cookie "";/);
  assert.match(internal, /proxy_set_header Authorization "";/);
});

test('verifier is only reachable through internal locations on loopback', async () => {
  const conf = await template();
  const proxies = conf.match(/proxy_pass [^;]+;/g) ?? [];
  for (const p of proxies) {
    assert.ok(/127\.0\.0\.1/.test(p) || p.includes('/mcp') , p);
  }
  for (const p of ['_browser_ticket_auth', '_browser_auth']) {
    assert.match(locationBlock(conf, `= /${p}`), /internal;/);
  }
  assert.doesNotMatch(conf, /location[^{]*\/ticket/);
});
