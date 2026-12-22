import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

export type McpState = 'ready' | 'unavailable' | 'not_configured';

export class MarketplaceClient {
  private client: Client | null = null;
  private transport: StreamableHTTPClientTransport | null = null;
  private connectPromise: Promise<Client> | null = null;
  private readonly endpoint = process.env.MCP_URL;
  private readonly authToken = process.env.MCP_HTTP_AUTH_TOKEN;
  private readonly tenantId = process.env.MCP_HTTP_TENANT_ID;

  get configured(): boolean {
    return Boolean(this.endpoint && this.authToken && this.tenantId);
  }

  get state(): McpState {
    if (!this.configured) return 'not_configured';
    return this.client ? 'ready' : 'unavailable';
  }

  private async connection(): Promise<Client> {
    if (!this.configured) throw new Error('MCP is not configured');
    if (this.client) return this.client;
    if (this.connectPromise) return this.connectPromise;
    this.connectPromise = (async () => {
      const endpoint = new URL(this.endpoint!);
      if (endpoint.protocol !== 'http:' && endpoint.protocol !== 'https:') throw new Error('Invalid MCP URL protocol');
      const client = new Client({ name: 'buywise-api', version: '0.1.0' }, { capabilities: {} });
      const transport = new StreamableHTTPClientTransport(endpoint, {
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
    const client = await this.connection();
    const result = await client.listTools();
    return result.tools.map((tool) => tool.name);
  }

  async callTool(name: string, args: Record<string, unknown>, timeoutMs = 100_000): Promise<unknown> {
    const client = await this.connection();
    const raw = await client.callTool({ name, arguments: args }, undefined, { timeout: timeoutMs });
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
  }

  async close(): Promise<void> {
    await this.client?.close().catch(() => undefined);
    await this.transport?.close().catch(() => undefined);
    this.client = null;
    this.transport = null;
  }
}
