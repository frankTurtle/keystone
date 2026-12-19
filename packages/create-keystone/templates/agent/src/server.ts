import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { registerApiTools } from './api-tools.js';
import { tags, withAudit } from './audit.js';
import { hasScopes, identityOf } from './auth/index.js';
import { grantCommandFromEnv, type GrantSource } from './peer-wag.js';
import { ownedTaskStore, registerTaskTools, taskOptions } from './tasks.js';
import { envIssuer } from './wag-issuer.js';
import {
  allowsTool,
  callPeerTool,
  peerTimeoutFromEnv,
  peersFromEnv,
  withPeer,
  type Peer,
} from './peers.js';

const fail = (text: string): CallToolResult => ({
  isError: true,
  content: [{ type: 'text', text }],
});
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));
const json = (value: unknown): CallToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(value, null, 2) }],
});

export interface AgentOptions {
  /** Downstream MCP servers this agent can hand work to. Default: PEERS_JSON. */
  peers?: Peer[];
  /** Per-call timeout for peers, in ms. Default: PEER_TIMEOUT_MS or 30000. */
  timeout?: number;
  /**
   * Where grants come from, for peers with `wag`. Default: WAG_GRANT_COMMAND, else this agent's own
   * issuer (WAG_GRANT_JWK).
   */
  grants?: GrantSource;
}

// Read once, at startup: http.ts builds a server per request, and a bad PEERS_JSON should stop the
// process before it serves anything.
const envPeers = peersFromEnv();
const envTimeout = peerTimeoutFromEnv();
const envGrants = grantCommandFromEnv() ?? envIssuer?.grants;

/**
 * An MCP server that is also an MCP client: callers reach other agents (any MCP server) through it,
 * with this server's auth in front and its own credentials behind. Transport-agnostic: http.ts
 * attaches streamable HTTP. `owner` (the caller's subject) scopes MCP tasks to that caller.
 */
export function createServer(
  owner: string,
  { peers = envPeers, timeout = envTimeout, grants = envGrants }: AgentOptions = {},
): McpServer {
  const tasks = ownedTaskStore(owner);
  // Audited like the http template; `delegate` is tagged egress (see the README).
  const server = withAudit(
    new McpServer({ name: '{{name}}', version: '0.1.0' }, taskOptions(tasks)),
  );
  const byName = new Map(peers.map((p) => [p.name, p]));
  const peerOptions = { timeout, grants };

  server.registerTool(
    'whoami',
    { title: 'Who am I', description: 'Return the authenticated identity of the caller.' },
    async (extra) => json(identityOf(extra)),
  );

  server.registerTool(
    'list_peers',
    {
      title: 'List peers',
      description:
        'List the agents (MCP servers) you may delegate to, with the tools each one offers.',
      annotations: { readOnlyHint: true },
    },
    async (extra) => {
      const identity = identityOf(extra);
      const visible = peers.filter((p) => hasScopes(identity, p.scopes));
      const listed = await Promise.all(
        visible.map(async (peer) => {
          try {
            const { tools } = await withPeer(peer, peerOptions, (client) =>
              client.listTools(undefined, { timeout }),
            );
            return {
              name: peer.name,
              tools: tools
                .filter((t) => allowsTool(peer, t.name))
                .map((t) => ({
                  name: t.name,
                  description: t.description,
                  inputSchema: t.inputSchema,
                })),
            };
          } catch (err) {
            return { name: peer.name, error: message(err) };
          }
        }),
      );
      return json(listed);
    },
  );

  server.registerTool(
    'delegate',
    {
      title: 'Delegate',
      description:
        'Run a tool on another agent and return its result. Call list_peers first to see what each one offers.',
      inputSchema: {
        peer: z.string().describe('Peer name, from list_peers'),
        tool: z.string().describe('Tool to run on the peer'),
        arguments: z.record(z.string(), z.unknown()).default({}).describe("The tool's arguments"),
      },
      annotations: { openWorldHint: true },
      _meta: tags('egress'),
    },
    async ({ peer: name, tool, arguments: args }, extra) => {
      const peer = byName.get(name);
      // Unknown and forbidden peers get the same answer, so callers cannot probe for peer names.
      if (!peer || !hasScopes(identityOf(extra), peer.scopes))
        return fail(`No peer named "${name}".`);
      if (!allowsTool(peer, tool)) return fail(`Peer "${name}" does not allow tool "${tool}".`);
      try {
        return await callPeerTool(peer, tool, args, peerOptions);
      } catch (err) {
        return fail(`Peer "${name}" failed: ${message(err)}`);
      }
    },
  );

  registerApiTools(server);
  registerTaskTools(server, tasks);

  return server;
}
