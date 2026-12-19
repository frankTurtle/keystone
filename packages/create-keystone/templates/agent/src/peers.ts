import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { parse } from './config.js';
import { dropWagToken, wagToken, type GrantSource } from './peer-wag.js';

const peerSchema = z
  .object({
    /** Name callers use to pick this peer. */
    name: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/, 'use lowercase letters, digits, - and _'),
    /** The peer's streamable HTTP endpoint, for example https://notes.example.com/mcp. */
    url: z.string().url(),
    /**
     * This agent's own credential for the peer. The caller's token is never forwarded: the MCP spec
     * forbids token passthrough, and each hop should authenticate as itself.
     */
    token: z.string().optional(),
    /**
     * Authenticate with a Workload Authorization Grant instead of a static token: the agent exchanges
     * a fresh grant at the peer's token endpoint for a short-lived token limited to this peer.
     */
    wag: z.object({ scope: z.string().optional() }).optional(),
    /** Peer tools callers may run. Omit to allow every tool the peer lists. */
    tools: z.array(z.string()).optional(),
    /** Scopes a caller needs to delegate to this peer. Default: `delegate:<name>`. Use [] for any caller. */
    scopes: z.array(z.string()).optional(),
  })
  .refine((p) => !(p.token && p.wag), 'use token or wag, not both')
  .transform((p) => ({ ...p, scopes: p.scopes ?? [`delegate:${p.name}`] }));

export type Peer = z.output<typeof peerSchema>;

const peersSchema = z
  .array(peerSchema)
  .refine(
    (peers) => new Set(peers.map((p) => p.name)).size === peers.length,
    'peer names must be unique',
  );

/**
 * Peers come from `PEERS_JSON`, set by whoever deploys this agent, never from a caller, so a caller
 * cannot point the agent at an arbitrary URL.
 *   PEERS_JSON=[{"name":"notes","url":"https://notes.example.com/mcp","token":"...","tools":["search"]}]
 */
export function peersFromEnv(env: NodeJS.ProcessEnv = process.env): Peer[] {
  let raw: unknown;
  try {
    raw = JSON.parse(env.PEERS_JSON || '[]');
  } catch {
    throw new Error('PEERS_JSON is not valid JSON.');
  }
  return parse(peersSchema, raw, 'PEERS_JSON');
}

const timeoutSchema = z.object({
  PEER_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
});

export function peerTimeoutFromEnv(env: NodeJS.ProcessEnv = process.env): number {
  return parse(timeoutSchema, env).PEER_TIMEOUT_MS;
}

export interface PeerOptions {
  /** Per-call timeout, in ms. */
  timeout: number;
  /** Where grants come from, for peers that use WAG. */
  grants?: GrantSource;
}

/**
 * Open a client to `peer`, run `fn`, and close it. One connection per call keeps the agent
 * stateless like the server it runs in, so it behaves the same on a VM, a container or Lambda.
 */
export async function withPeer<T>(
  peer: Peer,
  { grants }: PeerOptions,
  fn: (client: Client) => Promise<T>,
): Promise<T> {
  const bearer = peer.wag ? await wagToken(peer.url, grants, peer.wag.scope) : peer.token;
  const requestInit = bearer ? { headers: { authorization: `Bearer ${bearer}` } } : undefined;
  const client = new Client({ name: '{{name}}', version: '0.1.0' });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(peer.url), { requestInit }));
    return await fn(client);
  } catch (err) {
    // The peer may have rotated keys or restarted: the next call exchanges a fresh grant.
    if (peer.wag) dropWagToken(peer.url);
    throw err;
  } finally {
    await client.close();
  }
}

export function allowsTool(peer: Peer, tool: string): boolean {
  return !peer.tools || peer.tools.includes(tool);
}

/** Run one tool on a peer. The peer's result, error results included, goes back to the caller as-is. */
export function callPeerTool(
  peer: Peer,
  tool: string,
  args: Record<string, unknown>,
  opts: PeerOptions,
): Promise<CallToolResult> {
  return withPeer(
    peer,
    opts,
    async (client) =>
      (await client.callTool({ name: tool, arguments: args }, undefined, {
        timeout: opts.timeout,
      })) as CallToolResult,
  );
}
