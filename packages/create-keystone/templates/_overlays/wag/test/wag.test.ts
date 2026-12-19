import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createTestIssuer } from 'tailwag/testing';
import { wagAuth } from '../src/auth/wag.js';
import { createHttpServer } from '../src/http.js';

const PUBLIC_URL = 'https://mcp.example.test';
const RESOURCE = `${PUBLIC_URL}/mcp`;
const closers: Array<() => void> = [];
afterEach(() => closers.splice(0).forEach((close) => close()));

async function start() {
  const issuer = await createTestIssuer({ issuer: 'https://identity.example.test/issuers/iss_test' });
  const auth = wagAuth({ publicUrl: PUBLIC_URL, issuers: [issuer.issuer], scopes: ['mcp'], fetch: issuer.fetch });
  const server = createHttpServer({ auth, publicUrl: PUBLIC_URL });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  closers.push(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const token = (assertion: string, resource = RESOURCE) =>
    fetch(`${base}/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
        resource,
      }),
    });
  return { base, issuer, token };
}

describe('wag auth', () => {
  it('publishes WAG authorization server metadata', async () => {
    const { base } = await start();
    const meta = (await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json()) as Record<string, unknown>;
    expect(meta.grant_types_supported).toContain('urn:ietf:params:oauth:grant-type:jwt-bearer');
    expect(meta.authorization_grant_profiles_supported).toContain('urn:ietf:params:oauth:grant-profile:wag');
  });

  it('exchanges a grant for a token that unlocks the MCP endpoint', async () => {
    const { base, issuer, token } = await start();
    const res = await token(await issuer.mint({ aud: PUBLIC_URL }));
    expect(res.status).toBe(200);
    const { access_token } = (await res.json()) as { access_token: string };
    const client = new Client({ name: 'test', version: '0.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${access_token}` } },
      }),
    );
    closers.push(() => void client.close());
    expect((await client.listTools()).tools.length).toBeGreaterThan(0);
  });

  it('accepts grants in the format Claude Managed Agents send', async () => {
    const { issuer, token } = await start();
    // Header typ and claims from Anthropic's "Accept workload authorization grants" guide.
    const grant = await issuer.mint({
      aud: [PUBLIC_URL],
      header: { typ: 'oauth-wag+jwt' },
      claims: { platform: 'managed_agents', tenant: 'org_test' },
    });
    expect((await token(grant)).status).toBe(200);
    const idToken = await issuer.mint({ aud: PUBLIC_URL, header: { typ: 'JWT' } });
    expect((await token(idToken)).status).toBe(400);
  });

  it('rejects broken grants, other resources and unauthenticated MCP calls', async () => {
    const { base, issuer, token } = await start();
    for (const broken of [{ expired: true }, { badTyp: true }, { algNone: true }, { hs256: true }] as const) {
      expect((await token(await issuer.mint({ aud: PUBLIC_URL, ...broken }))).status).toBe(400);
    }
    expect((await token(await issuer.mint({ aud: PUBLIC_URL }), 'https://elsewhere.example/mcp')).status).toBe(400);
    const mcp = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect(mcp.status).toBe(401);
  });

  it('does not trust unknown issuers', async () => {
    const { token } = await start();
    const stranger = await createTestIssuer({ issuer: 'https://identity.example.test/issuers/iss_other' });
    expect((await token(await stranger.mint({ aud: PUBLIC_URL }))).status).toBe(400);
  });
});
