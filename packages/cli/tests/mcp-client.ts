// An in-memory MCP client wired to the forma-stack server, for the MCP tests.

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { afterEach } from 'vitest';
import type { AnyCommandSpec } from '../src/core/commands.js';
import { createMcpServer, type McpServerOptions } from '../src/mcp.js';
import { ownVersion } from '../src/core/versions.js';

const open: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const close of open.splice(0)) await close();
});

export async function connect(
  root: string,
  specs?: readonly AnyCommandSpec[],
  opts: Pick<McpServerOptions, 'docsOnly' | 'toolchain'> = {},
): Promise<Client> {
  const server = createMcpServer({ root, cliVersion: ownVersion(), ...(specs ? { specs } : {}), ...opts });
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'forma-cli-test', version: '0.0.0' });
  await client.connect(clientSide);
  open.push(async () => {
    await client.close();
    await server.close();
  });
  return client;
}

export async function call(client: Client, name: string, args: Record<string, unknown> = {}): Promise<CallToolResult> {
  return (await client.callTool({ name, arguments: args })) as CallToolResult;
}

export function textOf(result: CallToolResult): string {
  return result.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n');
}
