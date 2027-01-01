/** Test-only: one competing process that consumes the same jti at a shared start time. */
import { SqliteBrowserTicketReplayStore } from '../../src/browser-ticket-replay.js';

const [dbPath, jti, startAtText, expiresAtText] = process.argv.slice(2);
const startAt = Number(startAtText);
const expiresAt = Number(expiresAtText);
const store = new SqliteBrowserTicketReplayStore(dbPath!, Date.now() - 60_000);
const wait = Math.max(0, startAt - Date.now());
setTimeout(() => {
  try {
    const won = store.consume(jti!, expiresAt, Date.now());
    process.stdout.write(won ? 'WON\n' : 'LOST\n');
  } catch {
    process.stdout.write('ERROR\n');
  } finally {
    store.close();
  }
}, wait);
