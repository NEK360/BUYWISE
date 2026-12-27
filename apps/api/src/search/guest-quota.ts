const WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_REQUESTS_PER_WINDOW = 10;
const MAX_TRACKED_CLIENTS = 10_000;

export interface GuestQuotaDecision {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number | null;
}

/**
 * Small process-local sliding-window quota. All search modes for a given IP
 * share the same 24-hour bucket. It intentionally has no external datastore:
 * the current single-instance free deployment loses counters on restart.
 */
export class GuestDailySearchLimiter {
  private readonly requestsByClient = new Map<string, number[]>();

  consume(clientKey: string, now = Date.now()): GuestQuotaDecision {
    const key = clientKey.trim() || 'unknown-client';
    const cutoff = now - WINDOW_MS;
    const active = (this.requestsByClient.get(key) ?? []).filter((timestamp) => timestamp > cutoff);

    if (active.length >= MAX_REQUESTS_PER_WINDOW) {
      this.touch(key, active);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil((active[0]! + WINDOW_MS - now) / 1000)),
      };
    }

    active.push(now);
    this.touch(key, active);
    return {
      allowed: true,
      remaining: MAX_REQUESTS_PER_WINDOW - active.length,
      retryAfterSeconds: null,
    };
  }

  private touch(key: string, timestamps: number[]): void {
    this.requestsByClient.delete(key);
    this.requestsByClient.set(key, timestamps);
    while (this.requestsByClient.size > MAX_TRACKED_CLIENTS) {
      const oldest = this.requestsByClient.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.requestsByClient.delete(oldest);
    }
  }
}
