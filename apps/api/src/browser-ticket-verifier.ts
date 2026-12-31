/**
 * Loopback-only verifier for the Browser Worker's Nginx `auth_request`.
 *
 * Runs on the MWS Worker, never on the public Render API. It holds only the
 * Ed25519 PUBLIC key, the expected audience, and a persistent replay store on
 * the Worker's state volume. Nginx is the only caller; the Worker publishes no port.
 *
 *   GET /ticket   X-Original-URI: /browser/access?ticket=...  -> 204 | 401 (consumes jti once)
 *   GET /session  Authorization: Bearer <cookie ticket>        -> 204 | 401 (never consumes)
 *
 * Every failure, including a storage error, answers 401 without a cookie.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { existsSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { KeyObject } from 'node:crypto';
import { loadBrowserTicketPublicKey, verifyBrowserWorkerTicket } from './browser-ticket.js';
import { SqliteBrowserTicketReplayStore, type BrowserTicketReplayStore } from './browser-ticket-replay.js';

export const BROWSER_TICKET_VERIFIER_HOST = '127.0.0.1';
export const BROWSER_TICKET_VERIFIER_DEFAULT_PORT = 3002;

export interface VerifierOptions {
  publicKey: KeyObject;
  audience: string;
  replayStore: BrowserTicketReplayStore;
  onStorageError?: () => void;
}

function send(res: ServerResponse, status: number): void {
  res.writeHead(status, { 'Cache-Control': 'no-store', Pragma: 'no-cache' });
  res.end();
}

export function createBrowserTicketVerifier(options: VerifierOptions): Server {
  return createServer((req: IncomingMessage, res: ServerResponse) => {
    if (req.method !== 'GET') return send(res, 405);
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/ticket') {
      const originalUri = req.headers['x-original-uri'];
      if (typeof originalUri !== 'string') return send(res, 401);
      let original: URL;
      try {
        original = new URL(originalUri, 'https://buywise-browser.invalid');
      } catch {
        return send(res, 401);
      }
      // Only the exact exchange path may consume a ticket; duplicate parameters are ambiguous.
      if (original.pathname !== '/browser/access') return send(res, 401);
      const tickets = original.searchParams.getAll('ticket');
      if (tickets.length !== 1) return send(res, 401);
      const result = verifyBrowserWorkerTicket(tickets[0], {
        publicKey: options.publicKey,
        audience: options.audience,
        replayStore: options.replayStore,
      });
      if (!result.ok && result.reason === 'storage_error') options.onStorageError?.();
      return send(res, result.ok ? 204 : 401);
    }
    if (url.pathname === '/session') {
      const match = /^Bearer\s+(\S+)$/.exec(req.headers.authorization ?? '');
      const result = verifyBrowserWorkerTicket(match?.[1] ?? null, {
        publicKey: options.publicKey,
        audience: options.audience,
      });
      return send(res, result.ok ? 204 : 401);
    }
    return send(res, 404);
  });
}

/** Validate the replay-state path before opening it. Fail closed on anything unexpected. */
export function assertReplayStatePath(path: string): void {
  if (!path.startsWith('/')) throw new Error('BROWSER_TICKET_REPLAY_DB must be an absolute path');
  const directory = dirname(path);
  if (!existsSync(directory) || !statSync(directory).isDirectory()) {
    throw new Error('BROWSER_TICKET_REPLAY_DB directory does not exist');
  }
}

function main(): void {
  const publicKeyB64 = process.env.BROWSER_TICKET_PUBLIC_KEY_B64?.trim() ?? '';
  const audienceRaw = process.env.BROWSER_TICKET_AUDIENCE?.trim() ?? '';
  const replayPath = process.env.BROWSER_TICKET_REPLAY_DB?.trim() ?? '';
  const port = Number(process.env.BROWSER_TICKET_VERIFIER_PORT ?? BROWSER_TICKET_VERIFIER_DEFAULT_PORT);
  if (!publicKeyB64 || !audienceRaw || !replayPath) {
    console.error('browser-ticket-verifier: BROWSER_TICKET_PUBLIC_KEY_B64, BROWSER_TICKET_AUDIENCE and BROWSER_TICKET_REPLAY_DB are required');
    process.exit(1);
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error('browser-ticket-verifier: invalid verifier port');
    process.exit(1);
  }
  let audience: string;
  try {
    const parsed = new URL(audienceRaw);
    if (parsed.protocol !== 'https:' || parsed.pathname !== '/' || parsed.search || parsed.hash) throw new Error('bad');
    audience = parsed.origin;
  } catch {
    console.error('browser-ticket-verifier: BROWSER_TICKET_AUDIENCE must be an https origin');
    process.exit(1);
  }
  let publicKey: KeyObject;
  try {
    publicKey = loadBrowserTicketPublicKey(publicKeyB64);
  } catch {
    // Never echo key material into logs.
    console.error('browser-ticket-verifier: BROWSER_TICKET_PUBLIC_KEY_B64 is not a valid Ed25519 SPKI key');
    process.exit(1);
  }
  let replayStore: BrowserTicketReplayStore;
  try {
    assertReplayStatePath(replayPath);
    replayStore = new SqliteBrowserTicketReplayStore(replayPath);
  } catch {
    // Do not print the path or SQLite error text: they may carry environment detail.
    console.error('browser-ticket-verifier: replay state store could not be opened; refusing to start');
    process.exit(1);
  }
  const server = createBrowserTicketVerifier({
    publicKey,
    audience,
    replayStore,
    onStorageError: () => console.error('browser-ticket-verifier: replay store error; ticket refused'),
  });
  server.listen(port, BROWSER_TICKET_VERIFIER_HOST, () => {
    console.log(`browser-ticket-verifier: listening on ${BROWSER_TICKET_VERIFIER_HOST}:${port}`);
  });
  const stop = () => server.close(() => {
    replayStore.close();
    process.exit(0);
  });
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
