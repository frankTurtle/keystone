import { createServer as createNodeServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import {
  createRemoteJWKSet,
  decodeProtectedHeader,
  exportJWK,
  generateKeyPair,
  jwtVerify,
} from 'jose';
import { tags } from '../src/audit.js';
import { AuthError, apiKeyAuth, type AuthProvider } from '../src/auth/index.js';
import { createHttpServer } from '../src/http.js';
import { grantCommandFromEnv, type GrantSource } from '../src/peer-wag.js';
import { grantIssuerFromEnv } from '../src/wag-issuer.js';
import { peersFromEnv, type Peer } from '../src/peers.js';
import { createServer } from '../src/server.js';

const closers: Array<() => void> = [];
afterEach(() => closers.splice(0).forEach((close) => close()));

async function listen(auth: AuthProvider) {
  const server = createHttpServer({ auth });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  closers.push(() => server.close());
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** A downstream agent over real HTTP that only accepts `peer-key`. It runs this template too. */
async function startPeer() {
  return `${await listen(apiKeyAuth(['peer-key']))}/mcp`;
}

/**
 * A downstream agent with a minimal WAG authorization server in front: it publishes metadata,
 * trades any grant at POST /token for `tok-<n>`, and accepts only those tokens.
 */
async function startWagPeer(advertisedIssuer?: string) {
  const exchanges: Array<Record<string, string>> = [];
  const send = (res: import('node:http').ServerResponse, body: unknown) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  const base = await listen({
    name: 'test-wag',
    async handleRequest(req, res, url) {
      if (url.pathname === '/.well-known/oauth-authorization-server') {
        const origin = `http://${req.headers.host}`;
        send(res, { issuer: advertisedIssuer ?? origin, token_endpoint: `${origin}/token` });
        return true;
      }
      if (url.pathname !== '/token') return false;
      let body = '';
      for await (const chunk of req) body += chunk;
      exchanges.push(Object.fromEntries(new URLSearchParams(body)));
      send(res, { access_token: `tok-${exchanges.length}`, token_type: 'Bearer', expires_in: 300 });
      return true;
    },
    async verify(token) {
      if (!token?.startsWith('tok-')) throw new AuthError('Invalid token.');
      return { subject: 'wag-agent', scopes: ['*'] };
    },
  });
  return { base, url: `${base}/mcp`, exchanges };
}

/** Connect to an agent in memory, as a caller with `scopes`. */
async function connect(peers: Peer[], scopes = ['*'], grants?: GrantSource) {
  const authInfo: AuthInfo = { token: 't', clientId: 'caller', scopes };
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  // Stand in for http.ts, which attaches the verified caller to each request.
  const send = clientSide.send.bind(clientSide);
  clientSide.send = (message, options) => send(message, { ...options, authInfo });
  await createServer('caller', { peers, timeout: 5_000, grants }).connect(serverSide);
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

const wagPeer = (url: string, wag: Peer['wag'] = {}): Peer => ({
  ...peer(url, { wag }),
  token: undefined,
});

describe('agent', () => {
  it('delegates a tool call to a peer, authenticating as itself', async () => {
    const client = await connect([peer(await startPeer())]);
    const res = await delegate(client);
    // The peer sees the agent's key, not the caller's identity.
    expect(JSON.parse(text(res))).toEqual({ subject: 'api-key', scopes: ['*'] });
  });

  it('tags delegate as egress, so the audit policy sees data leaving', async () => {
    const { tools } = await (await connect([])).listTools();
    const delegateTool = tools.find((t) => t.name === 'delegate');
    expect(delegateTool?._meta).toEqual(tags('egress'));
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

describe('wag peers', () => {
  it('exchanges one grant for a peer-restricted token and reuses it', async () => {
    const peerServer = await startWagPeer();
    const requests: Parameters<GrantSource>[0][] = [];
    const grants: GrantSource = async (request) => {
      requests.push(request);
      return 'signed-grant';
    };
    const client = await connect([wagPeer(peerServer.url, { scope: 'mcp' })], ['*'], grants);
    expect(JSON.parse(text(await delegate(client)))).toEqual({
      subject: 'wag-agent',
      scopes: ['*'],
    });
    await delegate(client);
    // The grant names the peer's issuer, and the token is asked for the peer's MCP URL only.
    expect(requests).toEqual([
      { audience: peerServer.base, resource: peerServer.url, scope: 'mcp' },
    ]);
    expect(peerServer.exchanges).toEqual([
      {
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: 'signed-grant',
        resource: peerServer.url,
        scope: 'mcp',
      },
    ]);
  });

  it('refuses a peer that names an issuer on another origin', async () => {
    const peerServer = await startWagPeer('https://other.example');
    const client = await connect([wagPeer(peerServer.url)], ['*'], async () => 'signed-grant');
    const res = await delegate(client);
    expect(res.isError).toBe(true);
    expect(text(res)).toMatch(/another origin/);
    expect(peerServer.exchanges).toEqual([]);
  });

  it('runs WAG_GRANT_COMMAND with the audience filled in', async () => {
    const source = grantCommandFromEnv({ WAG_GRANT_COMMAND: 'echo grant-for {aud}' });
    expect(
      await source?.({ audience: 'https://peer.test', resource: 'https://peer.test/mcp' }),
    ).toBe('grant-for https://peer.test');
    expect(grantCommandFromEnv({})).toBeUndefined();
  });
});

describe('own grant issuer', () => {
  async function startIssuer() {
    const { privateKey } = await generateKeyPair('ES256', { extractable: true });
    const jwk = JSON.stringify(await exportJWK(privateKey));
    const server = createNodeServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    closers.push(() => server.close());
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const issuer = grantIssuerFromEnv({
      WAG_GRANT_JWK: jwk,
      PUBLIC_URL: base,
      WAG_AGENT_SUB: 'agent:test',
    })!;
    server.on('request', (req, res) => {
      void issuer.routes(req, res, new URL(req.url ?? '/', base)).then((handled) => {
        if (!handled) res.writeHead(404).end();
      });
    });
    return { base, issuer };
  }

  it('signs grants that verify against the key it publishes', async () => {
    const { base, issuer } = await startIssuer();
    const request = { audience: 'https://peer.test', resource: 'https://peer.test/mcp' };
    const grant = await issuer.grants(request);
    const discovery = await (await fetch(`${base}/.well-known/openid-configuration`)).json();
    expect(discovery).toEqual({ issuer: base, jwks_uri: `${base}/jwks.json` });
    const keys = createRemoteJWKSet(new URL(discovery.jwks_uri));
    const { payload } = await jwtVerify(grant, keys, {
      issuer: base,
      audience: 'https://peer.test',
    });
    expect(payload.sub).toBe('agent:test');
    expect(payload.exp! - payload.iat!).toBeLessThanOrEqual(60);
    expect(decodeProtectedHeader(grant).typ).toBe('tailwag+jwt');
    // Single-use: every grant gets its own jti.
    const again = await issuer.grants(request);
    expect((await jwtVerify(again, keys)).payload.jti).not.toBe(payload.jti);
    const jwks = await (await fetch(`${base}/jwks.json`)).json();
    expect(jwks.keys[0].d).toBeUndefined();
  });

  it('is off without WAG_GRANT_JWK and refuses bad config', () => {
    expect(grantIssuerFromEnv({})).toBeUndefined();
    expect(() => grantIssuerFromEnv({ WAG_GRANT_JWK: '{}' })).toThrow(/PUBLIC_URL/);
    expect(() =>
      grantIssuerFromEnv({ WAG_GRANT_JWK: '{"kty":"RSA"}', PUBLIC_URL: 'https://a.test' }),
    ).toThrow(/ES256/);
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
    const both = '[{"name":"a","url":"https://a.test/mcp","token":"t","wag":{}}]';
    expect(() => peersFromEnv({ PEERS_JSON: both })).toThrow(/not both/);
    const dup = '[{"name":"a","url":"https://a.test/mcp"},{"name":"a","url":"https://b.test/mcp"}]';
    expect(() => peersFromEnv({ PEERS_JSON: dup })).toThrow(/unique/);
  });
});
