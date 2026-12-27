import test from 'node:test';
import assert from 'node:assert/strict';
import { GuestDailySearchLimiter } from '../src/search/guest-quota.ts';
import { GuestSearchConcurrencyLimiter } from '../src/search/guest-search-concurrency.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

test('allows ten searches per IP across routes and blocks the eleventh for the rolling 24-hour window', () => {
  const limiter = new GuestDailySearchLimiter();
  const start = Date.parse('2026-12-27T00:00:00.000Z');

  for (let index = 0; index < 10; index += 1) {
    const result = limiter.consume('203.0.113.10', start + index * 1000);
    assert.equal(result.allowed, true);
    assert.equal(result.remaining, 9 - index);
    assert.equal(result.retryAfterSeconds, null);
  }

  const blocked = limiter.consume('203.0.113.10', start + 10_000);
  assert.deepEqual(blocked, {
    allowed: false,
    remaining: 0,
    retryAfterSeconds: Math.ceil((DAY_MS - 10_000) / 1000),
  });
});

test('expires each request after 24 hours and allows one replacement search', () => {
  const limiter = new GuestDailySearchLimiter();
  const start = 1_000_000;

  for (let index = 0; index < 10; index += 1) {
    assert.equal(limiter.consume('203.0.113.11', start + index * 1000).allowed, true);
  }
  assert.equal(limiter.consume('203.0.113.11', start + DAY_MS - 500).allowed, false);
  assert.equal(limiter.consume('203.0.113.11', start + DAY_MS + 100).allowed, true);
});

test('keeps guest quotas isolated by client IP', () => {
  const limiter = new GuestDailySearchLimiter();
  const start = 2_000_000;

  for (let index = 0; index < 10; index += 1) {
    assert.equal(limiter.consume('203.0.113.12', start + index).allowed, true);
  }
  assert.equal(limiter.consume('203.0.113.12', start + 20).allowed, false);
  assert.equal(limiter.consume('203.0.113.13', start + 20).allowed, true);
});


test('allows at most two active searches per IP and releases capacity exactly once', () => {
  const limiter = new GuestSearchConcurrencyLimiter(2);
  const releaseFirst = limiter.tryAcquire('203.0.113.20');
  const releaseSecond = limiter.tryAcquire('203.0.113.20');

  assert.equal(typeof releaseFirst, 'function');
  assert.equal(typeof releaseSecond, 'function');
  assert.equal(limiter.activeCount('203.0.113.20'), 2);
  assert.equal(limiter.tryAcquire('203.0.113.20'), null);

  releaseFirst?.();
  releaseFirst?.();
  assert.equal(limiter.activeCount('203.0.113.20'), 1);

  const releaseThird = limiter.tryAcquire('203.0.113.20');
  assert.equal(typeof releaseThird, 'function');
  assert.equal(limiter.activeCount('203.0.113.20'), 2);

  releaseSecond?.();
  releaseThird?.();
  assert.equal(limiter.activeCount('203.0.113.20'), 0);
});

test('keeps active search capacity isolated by IP and rejects invalid configured limits', () => {
  assert.throws(() => new GuestSearchConcurrencyLimiter(0), RangeError);
  const limiter = new GuestSearchConcurrencyLimiter(2);
  const releaseA = limiter.tryAcquire('203.0.113.21');
  const releaseB = limiter.tryAcquire('203.0.113.21');
  const releaseOtherIp = limiter.tryAcquire('203.0.113.22');

  assert.equal(typeof releaseA, 'function');
  assert.equal(typeof releaseB, 'function');
  assert.equal(typeof releaseOtherIp, 'function');
  assert.equal(limiter.tryAcquire('203.0.113.21'), null);
  assert.equal(limiter.activeCount('203.0.113.22'), 1);

  releaseA?.();
  releaseB?.();
  releaseOtherIp?.();
});
