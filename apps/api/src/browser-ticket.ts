/**
 * Split-deployment browser access tickets (format `v2.<payload>.<signature>`).
 *
 * The BUYWISE API (Render) signs a short-lived Ed25519 ticket with a private key
 * that never leaves the API. The Browser Worker (MWS) holds only the matching
 * public key and verifies tickets locally, so it needs no shared HMAC secret,
 * no call back into the API, and no private route on the API.
 *
 * This module has no external imports so the Worker can run the compiled file
 * with plain Node 22.
 */
import { createHash, createPrivateKey, createPublicKey, randomBytes, sign, verify, type KeyObject } from 'node:crypto';

export const BROWSER_TICKET_VERSION = 'v2';
export const BROWSER_TICKET_ISSUER = 'buywise-api';
/** Hard upper bound for a ticket lifetime, including clock skew allowance. */
export const BROWSER_TICKET_MAX_LIFETIME_MS = 5 * 60 * 1000;
export const BROWSER_TICKET_MAX_SKEW_MS = 30 * 1000;
const MAX_TOKEN_LENGTH = 2048;
const JOB_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const JTI_RE = /^[A-Za-z0-9_-]{22,64}$/;
const B64URL_RE = /^[A-Za-z0-9_-]+$/;

export interface BrowserTicketClaims {
  iss: string;
  aud: string;
  kid: string;
  sub: string;
  iat: number;
  exp: number;
  jti: string;
}

/** Load an Ed25519 private key from base64-encoded PKCS#8 DER (single-line env value). */
export function loadBrowserTicketPrivateKey(base64Der: string): KeyObject {
  const key = createPrivateKey({ key: Buffer.from(base64Der, 'base64'), format: 'der', type: 'pkcs8' });
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('browser ticket private key must be Ed25519');
  return key;
}

/** Load an Ed25519 public key from base64-encoded SPKI DER (single-line env value). */
export function loadBrowserTicketPublicKey(base64Der: string): KeyObject {
  const key = createPublicKey({ key: Buffer.from(base64Der, 'base64'), format: 'der', type: 'spki' });
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('browser ticket public key must be Ed25519');
  return key;
}

/** Stable, non-secret key identifier: first 16 hex chars of SHA-256 over the SPKI DER. */
export function browserTicketKeyId(publicKey: KeyObject): string {
  const der = publicKey.export({ format: 'der', type: 'spki' });
  return createHash('sha256').update(der).digest('hex').slice(0, 16);
}

/** Canonical audience: the Worker origin, e.g. https://browser-worker.buy-wise.ru. */
export function browserTicketAudience(url: URL): string {
  return url.origin;
}

export function signBrowserWorkerTicket(input: {
  jobId: string;
  audience: string;
  expiresAtMs: number;
  issuedAtMs: number;
  privateKey: KeyObject;
  jti?: string;
}): string {
  if (!JOB_ID_RE.test(input.jobId)) throw new Error('invalid job id');
  if (!Number.isSafeInteger(input.expiresAtMs) || !Number.isSafeInteger(input.issuedAtMs)) throw new Error('invalid ticket time');
  if (input.expiresAtMs <= input.issuedAtMs || input.expiresAtMs - input.issuedAtMs > BROWSER_TICKET_MAX_LIFETIME_MS) {
    throw new Error('invalid ticket lifetime');
  }
  const claims: BrowserTicketClaims = {
    iss: BROWSER_TICKET_ISSUER,
    aud: input.audience,
    kid: browserTicketKeyId(createPublicKey(input.privateKey)),
    sub: input.jobId,
    iat: input.issuedAtMs,
    exp: input.expiresAtMs,
    jti: input.jti ?? randomBytes(18).toString('base64url'),
  };
  const payload = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  const signingInput = `${BROWSER_TICKET_VERSION}.${payload}`;
  const signature = sign(null, Buffer.from(signingInput, 'utf8'), input.privateKey).toString('base64url');
  return `${signingInput}.${signature}`;
}

