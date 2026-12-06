import { createHash, timingSafeEqual } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { AuthError, type AuthProvider } from './types.js';

/** No authentication. Local development only. */
export function noAuth(): AuthProvider {
  return { name: 'none', verify: async () => ({ subject: 'anonymous', scopes: [] }) };
}

/** Static API keys sent as `Authorization: Bearer <key>`. */
export function apiKeyAuth(keys: string[]): AuthProvider {
  if (keys.length === 0) throw new Error('apiKeyAuth needs at least one key.');
  // Compare fixed-length digests so key length never leaks and no key short-circuits.
  const digest = (s: string) => createHash('sha256').update(s).digest();
  const wanted = keys.map(digest);
  return {
    name: 'api-key',
    verify: async (token) => {
      const got = digest(token ?? '');
      const ok = wanted.map((w) => timingSafeEqual(w, got));
      if (!token || !ok.includes(true)) throw new AuthError('Invalid API key.');
      return { subject: 'api-key', scopes: [] };
    },
  };
}

export interface OidcOptions {
  /** Issuer URL, e.g. https://dev-123.us.auth0.com/ or a Cognito user pool URL. */
  issuer: string;
  /** Expected audience: your API identifier, or the app client id when audienceClaim is `client_id`. */
  audience: string;
  /** Which claim carries the audience. Use `client_id` for Cognito access tokens. Default `aud`. */
  audienceClaim?: 'aud' | 'client_id';
  /** Where the signing keys live. Defaults to `<issuer>/.well-known/jwks.json`. */
  jwksUri?: string;
  /** Override key lookup (used by tests). */
  keys?: JWTVerifyGetKey;
}

/** Any OIDC / OAuth 2 issuer that signs JWT access tokens (Cognito, Auth0, Okta, Entra, Keycloak, ...). */
export function oidcAuth(opts: OidcOptions): AuthProvider {
  const keys =
    opts.keys ??
    createRemoteJWKSet(
      new URL(opts.jwksUri ?? `${opts.issuer.replace(/\/$/, '')}/.well-known/jwks.json`),
    );
  return {
    name: 'oidc-jwt',
    issuer: opts.issuer,
    verify: async (token) => {
      if (!token) throw new AuthError('Missing bearer token.');
      try {
        const cognito = opts.audienceClaim === 'client_id';
        const { payload } = await jwtVerify(token, keys, {
          issuer: opts.issuer,
          audience: cognito ? undefined : opts.audience,
        });
        // Cognito access tokens have no `aud`: the app client is in `client_id`.
        if (cognito && (payload.token_use !== 'access' || payload.client_id !== opts.audience)) {
          throw new AuthError('Wrong audience.');
        }
        const scope = payload.scope ?? payload.scp;
        const scopes = Array.isArray(scope) ? scope.map(String) : String(scope ?? '').split(' ');
        return { subject: payload.sub ?? 'unknown', scopes: scopes.filter(Boolean) };
      } catch (err) {
        if (err instanceof AuthError) throw err;
        throw new AuthError('Invalid or expired token.');
      }
    },
  };
}
