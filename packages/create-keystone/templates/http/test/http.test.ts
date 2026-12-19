import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { toArrayAsync } from '@modelcontextprotocol/sdk/shared/responseMessage.js';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import { apiKeyAuth, noAuth, oidcAuth, type AuthProvider } from '../src/auth/index.js';
import { createHttpServer } from '../src/http.js';

const closers: Array<() => void> = [];
afterEach(() => closers.splice(0).forEach((close) => close()));

async function start(auth: AuthProvider) {
  const server = createHttpServer({ auth });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  closers.push(() => server.close());
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function connect(base: string, token?: string) {
  const client = new Client({ name: 'test', version: '0.0.0' });
  const requestInit = token ? { headers: { authorization: `Bearer ${token}` } } : undefined;
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit }));
  closers.push(() => void client.close());
  return client;
}

const post = (base: string, headers: Record<string, string> = {}) =>
  fetch(`${base}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });

describe('http server', () => {
  it('serves tools without auth', async () => {
    const client = await connect(await start(noAuth()));
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toContain('whoami');
  });

  it('keeps MCP tasks across stateless requests', async () => {
    const client = await connect(await start(noAuth()));
    const stream = client.experimental.tasks.callToolStream(
      { name: 'long_job', arguments: { steps: 2, stepMs: 10 } },
      undefined,
      { task: { ttl: 60_000 } },
    );
    const types = (await toArrayAsync(stream)).map((m) => m.type);
    expect(types[0]).toBe('taskCreated');
    expect(types.at(-1)).toBe('result');
  });

  it('exposes health and rejects other paths and methods', async () => {
    const base = await start(noAuth());
    expect((await fetch(`${base}/healthz`)).status).toBe(200);
    expect((await fetch(`${base}/nope`)).status).toBe(404);
    expect((await fetch(`${base}/mcp`)).status).toBe(405);
  });

  it('issues a session ID that the client sends back, and audits calls under it', async () => {
    const base = await start(noAuth());
    const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`));
    const client = new Client({ name: 'test', version: '0.0.0' });
    await client.connect(transport);
    closers.push(() => void client.close());
    const logs = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      // whoami is in every http-based template (the agent template reuses this test).
      await client.callTool({ name: 'whoami', arguments: {} });
      await client.callTool({ name: 'whoami', arguments: {} });
      const records = logs.mock.calls.map(([line]) => JSON.parse(String(line)));
      expect(transport.sessionId).toBeTruthy();
      expect(records.map((r) => [r.tool, r.sessionId])).toEqual([
        ['whoami', transport.sessionId],
        ['whoami', transport.sessionId],
      ]);
    } finally {
      logs.mockRestore();
    }
    expect((await post(base, { 'mcp-session-id': 'not valid' })).status).toBe(400);
  });

  it('rejects browser origins that are not allowed', async () => {
    const base = await start(noAuth());
    expect((await post(base, { origin: 'https://evil.example' })).status).toBe(403);
  });
});

describe('api-key auth', () => {
  it('rejects missing and wrong keys, accepts the right one', async () => {
    const base = await start(apiKeyAuth(['secret']));
    expect((await post(base)).status).toBe(401);
    expect((await post(base, { authorization: 'Bearer nope' })).status).toBe(401);
    const client = await connect(base, 'secret');
    expect((await client.listTools()).tools.length).toBeGreaterThan(0);
  });
});

describe('api-key identities', () => {
  it('reports each key as its own caller with its own scopes', async () => {
    const base = await start(
      apiKeyAuth([{ key: 'alice-key', subject: 'alice', scopes: ['notes:read'] }, 'admin-key']),
    );
    const whoami = async (key: string) => {
      const res = await (await connect(base, key)).callTool({ name: 'whoami', arguments: {} });
      return JSON.parse((res.content as Array<{ text: string }>)[0].text);
    };
    expect(await whoami('alice-key')).toEqual({ subject: 'alice', scopes: ['notes:read'] });
    expect(await whoami('admin-key')).toEqual({ subject: 'api-key', scopes: ['*'] });
  });
});

describe('oidc auth', () => {
  async function issuer() {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = { ...(await exportJWK(publicKey)), alg: 'RS256', kid: 'k1' };
    const keys = createLocalJWKSet({ keys: [jwk] });
    const provider = oidcAuth({ issuer: 'https://idp.test/', audience: 'api', keys });
    const sign = (claims: Record<string, unknown> = {}, aud = 'api') =>
      new SignJWT({ scope: 'notes:read notes:write', ...claims })
        .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
        .setIssuer('https://idp.test/')
        .setAudience(aud)
        .setSubject('user-1')
        .setExpirationTime('5m')
        .sign(privateKey);
    return { provider, sign };
  }

  it('accepts a valid token and passes identity to tools', async () => {
    const { provider, sign } = await issuer();
    const client = await connect(await start(provider), await sign());
    const res = await client.callTool({ name: 'whoami', arguments: {} });
    expect(JSON.parse((res.content as Array<{ text: string }>)[0].text)).toEqual({
      subject: 'user-1',
      scopes: ['notes:read', 'notes:write'],
    });
  });

  it('rejects wrong audience and garbage, and advertises metadata', async () => {
    const { provider, sign } = await issuer();
    const base = await start(provider);
    const wrongAud = await post(base, { authorization: `Bearer ${await sign({}, 'other')}` });
    expect(wrongAud.status).toBe(401);
    expect((await post(base, { authorization: 'Bearer garbage' })).status).toBe(401);
    const noToken = await post(base);
    expect(noToken.headers.get('www-authenticate')).toContain('oauth-protected-resource');
    const meta = await (await fetch(`${base}/.well-known/oauth-protected-resource`)).json();
    expect(meta.authorization_servers).toEqual(['https://idp.test/']);
  });
});