export type BrowserTicketRejection =
  | 'malformed'
  | 'signature'
  | 'claims'
  | 'audience'
  | 'issuer'
  | 'key_id'
  | 'expired'
  | 'not_yet_valid'
  | 'lifetime'
  | 'replayed';

export type BrowserTicketResult =
  | { ok: true; claims: BrowserTicketClaims }
  | { ok: false; reason: BrowserTicketRejection };

/**
 * Process-local, bounded one-time-use registry. Entries live until their ticket
 * expires. When full, new tickets are refused (fail closed) rather than evicting
 * live entries, which could re-open a replay window.
 */
export class BrowserTicketReplayGuard {
  private readonly used = new Map<string, number>();

  constructor(private readonly maxEntries = 10_000) {}

  get size(): number {
    return this.used.size;
  }

  /** Returns true the first time a jti is consumed before its expiry. */
  consume(jti: string, expiresAtMs: number, now = Date.now()): boolean {
    for (const [key, exp] of this.used) {
      if (exp <= now) this.used.delete(key);
    }
    if (this.used.has(jti)) return false;
    if (this.used.size >= this.maxEntries) return false;
    this.used.set(jti, expiresAtMs);
    return true;
  }
}

export interface VerifyOptions {
  publicKey: KeyObject;
  audience: string;
  now?: number;
  /** When provided, the exchange ticket is consumed once. Session cookies pass nothing. */
  replayGuard?: BrowserTicketReplayGuard;
}

export function verifyBrowserWorkerTicket(token: unknown, options: VerifyOptions): BrowserTicketResult {
  if (typeof token !== 'string' || token.length === 0 || token.length > MAX_TOKEN_LENGTH) return { ok: false, reason: 'malformed' };
  const parts = token.split('.');
  if (parts.length !== 3) return { ok: false, reason: 'malformed' };
  const [version, payload, signature] = parts as [string, string, string];
  if (version !== BROWSER_TICKET_VERSION || !B64URL_RE.test(payload) || !B64URL_RE.test(signature)) {
    return { ok: false, reason: 'malformed' };
  }
  const signingInput = Buffer.from(`${version}.${payload}`, 'utf8');
  const signatureBytes = Buffer.from(signature, 'base64url');
  if (signatureBytes.length !== 64 || !verify(null, signingInput, options.publicKey, signatureBytes)) {
    return { ok: false, reason: 'signature' };
  }

  let claims: Partial<BrowserTicketClaims>;
  try {
    claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Partial<BrowserTicketClaims>;
  } catch {
    return { ok: false, reason: 'claims' };
  }
  if (!claims || typeof claims !== 'object') return { ok: false, reason: 'claims' };
  if (claims.iss !== BROWSER_TICKET_ISSUER) return { ok: false, reason: 'issuer' };
  if (claims.aud !== options.audience) return { ok: false, reason: 'audience' };
  if (typeof claims.kid !== 'string' || claims.kid !== browserTicketKeyId(options.publicKey)) return { ok: false, reason: 'key_id' };
  if (typeof claims.sub !== 'string' || !JOB_ID_RE.test(claims.sub)) return { ok: false, reason: 'claims' };
  if (typeof claims.jti !== 'string' || !JTI_RE.test(claims.jti)) return { ok: false, reason: 'claims' };
  if (!Number.isSafeInteger(claims.iat) || !Number.isSafeInteger(claims.exp)) return { ok: false, reason: 'claims' };
  const iat = claims.iat as number;
  const exp = claims.exp as number;
  const now = options.now ?? Date.now();
  if (exp <= now) return { ok: false, reason: 'expired' };
  if (iat > now + BROWSER_TICKET_MAX_SKEW_MS) return { ok: false, reason: 'not_yet_valid' };
  if (exp <= iat || exp - iat > BROWSER_TICKET_MAX_LIFETIME_MS) return { ok: false, reason: 'lifetime' };
  if (options.replayGuard && !options.replayGuard.consume(claims.jti, exp, now)) return { ok: false, reason: 'replayed' };
  return { ok: true, claims: claims as BrowserTicketClaims };
}
