import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import { apiKeyAuth, oidcAuth, type AuthProvider } from '../src/auth/index.js';
import { createApp } from '../src/app.js';

const BASE = 'https://example.lambda-url.us-east-2.on.aws';
const closers: Array<() => void> = [];
afterEach(() => closers.splice(0).forEach((close) => close()));

const appFor = (auth: AuthProvider) => {
  const handle = createApp({ auth });
  return (req: Request) => handle(req, BASE);
};

const post = (app: (r: Request) => Promise<Response>, headers: Record<string, string> = {}) =>
  app(
    new Request(`${BASE}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    }),
  );

describe('app', () => {
  it('serves health and rejects bad paths, methods and origins', async () => {
    const app = appFor(apiKeyAuth(['k']));
    expect((await app(new Request(`${BASE}/healthz`))).status).toBe(200);
    expect((await app(new Request(`${BASE}/nope`))).status).toBe(404);
    expect((await app(new Request(`${BASE}/mcp`))).status).toBe(405);
    expect((await post(app, { origin: 'https://evil.example', authorization: 'Bearer k' })).status).toBe(403);
  });

  it('enforces api keys and speaks MCP through a real client', async () => {
    const app = appFor(apiKeyAuth(['k']));
    expect((await post(app)).status).toBe(401);
    expect((await post(app, { authorization: 'Bearer nope' })).status).toBe(401);

    const client = new Client({ name: 'test', version: '0.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
      requestInit: { headers: { authorization: 'Bearer k' } },
      fetch: (input, init) => app(new Request(input, init)),
    });
    await client.connect(transport);
    closers.push(() => void client.close());
    expect((await client.listTools()).tools.map((t) => t.name)).toContain('add');
    // Stateless, so the app issues the session ID itself and the client echoes it back.
    expect(transport.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect((await post(app, { authorization: 'Bearer k', 'mcp-session-id': 'not valid' })).status).toBe(400);
  });
});

describe('oidc', () => {
  it('validates tokens, rejects wrong audience, advertises metadata', async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), alg: 'RS256', kid: 'k1' }] });
    const app = appFor(oidcAuth({ issuer: 'https://idp.test/', audience: 'api', keys }));
    const sign = (aud: string) =>
      new SignJWT({ scope: 'a b' })
        .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
        .setIssuer('https://idp.test/')
        .setAudience(aud)
        .setSubject('u1')
        .setExpirationTime('5m')
        .sign(privateKey);

    expect((await post(app, { authorization: `Bearer ${await sign('api')}` })).status).toBe(200);
    expect((await post(app, { authorization: `Bearer ${await sign('other')}` })).status).toBe(401);

    // Cognito-style access token: no `aud`, the app client is in `client_id`.
    const cognitoApp = appFor(
      oidcAuth({ issuer: 'https://idp.test/', audience: 'api', keys, audienceClaim: 'client_id' }),
    );
    const cognito = await new SignJWT({ client_id: 'api', token_use: 'access', scope: 'a' })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer('https://idp.test/')
      .setSubject('u1')
      .setExpirationTime('5m')
      .sign(privateKey);
    expect((await post(cognitoApp, { authorization: `Bearer ${cognito}` })).status).toBe(200);
    // A strict (default) provider rejects it: no `aud`.
    expect((await post(app, { authorization: `Bearer ${cognito}` })).status).toBe(401);
    expect((await post(app)).headers.get('www-authenticate')).toContain('oauth-protected-resource');
    const meta = await (await app(new Request(`${BASE}/.well-known/oauth-protected-resource`))).json();
    expect(meta.resource).toBe(`${BASE}/mcp`);
  });
});
