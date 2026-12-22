import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

export type McpState = 'ready' | 'unavailable' | 'not_configured';

/** Thrown when the concurrency gate cannot admit a call within its wait budget. */
export class McpBusyError extends Error {
  constructor(message = 'MCP comparison concurrency limit reached') {
    super(message);
    this.name = 'McpBusyError';
  }
}

const abortError = (signal?: AbortSignal): Error => {
  const reason = signal?.reason;
  if (reason instanceof Error) return reason;
  const error = new Error('Aborted');
  error.name = 'AbortError';
  return error;
};

/**
 * FIFO concurrency gate bounding how many upstream tool calls run at once.
 * On the Render Free plan (512 MB shared by Node + Python MCP) an unbounded
 * fan-out of compares is an OOM risk, so excess calls queue briefly and then
 * fail fast with McpBusyError instead of piling onto the container. Mobile
 * clients already treat failures as retryable with an explanation.
 */
export class ConcurrencyGate {
  private active = 0;
  private readonly waiters: Array<{
    grant: () => void;
    timer: NodeJS.Timeout;
    signal?: AbortSignal;
    onAbort?: () => void;
  }> = [];

  constructor(private readonly maxConcurrent: number, private readonly maxWaiting = 16) {}

  get activeCount(): number {
    return this.active;
  }

  get waitingCount(): number {
    return this.waiters.length;
  }

  async acquire(waitBudgetMs: number, signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) throw abortError(signal);
    if (this.active < this.maxConcurrent) {
      this.active += 1;
      return this.releaser();
    }
    if (this.waiters.length >= this.maxWaiting) throw new McpBusyError();
    return new Promise<() => void>((resolve, reject) => {
      const entry: ConcurrencyGate['waiters'][number] = {
        grant: () => resolve(this.releaser()),
        timer: setTimeout(() => {
          this.remove(entry);
          reject(new McpBusyError());
        }, Math.max(0, waitBudgetMs)),
      };
      if (signal) {
        entry.signal = signal;
        entry.onAbort = () => {
          this.remove(entry);
          reject(abortError(signal));
        };
        signal.addEventListener('abort', entry.onAbort, { once: true });
      }
      this.waiters.push(entry);
    });
  }

  private remove(entry: ConcurrencyGate['waiters'][number]): void {
    clearTimeout(entry.timer);
    if (entry.signal && entry.onAbort) entry.signal.removeEventListener('abort', entry.onAbort);
    const index = this.waiters.indexOf(entry);
    if (index >= 0) this.waiters.splice(index, 1);
  }

  private releaser(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.waiters.shift();
      if (next) {
        this.remove(next);
        next.grant();
      } else {
        this.active -= 1;
      }
    };
  }
}

const parsePositiveInt = (value: string | undefined, fallback: number, min: number, max: number): number => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
};

type ClientFactory = (name: string, version: string) => Client;
type TransportFactory = (
  endpoint: URL,
  options: ConstructorParameters<typeof StreamableHTTPClientTransport>[1],
) => StreamableHTTPClientTransport;

export class MarketplaceClient {
  private client: Client | null = null;
  private transport: StreamableHTTPClientTransport | null = null;
  private connectPromise: Promise<Client> | null = null;
  private readonly endpoint = process.env.MCP_URL;
  private readonly authToken = process.env.MCP_HTTP_AUTH_TOKEN;
  private readonly tenantId = process.env.MCP_HTTP_TENANT_ID;
  private readonly gate = new ConcurrencyGate(
    parsePositiveInt(process.env.MCP_MAX_CONCURRENT_CALLS, 4, 1, 16),
  );
  private readonly queueWaitMs = parsePositiveInt(process.env.MCP_QUEUE_TIMEOUT_MS, 15_000, 0, 120_000);

  constructor(
    private readonly clientFactory: ClientFactory = (name, version) => new Client({ name, version }, { capabilities: {} }),
    private readonly transportFactory: TransportFactory = (endpoint, options) => new StreamableHTTPClientTransport(endpoint, options),
  ) {}

  get configured(): boolean {
    return Boolean(this.endpoint && this.authToken && this.tenantId);
  }

  get state(): McpState {
    if (!this.configured) return 'not_configured';
    return this.client ? 'ready' : 'unavailable';
  }

  private async resetConnection(failedClient?: Client): Promise<void> {
    // Drop and close the cached session so the next call reconnects rather than
    // retaining a failed Streamable HTTP transport. Do not tear down a newer
    // client if another concurrent call has already reconnected successfully.
    if (failedClient && this.client !== failedClient) return;
    const client = this.client;
    const transport = this.transport;
    this.client = null;
    this.transport = null;
    await client?.close().catch(() => undefined);
    await transport?.close().catch(() => undefined);
  }

  private async connection(): Promise<Client> {
    if (!this.configured) throw new Error('MCP is not configured');
    if (this.client) return this.client;
    if (this.connectPromise) return this.connectPromise;
    this.connectPromise = (async () => {
      const endpoint = new URL(this.endpoint!);
      if (endpoint.protocol !== 'http:' && endpoint.protocol !== 'https:') throw new Error('Invalid MCP URL protocol');
      const client = this.clientFactory('buywise-api', '0.1.0');
      const transport = this.transportFactory(endpoint, {
        requestInit: {
          headers: {
            Authorization: `Bearer ${this.authToken}`,
            'X-MCP-Tenant': this.tenantId!,
          },
        },
      });
      try {
        await client.connect(transport);
        this.client = client;
        this.transport = transport;
        return client;
      } catch (error) {
        await client.close().catch(() => undefined);
        throw error;
      } finally {
        this.connectPromise = null;
      }
    })();
    return this.connectPromise;
  }

  async listTools(): Promise<string[]> {
    let client: Client;
    try {
      client = await this.connection();
    } catch (error) {
      await this.resetConnection();
      throw error;
    }
    try {
      const result = await client.listTools();
      return result.tools.map((tool) => tool.name);
    } catch (error) {
      await this.resetConnection(client);
      throw error;
    }
  }

  async callTool(name: string, args: Record<string, unknown>, timeoutMs = 100_000, signal?: AbortSignal): Promise<unknown> {
    if (signal?.aborted) throw abortError(signal);
    const release = await this.gate.acquire(this.queueWaitMs, signal);
    try {
      const client = await this.connection();
      let raw: unknown;
      try {
        raw = await client.callTool({ name, arguments: args }, undefined, { timeout: timeoutMs, signal });
      } catch (error) {
        // Transport/SDK-level failures (timeout, dropped session) invalidate
        // the cached connection; a user abort does not.
        if (!signal?.aborted) await this.resetConnection(client);
        throw error;
      }
      const response = raw as { isError?: boolean; structuredContent?: unknown; content?: unknown };
      const content = Array.isArray(response.content) ? response.content : [];
      const texts = content.flatMap((value) => {
        if (!value || typeof value !== 'object') return [];
        const item = value as { type?: unknown; text?: unknown };
        return item.type === 'text' && typeof item.text === 'string' ? [item.text] : [];
      });
      if (response.isError) throw new Error(texts.join('\n') || `MCP tool ${name} failed`);
      if (response.structuredContent && typeof response.structuredContent === 'object') return response.structuredContent;
      for (const text of texts) {
        try { return JSON.parse(text) as unknown; } catch { /* The server can return a plain-text diagnostic. */ }
      }
      return { text: texts.join('\n') };
    } finally {
      release();
    }
  }

  async close(): Promise<void> {
    await this.client?.close().catch(() => undefined);
    await this.transport?.close().catch(() => undefined);
    await this.resetConnection();
  }
}
