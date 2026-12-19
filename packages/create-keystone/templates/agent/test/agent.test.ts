import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import { apiKeyAuth } from '../src/auth/index.js';
import { createHttpServer } from '../src/http.js';
import { peersFromEnv, type Peer } from '../src/peers.js';
import { createServer } from '../src/server.js';

const closers: Array<() => void> = [];
afterEach(() => closers.splice(0).forEach((close) => close()));

/** A downstream agent over real HTTP that only accepts `peer-key`. It runs this template too. */
async function startPeer() {
  const server = createHttpServer({ auth: apiKeyAuth(['peer-key']) });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  closers.push(() => server.close());
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
}

/** Connect to an agent in memory, as a caller with `scopes`. */
async function connect(peers: Peer[], scopes = ['*']) {
  const authInfo: AuthInfo = { token: 't', clientId: 'caller', scopes };
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  // Stand in for http.ts, which attaches the verified caller to each request.
  const send = clientSide.send.bind(clientSide);
  clientSide.send = (message, options) => send(message, { ...options, authInfo });
  await createServer({ peers, timeout: 5_000 }).connect(serverSide);
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(clientSide);
  closers.push(() => void client.close());
  return client;
}

const delegate = (client: Client, peerName = 'helper', tool = 'whoami') =>
  client.callTool({ name: 'delegate', arguments: { peer: peerName, tool, arguments: {} } });
const text = (res: unknown) => (res as { content: Array<{ text: string }> }).content[0].text;
const peer = (url: string, extra: Partial<Peer> = {}): Peer => ({
  name: 'helper',
  url,
  token: 'peer-key',
  scopes: ['delegate:helper'],
  ...extra,
});

describe('agent', () => {
  it('delegates a tool call to a peer, authenticating as itself', async () => {
    const client = await connect([peer(await startPeer())]);
    const res = await delegate(client);
    // The peer sees the agent's key, not the caller's identity.
    expect(JSON.parse(text(res))).toEqual({ subject: 'api-key', scopes: ['*'] });
  });

  it('lists peers with only the tools they allow', async () => {
    const client = await connect([peer(await startPeer(), { tools: ['whoami'] })]);
    const [listed] = JSON.parse(text(await client.callTool({ name: 'list_peers', arguments: {} })));
    expect(listed.name).toBe('helper');
    expect(listed.tools.map((t: { name: string }) => t.name)).toEqual(['whoami']);
  });

  it('refuses tools outside the allow-list, unknown peers and callers without the scope', async () => {
    const url = await startPeer();

    const allowed = await connect([peer(url, { tools: ['whoami'] })]);
    expect(text(await delegate(allowed, 'helper', 'list_peers'))).toMatch(/does not allow/);
    expect(text(await delegate(allowed, 'nope'))).toMatch(/No peer named/);

    const unscoped = await connect([peer(url)], ['notes:read']);
    const res = await delegate(unscoped);
    expect(res.isError).toBe(true);
    expect(text(res)).toMatch(/No peer named/);
    const listed = await unscoped.callTool({ name: 'list_peers', arguments: {} });
    expect(JSON.parse(text(listed))).toEqual([]);
  });

  it('reports a peer that rejects its credential as an error result', async () => {
    const client = await connect([peer(await startPeer(), { token: 'wrong' })]);
    const res = await delegate(client);
    expect(res.isError).toBe(true);
    expect(text(res)).toMatch(/Peer "helper" failed/);
  });
});

describe('peersFromEnv', () => {
  it('parses peers and defaults each one to its own delegate scope', () => {
    const env = { PEERS_JSON: '[{"name":"notes","url":"https://notes.example.com/mcp"}]' };
    expect(peersFromEnv(env)).toEqual([
      { name: 'notes', url: 'https://notes.example.com/mcp', scopes: ['delegate:notes'] },
    ]);
    expect(peersFromEnv({})).toEqual([]);
  });

  it('rejects bad JSON, bad URLs and duplicate names', () => {
    expect(() => peersFromEnv({ PEERS_JSON: '{' })).toThrow(/not valid JSON/);
    expect(() => peersFromEnv({ PEERS_JSON: '[{"name":"a","url":"nope"}]' })).toThrow(/url/);
    const dup = '[{"name":"a","url":"https://a.test/mcp"},{"name":"a","url":"https://b.test/mcp"}]';
    expect(() => peersFromEnv({ PEERS_JSON: dup })).toThrow(/unique/);
  });
});
