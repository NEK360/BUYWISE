import { createHmac, randomUUID } from 'node:crypto';

const WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_REQUESTS_PER_WINDOW = 10;
const MAX_TRACKED_CLIENTS = 10_000;

export interface GuestQuotaDecision {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number | null;
}

export interface GuestQuotaRedisStore {
  eval(script: string, options: { keys: string[]; arguments: string[] }): Promise<unknown>;
}

const REDIS_SLIDING_WINDOW_SCRIPT = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]

redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
local count = redis.call('ZCARD', key)

if count >= limit then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local retryAfter = math.max(1, math.ceil((tonumber(oldest[2]) + window - now) / 1000))
  redis.call('PEXPIRE', key, window)
  return { 0, 0, retryAfter }
end

redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window)
return { 1, limit - count - 1, 0 }
`;

/**
 * Ten searches per client IP in a rolling 24-hour window. When Render Key
 * Value is configured, an atomic Redis/Valkey sorted-set script makes the
 * counter shared by API restarts and concurrent requests. Local memory is
 * retained only for development/tests without REDIS_URL.
 *
 * Render's Free Key Value is in-memory and can lose data if the datastore
 * itself restarts; it does not provide disk-backed persistence.
 */
export class GuestDailySearchLimiter {
  private readonly requestsByClient = new Map<string, number[]>();

  constructor(
    private readonly redis?: GuestQuotaRedisStore,
    private readonly keySecret = 'buywise-local-guest-quota',
  ) {}

  async consume(clientKey: string, now = Date.now()): Promise<GuestQuotaDecision> {
    const key = clientKey.trim() || 'unknown-client';
    if (this.redis) return this.consumeRedis(key, now);
    return this.consumeLocal(key, now);
  }

  private async consumeRedis(clientKey: string, now: number): Promise<GuestQuotaDecision> {
    const digest = createHmac('sha256', this.keySecret).update(clientKey).digest('hex');
    const key = `buywise:guest-search:${digest}`;
    const result = await this.redis!.eval(REDIS_SLIDING_WINDOW_SCRIPT, {
      keys: [key],
      arguments: [
        String(Math.trunc(now)),
        String(WINDOW_MS),
        String(MAX_REQUESTS_PER_WINDOW),
        randomUUID(),
      ],
    });
    if (!Array.isArray(result) || result.length < 3) {
      throw new Error('Guest search quota store returned an invalid response');
    }
    const allowed = Number(result[0]) === 1;
    const remaining = Number(result[1]);
    const retryAfterSeconds = Number(result[2]);
    if (!Number.isFinite(remaining) || !Number.isFinite(retryAfterSeconds)) {
      throw new Error('Guest search quota store returned invalid counters');
    }
    return {
      allowed,
      remaining: Math.max(0, Math.min(MAX_REQUESTS_PER_WINDOW, Math.trunc(remaining))),
      retryAfterSeconds: allowed ? null : Math.max(1, Math.trunc(retryAfterSeconds)),
    };
  }

  private consumeLocal(clientKey: string, now: number): GuestQuotaDecision {
    const cutoff = now - WINDOW_MS;
    const active = (this.requestsByClient.get(clientKey) ?? []).filter((timestamp) => timestamp > cutoff);

    if (active.length >= MAX_REQUESTS_PER_WINDOW) {
      this.touch(clientKey, active);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil((active[0]! + WINDOW_MS - now) / 1000)),
      };
    }

    active.push(now);
    this.touch(clientKey, active);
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
