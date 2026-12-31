/**
 * Persistent one-time-use registry for browser exchange tickets (jti).
 *
 * Backed by SQLite (node:sqlite, built into Node 22.13+) on a Docker volume of
 * the single MWS Browser Worker. Survives verifier and container restarts.
 *
 * Guarantees:
 * - Uniqueness is enforced by a PRIMARY KEY inside an IMMEDIATE transaction, so
 *   concurrent processes sharing the database file cannot both consume a jti.
 * - Expired rows are deleted in the same transaction. This is safe: a ticket
 *   whose exp <= now is rejected by the expiry check before consumption.
 * - A storage error throws. Callers must treat that as a refusal (fail closed).
 * - Epoch guard: the store records when it was created. Tickets issued before
 *   that moment are refused, so losing the volume cannot re-open old tickets.
 */
import { DatabaseSync } from 'node:sqlite';

const SCHEMA_VERSION = 1;

export interface BrowserTicketReplayStore {
  /** true only for the first successful consumption of jti before expiry. Throws on storage failure. */
  consume(jti: string, expiresAtMs: number, now?: number): boolean;
  /** Epoch: tickets with iat earlier than this were issued before the store existed. */
  readonly createdAtMs: number;
  close(): void;
}

export class SqliteBrowserTicketReplayStore implements BrowserTicketReplayStore {
  private readonly db: DatabaseSync;
  readonly createdAtMs: number;

  constructor(path: string, now = Date.now()) {
    if (!path || !path.startsWith('/')) throw new Error('replay store path must be absolute');
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = FULL;');
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS browser_ticket_meta (
          key TEXT PRIMARY KEY NOT NULL,
          value INTEGER NOT NULL
        ) STRICT;
        CREATE TABLE IF NOT EXISTS used_browser_ticket_jti (
          jti TEXT PRIMARY KEY NOT NULL,
          expires_at_ms INTEGER NOT NULL
        ) STRICT;
        CREATE INDEX IF NOT EXISTS used_browser_ticket_jti_expiry
          ON used_browser_ticket_jti (expires_at_ms);
      `);
      const existing = this.db.prepare('SELECT value FROM browser_ticket_meta WHERE key = ?').get('created_at_ms') as
        | { value: number }
        | undefined;
      if (existing) {
        this.createdAtMs = Number(existing.value);
      } else {
        this.createdAtMs = now;
        this.db.prepare('INSERT INTO browser_ticket_meta (key, value) VALUES (?, ?)').run('created_at_ms', now);
      }
      const version = this.db.prepare('SELECT value FROM browser_ticket_meta WHERE key = ?').get('schema_version') as
        | { value: number }
        | undefined;
      if (!version) {
        this.db.prepare('INSERT INTO browser_ticket_meta (key, value) VALUES (?, ?)').run('schema_version', SCHEMA_VERSION);
      } else if (Number(version.value) !== SCHEMA_VERSION) {
        throw new Error('unsupported browser ticket replay schema');
      }
      this.db.exec('COMMIT;');
    } catch (error) {
      this.db.exec('ROLLBACK;');
      this.db.close();
      throw error;
    }
  }

  consume(jti: string, expiresAtMs: number, now = Date.now()): boolean {
    if (!Number.isSafeInteger(expiresAtMs) || !Number.isSafeInteger(now)) throw new Error('invalid replay timestamp');
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      this.db.prepare('DELETE FROM used_browser_ticket_jti WHERE expires_at_ms <= ?').run(now);
      const result = this.db
        .prepare('INSERT INTO used_browser_ticket_jti (jti, expires_at_ms) VALUES (?, ?) ON CONFLICT(jti) DO NOTHING')
        .run(jti, expiresAtMs);
      this.db.exec('COMMIT;');
      return Number(result.changes) === 1;
    } catch (error) {
      try {
        this.db.exec('ROLLBACK;');
      } catch {
        /* the original error is more useful */
      }
      throw error;
    }
  }

  /** Number of unexpired consumed jtis; used by tests and diagnostics only. */
  countActive(now = Date.now()): number {
    const row = this.db.prepare('SELECT COUNT(*) AS n FROM used_browser_ticket_jti WHERE expires_at_ms > ?').get(now) as {
      n: number;
    };
    return Number(row.n);
  }

  /** Number of stored rows, including expired ones not yet pruned; diagnostics only. */
  countRows(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS n FROM used_browser_ticket_jti').get() as { n: number };
    return Number(row.n);
  }

  close(): void {
    this.db.close();
  }
}
