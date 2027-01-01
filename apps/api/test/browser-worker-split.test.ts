import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const apiDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string) => readFile(resolve(root, path), 'utf8');

test('Worker Nginx verifies tickets only through the loopback verifier, never a public API URL', async () => {
  const template = await read('deployment/backend/nginx-browser-worker.conf.template');
  assert.doesNotMatch(template, /BROWSER_AUTH_URL/, 'split Worker must not depend on a public/private API URL');
  assert.doesNotMatch(template, /api\/internal/, 'Worker must not call the API internal route');
  assert.match(template, /proxy_pass http:\/\/127\.0\.0\.1:3002\/ticket;/);
  assert.match(template, /proxy_pass http:\/\/127\.0\.0\.1:3002\/session;/);
  assert.match(template, /location = \/_browser_ticket_auth \{\s*internal;/);
  assert.match(template, /location = \/_browser_auth \{\s*internal;/);
  // Exchange is rate-limited and the cookie is only set on the success path.
  assert.match(template, /limit_req_zone \$binary_remote_addr zone=buywise_browser_exchange:1m rate=20r\/m;/);
  assert.match(template, /limit_req zone=buywise_browser_exchange burst=10 nodelay;/);
  assert.doesNotMatch(template, /Set-Cookie[^;\n]*"\s+always;/, 'Set-Cookie must not be added on failed exchanges');
  // Ticket exchange must not forward the caller's cookie or Authorization header.
  assert.match(template, /location = \/_browser_ticket_auth \{[\s\S]*?proxy_set_header Authorization "";/);
  // Internal routes stay unreachable from the public listener.
  assert.match(template, /location \/ \{ return 404; \}/);
});

test('Worker supervisor requires the public key/audience and runs the verifier with an explicit env allowlist', async () => {
  const script = await read('deployment/backend/entrypoint.sh');
  assert.doesNotMatch(script, /BROWSER_AUTH_URL/);
  assert.match(script, /: "\$\{BROWSER_TICKET_PUBLIC_KEY_B64:\?[^}]*\}"/);
  assert.match(script, /: "\$\{BROWSER_TICKET_AUDIENCE:\?[^}]*\}"/);
  assert.match(script, /browser-ticket-verifier\.js/);
  assert.match(script, /envsubst '\$\{PORT\}' < \/etc\/buywise\/nginx-browser-worker\.conf\.template/);
  // Only the public key and audience are passed to the verifier; no API/MCP secrets.
  const verifierBlock = script.slice(script.indexOf('starting loopback browser-ticket verifier'), script.indexOf('browser-ticket-verifier.js'));
  assert.doesNotMatch(verifierBlock, /MCP_HTTP_AUTH_TOKEN|BROWSER_HANDOFF_TOKEN_SECRET|BROWSER_ACCESS_PASSWORD/);
  assert.match(script, /verifier_ready\(\)/);
  assert.match(script, /alive "\$VERIFIER_PID"/);
});

test('MWS Compose, env example and CI smoke use the public-key contract, not BROWSER_AUTH_URL', async () => {
  const compose = await read('deploy/mws/docker-compose.yml');
  const example = await read('deploy/mws/.env.example');
  const workflow = await read('.github/workflows/mws-browser-worker-smoke.yml');
  const dockerfile = await read('Dockerfile.backend');
  for (const text of [compose, example, workflow, dockerfile]) {
    assert.doesNotMatch(text, /BROWSER_AUTH_URL/);
  }
  assert.match(compose, /BROWSER_TICKET_PUBLIC_KEY_B64/);
  assert.match(compose, /BROWSER_TICKET_AUDIENCE/);
  assert.match(workflow, /openssl genpkey -algorithm ed25519/);
  assert.match(dockerfile, /envsubst '\$\{PORT\}' < \/etc\/buywise\/nginx-browser-worker\.conf\.template/);
});

test('combined-mode Nginx template is unchanged by the split Worker contract', async () => {
  const combined = await read('deployment/backend/nginx.conf.template');
  assert.match(combined, /location = \/api\/internal\/browser-auth/);
  assert.match(combined, /return 404/);
});

test('verifier refuses to start without a valid Ed25519 public key or https audience', () => {
  const base = { ...process.env, BROWSER_TICKET_PUBLIC_KEY_B64: '', BROWSER_TICKET_AUDIENCE: '', BROWSER_TICKET_REPLAY_DB: '/tmp/buywise-unused/replay.sqlite' };
  const missing = spawnSync(process.execPath, ['--import', 'tsx', 'src/browser-ticket-verifier.ts'], { cwd: apiDir, env: base, encoding: 'utf8', timeout: 20_000 });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /required/);

  const badKey = spawnSync(process.execPath, ['--import', 'tsx', 'src/browser-ticket-verifier.ts'], {
    cwd: apiDir,
    env: { ...base, BROWSER_TICKET_PUBLIC_KEY_B64: Buffer.from('not-a-key').toString('base64'), BROWSER_TICKET_AUDIENCE: 'https://browser-worker.buy-wise.ru' },
    encoding: 'utf8',
    timeout: 20_000,
  });
  assert.equal(badKey.status, 1);
  assert.match(badKey.stderr, /not a valid Ed25519/);
  assert.doesNotMatch(badKey.stderr + badKey.stdout, /not-a-key/, 'key material must never be echoed');

  const httpAudience = spawnSync(process.execPath, ['--import', 'tsx', 'src/browser-ticket-verifier.ts'], {
    cwd: apiDir,
    env: { ...base, BROWSER_TICKET_PUBLIC_KEY_B64: 'AAAA', BROWSER_TICKET_AUDIENCE: 'http://browser-worker.buy-wise.ru' },
    encoding: 'utf8',
    timeout: 20_000,
  });
  assert.equal(httpAudience.status, 1);
  assert.match(httpAudience.stderr, /https origin/);
});

test('split mode wires a persistent replay store into the verifier, the image and compose', async () => {
  const entrypoint = await read('deployment/backend/entrypoint.sh');
  assert.match(entrypoint, /BROWSER_TICKET_REPLAY_DB="\$\{BROWSER_TICKET_REPLAY_DB:-\/var\/lib\/buywise-ticket\/replay\.sqlite\}"/);
  assert.match(entrypoint, /BROWSER_TICKET_REPLAY_DB="\$BROWSER_TICKET_REPLAY_DB" \\\s*\n\s*\/usr\/local\/bin\/node \/app\/apps\/api\/dist\/browser-ticket-verifier\.js/);
  const dockerfile = await read('Dockerfile.backend');
  assert.match(dockerfile, /mkdir -p \/var\/lib\/buywise-ticket[\s\S]*chown buywise:buywise \/var\/lib\/buywise-ticket/);
  const compose = await read('deploy/mws/docker-compose.yml');
  assert.match(compose, /browser_ticket_state:\/var\/lib\/buywise-ticket/);
  assert.match(compose, /BROWSER_TICKET_REPLAY_DB: \/var\/lib\/buywise-ticket\/replay\.sqlite/);
  assert.match(compose, /^  browser_ticket_state:$/m);
});
