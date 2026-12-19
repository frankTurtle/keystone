import { SignJWT, generateKeyPair, importJWK, jwtVerify, type JWK } from 'jose';
import { WAG_JWT_TYP, createWagVerifier, wagMetadata } from 'tailwag';
import { wagTokenEndpoint } from 'tailwag/express';
import { AuthError, type AuthProvider } from './types.js';

export interface WagAuthOptions {
  /** Public base URL of this server. It is the authorization server issuer and hosts the /mcp resource. */
  publicUrl: string;
  /** Workload Identity Provider issuers you trust, e.g. https://identity.anthropic.com/issuers/iss_abc */
  issuers: string[];
  /** Scopes this server may grant. The first is the default. */
  scopes: string[];
  /** Private ES256 JWK used to sign the access tokens this server issues. Generated in memory if omitted. */
  signingKey?: JWK;
  tokenTtlSeconds?: number;
  /** Development only: trust http://localhost issuers such as `npx tailwag issuer`. */
  allowLocalhostIssuer?: boolean;
  /** Override fetch (used by tests). */
  fetch?: typeof fetch;
}

/**
 * Workload Authorization Grant (WAG) auth. This server is both a tiny OAuth authorization server
 * (POST /token accepts a WAG from a trusted issuer) and the resource server that checks the access
 * tokens it issues. No client secrets and no per-agent registration: you list trusted issuers once.
 * See https://github.com/frankTurtle/tailwag
 */
export function wagAuth(opts: WagAuthOptions): AuthProvider {
  const issuer = opts.publicUrl.replace(/\/$/, '');
  const resource = `${issuer}/mcp`;
  const ttl = opts.tokenTtlSeconds ?? 300;

  let keys: Promise<{ signing: CryptoKey | Uint8Array; verifying: CryptoKey | Uint8Array }> | undefined;
  const loadKeys = () =>
    (keys ??= (async () => {
      if (opts.signingKey) {
        const publicJwk: JWK = { ...opts.signingKey };
        delete publicJwk.d;
        return { signing: await importJWK(opts.signingKey, 'ES256'), verifying: await importJWK(publicJwk, 'ES256') };
      }
      const pair = await generateKeyPair('ES256');
      return { signing: pair.privateKey, verifying: pair.publicKey };
    })());

  const verifier = createWagVerifier({
    issuer,
    // Grant typs: Claude Managed Agents send oauth-wag+jwt; tailwag's test issuer sends tailwag+jwt.
    // Any other JWT (an ID or access token) is refused.
    acceptedTyps: ['oauth-wag+jwt', WAG_JWT_TYP],
    registrations: opts.issuers.map((url, i) => ({ id: `issuer-${i + 1}`, issuer: url })),
    // Only this server's own /mcp resource may be requested.
    authorizeResource: ({ resource: requested }) => requested === resource,
    defaultScope: opts.scopes[0] ?? 'mcp',
    allowedScopes: opts.scopes,
    // Narrow who may call here. `agent` has iss, sub, workspace and agentId; never use the nickname.
    // authorizeAgent: ({ agent }) => agent.workspace === 'wrkspc_...',
    insecureAllowLocalhostHttp: opts.allowLocalhostIssuer ?? false,
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
    issueAccessToken: async ({ agent, scope, resource: aud }) => ({
      access_token: await new SignJWT({ scope: scope.join(' ') })
        .setProtectedHeader({ alg: 'ES256' })
        .setIssuer(issuer)
        .setSubject(agent.sub)
        .setAudience(aud ?? resource)
        .setIssuedAt()
        .setExpirationTime(`${ttl}s`)
        .sign((await loadKeys()).signing),
      expires_in: ttl,
    }),
  });
  const tokenEndpoint = wagTokenEndpoint(verifier);

  return {
    name: 'wag',
    issuer,
    async handleRequest(req, res, url) {
      if (url.pathname === '/.well-known/oauth-authorization-server' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify(
            wagMetadata({ issuer, token_endpoint: `${issuer}/token`, response_types_supported: ['code'], scopes_supported: opts.scopes }),
          ),
        );
        return true;
      }
      if (url.pathname === '/token') {
        await tokenEndpoint(req, res);
        return true;
      }
      return false;
    },
    async verify(token) {
      if (!token) throw new AuthError('Missing bearer token.');
      try {
        const { payload } = await jwtVerify(token, (await loadKeys()).verifying, {
          issuer,
          audience: resource,
          algorithms: ['ES256'],
        });
        return { subject: payload.sub ?? 'unknown', scopes: String(payload.scope ?? '').split(' ').filter(Boolean) };
      } catch {
        throw new AuthError('Invalid or expired token.');
      }
    },
  };
}

/**
 * Build the provider from environment variables:
 *   PUBLIC_URL, WAG_ISSUERS (comma-separated), WAG_SCOPES (default "mcp"),
 *   WAG_SIGNING_JWK (private ES256 JWK; required unless PUBLIC_URL is loopback),
 *   WAG_TOKEN_TTL (seconds), WAG_ALLOW_LOCALHOST_ISSUER=1 (development only).
 */
export function wagAuthFromEnv(env: NodeJS.ProcessEnv): AuthProvider {
  const { PUBLIC_URL: publicUrl, WAG_ISSUERS: issuers } = env;
  if (!publicUrl || !issuers) throw new Error('wag needs PUBLIC_URL and WAG_ISSUERS (comma-separated issuer URLs).');
  const loopback = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/.test(publicUrl);
  if (!env.WAG_SIGNING_JWK && !loopback) {
    throw new Error('wag needs WAG_SIGNING_JWK (a private ES256 JWK) so every instance signs and verifies the same tokens.');
  }
  return wagAuth({
    publicUrl,
    issuers: issuers.split(',').filter(Boolean),
    scopes: (env.WAG_SCOPES ?? 'mcp').split(/[ ,]+/).filter(Boolean),
    signingKey: env.WAG_SIGNING_JWK ? (JSON.parse(env.WAG_SIGNING_JWK) as JWK) : undefined,
    tokenTtlSeconds: env.WAG_TOKEN_TTL ? Number(env.WAG_TOKEN_TTL) : undefined,
    allowLocalhostIssuer: env.WAG_ALLOW_LOCALHOST_ISSUER === '1',
  });
}
