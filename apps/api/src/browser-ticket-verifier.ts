/**
 * Loopback-only verifier for the Browser Worker's Nginx `auth_request`.
 *
 * Runs on the MWS Worker, never on the public Render API. It holds only the
 * Ed25519 PUBLIC key and the expected audience, so a compromise of this process
 * cannot mint tickets. Nginx is the only caller; the Worker publishes no port.
 *
 *   GET /ticket   X-Original-URI: /browser/access?ticket=...  -> 204 | 401 (one-time)
 *   GET /session  Authorization: Bearer <cookie ticket>        -> 204 | 401 (not consumed)
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { pathToFileURL } from 'node:url';
import {
  BrowserTicketReplayGuard,
  loadBrowserTicketPublicKey,
  verifyBrowserWorkerTicket,
} from './browser-ticket.js';
import type { KeyObject } from 'node:crypto';

export const BROWSER_TICKET_VERIFIER_HOST = '127.0.0.1';
export const BROWSER_TICKET_VERIFIER_PORT = 3002;

export interface VerifierOptions {
  publicKey: KeyObject;
  audience: string;
  replayGuard?: BrowserTicketReplayGuard;
}

function send(res: ServerResponse, status: number): void {
  res.writeHead(status, { 'Cache-Control': 'no-store', Pragma: 'no-cache' });
  res.end();
}

export function createBrowserTicketVerifier(options: VerifierOptions): Server {
  const replayGuard = options.replayGuard ?? new BrowserTicketReplayGuard();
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
        replayGuard,
      });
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

function main(): void {
  const publicKeyB64 = process.env.BROWSER_TICKET_PUBLIC_KEY_B64?.trim() ?? '';
  const audienceRaw = process.env.BROWSER_TICKET_AUDIENCE?.trim() ?? '';
  if (!publicKeyB64 || !audienceRaw) {
    console.error('browser-ticket-verifier: BROWSER_TICKET_PUBLIC_KEY_B64 and BROWSER_TICKET_AUDIENCE are required');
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
  const server = createBrowserTicketVerifier({ publicKey, audience });
  server.listen(BROWSER_TICKET_VERIFIER_PORT, BROWSER_TICKET_VERIFIER_HOST, () => {
    console.log(`browser-ticket-verifier: listening on ${BROWSER_TICKET_VERIFIER_HOST}:${BROWSER_TICKET_VERIFIER_PORT}`);
  });
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
