/**
 * Per-client cap for active search operations. This is separate from the MCP
 * transport gate: one user search can fan out to multiple source tool calls.
 * Permits are explicitly released by synchronous route finally blocks or by
 * async job executor finalizers.
 */
export class GuestSearchConcurrencyLimiter {
  private readonly activeByClient = new Map<string, number>();

  constructor(private readonly maxConcurrentPerClient = 2) {
    if (!Number.isInteger(maxConcurrentPerClient) || maxConcurrentPerClient < 1) {
      throw new RangeError('maxConcurrentPerClient must be a positive integer');
    }
  }

  tryAcquire(clientKey: string): (() => void) | null {
    const key = clientKey.trim() || 'unknown-client';
    const active = this.activeByClient.get(key) ?? 0;
    if (active >= this.maxConcurrentPerClient) return null;
    this.activeByClient.set(key, active + 1);

    let released = false;
    return () => {
      if (released) return;
      released = true;
      const current = this.activeByClient.get(key) ?? 0;
      if (current <= 1) this.activeByClient.delete(key);
      else this.activeByClient.set(key, current - 1);
    };
  }

  activeCount(clientKey: string): number {
    return this.activeByClient.get(clientKey.trim() || 'unknown-client') ?? 0;
  }
}
