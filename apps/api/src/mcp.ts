import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

export type McpState = 'ready' | 'unavailable' | 'not_configured';

export type McpCallFailureKind = 'timeout' | 'transport_down' | 'dns_error' | 'remote_error';

export class McpCallError extends Error {
  readonly code: 'mcp_call_timeout' | 'mcp_transport_down' | 'mcp_dns_error' | 'mcp_remote_error';

  constructor(
    readonly kind: McpCallFailureKind,
    readonly toolName: string,
    readonly timeoutMs: number,
  ) {
    const code = kind === 'timeout' ? 'mcp_call_timeout'
      : kind === 'transport_down' ? 'mcp_transport_down'
        : kind === 'dns_error' ? 'mcp_dns_error' : 'mcp_remote_error';
    const message = kind === 'timeout'
      ? 'Внутренний вызов сервиса сравнения превысил допустимое время.'
      : kind === 'transport_down'
        ? 'Соединение с сервисом сравнения временно прервано.'
        : kind === 'dns_error'
          ? 'Не удалось разрешить DNS-имя сервиса сравнения.'
          : 'Сервис сравнения отклонил вызов инструмента.';
    super(message);
    this.name = 'McpCallError';
    this.code = code;
  }
}

function errorParts(error: unknown): Array<{ name: string; message: string; code: string }> {
  const values: unknown[] = [];
  let current = error;
  for (let depth = 0; depth < 3 && current; depth += 1) {
    values.push(current);
    current = typeof current === 'object' && current !== null && 'cause' in current
      ? (current as { cause?: unknown }).cause
      : null;
  }
  return values.map((value) => {
    if (value instanceof Error) {
      const row = value as Error & { code?: unknown };
      return {
        name: row.name,
        message: row.message.slice(0, 500),
        code: typeof row.code === 'string' || typeof row.code === 'number' ? String(row.code) : '',
      };
    }
    return { name: '', message: String(value ?? '').slice(0, 500), code: '' };
  });
}

/** Classify only the MCP boundary; source-level HTTP/CAPTCHA/parser statuses arrive as valid tool results. */
export function classifyMcpCallFailure(error: unknown): McpCallFailureKind {
  const parts = errorParts(error);
  const names = parts.map((part) => part.name.toLowerCase());
  const messages = parts.map((part) => part.message.toLowerCase());
  const codes = parts.map((part) => part.code.toUpperCase());
  // Explicit timeout names/codes/messages take precedence. An AbortError without
  // a timeout signal/message is an unexpected transport abort; caller-initiated
  // AbortSignal cancellation is handled before this classifier is reached.
  if (names.some((name) => name.includes('timeout'))
    || codes.some((code) => code === '-32001' || code.includes('TIMEOUT'))
    || messages.some((message) => /request timed out|timed out|timeout exceeded|deadline exceeded/.test(message))) {
    return 'timeout';
  }
  if (codes.some((code) => ['ENOTFOUND','EAI_AGAIN','EAI_FAIL','ENODATA'].includes(code))
    || messages.some((message) => /getaddrinfo|dns lookup|name resolution|could not resolve host|temporary failure in name resolution/.test(message))) {
    return 'dns_error';
  }
  if (names.some((name) => name === 'aborterror')
    || codes.some((code) => ['ECONNRESET','ECONNREFUSED','EPIPE','EHOSTUNREACH','ECONNABORTED','UND_ERR_SOCKET'].includes(code))
    || messages.some((message) => /fetch is aborted|fetch was aborted|fetch aborted|fetch failed|failed to fetch|socket hang up|connection reset|connection refused|connection dropped|network error|network request failed|premature close|transport closed|connection closed|econnreset|econnrefused|ehostunreach/.test(message))) {
    return 'transport_down';
  }
  return 'remote_error';
}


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
    parsePositiveInt(process.env.MCP_MAX_CONCURRENT_CALLS, 2, 1, 2),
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
  
  get concurrencyDiagnostics(): { active: number; waiting: number } {
    return { active: this.gate.activeCount, waiting: this.gate.waitingCount };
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
        await transport.close().catch(() => undefined);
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
      // connection() owns failed-client/transport cleanup. Avoid an unscoped
      // reset here: another concurrent waiter may already have reconnected.
      client = await this.connection();
    } catch (error) {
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
      let client: Client;
      try {
        client = await this.connection();
      } catch (error) {
        if (signal?.aborted) throw abortError(signal);
        throw new McpCallError(classifyMcpCallFailure(error), name, timeoutMs);
      }
      let raw: unknown;
      try {
        raw = await client.callTool({ name, arguments: args }, undefined, { timeout: timeoutMs, signal });
      } catch (error) {
        if (signal?.aborted) throw abortError(signal);
        // Any timed-out or disconnected Streamable HTTP session is discarded;
        // the next call obtains a fresh client/transport. The gate is always
        // released below, regardless of timeout, transport failure or abort.
        await this.resetConnection(client);
        throw new McpCallError(classifyMcpCallFailure(error), name, timeoutMs);
      }
      const response = raw as { isError?: boolean; structuredContent?: unknown; content?: unknown };
      const content = Array.isArray(response.content) ? response.content : [];
      const texts = content.flatMap((value) => {
        if (!value || typeof value !== 'object') return [];
        const item = value as { type?: unknown; text?: unknown };
        return item.type === 'text' && typeof item.text === 'string' ? [item.text] : [];
      });
      if (response.isError) throw new McpCallError('remote_error', name, timeoutMs);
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
