import { createHash, timingSafeEqual } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { ANY_SCOPE, AuthError, type AuthProvider } from './types.js';

/** No authentication. Local development only. */
export function noAuth(): AuthProvider {
  return { name: 'none', verify: async () => ({ subject: 'anonymous', scopes: [ANY_SCOPE] }) };
}

export interface ApiKeyEntry {
  key: string;
  /** Who this key belongs to, reported to tools as the caller. Default `api-key`. */
  subject?: string;
  /** Scopes this key grants. Default: all (`*`), which suits a plain admin key. */
  scopes?: string[];
}

/** Static API keys sent as `Authorization: Bearer <key>`. Plain strings are full-access keys. */
export function apiKeyAuth(keys: Array<string | ApiKeyEntry>): AuthProvider {
  if (keys.length === 0) throw new Error('apiKeyAuth needs at least one key.');
  // Compare fixed-length digests so key length never leaks and no key short-circuits.
  const digest = (s: string) => createHash('sha256').update(s).digest();
  const entries = keys.map((k) => (typeof k === 'string' ? { key: k } : k));
  const wanted = entries.map((e) => digest(e.key));
  return {
    name: 'api-key',
    verify: async (token) => {
      const got = digest(token ?? '');
      const ok = wanted.map((w) => timingSafeEqual(w, got));
      const match = token ? entries[ok.indexOf(true)] : undefined;
      if (!match) throw new AuthError('Invalid API key.');
      return { subject: match.subject ?? 'api-key', scopes: match.scopes ?? [ANY_SCOPE] };
    },
  };
}

/**
 * Read keys from `API_KEYS` (comma-separated, full access) and `API_KEYS_JSON`
 * (`[{"key":"...","subject":"alice","scopes":["notes:read"]}]`, one identity per key).
 */
export function apiKeysFromEnv(env: NodeJS.ProcessEnv): Array<string | ApiKeyEntry> {
  const keys: Array<string | ApiKeyEntry> = (env.API_KEYS ?? '').split(',').filter(Boolean);
  if (!env.API_KEYS_JSON) return keys;
  let parsed: unknown;
  try {
    parsed = JSON.parse(env.API_KEYS_JSON);
  } catch {
    throw new Error('API_KEYS_JSON must be valid JSON.');
  }
  const shape = 'API_KEYS_JSON must be an array of {key, subject?, scopes?}.';
  if (!Array.isArray(parsed)) throw new Error(shape);
  for (const e of parsed as Array<Record<string, unknown>>) {
    const scopesOk =
      e?.scopes === undefined ||
      (Array.isArray(e.scopes) && e.scopes.every((x) => typeof x === 'string'));
    if (
      typeof e?.key !== 'string' ||
      !e.key ||
      !scopesOk ||
      !['string', 'undefined'].includes(typeof e.subject)
    ) {
      throw new Error(shape);
    }
    keys.push({
      key: e.key,
      subject: e.subject as string | undefined,
      scopes: e.scopes as string[] | undefined,
    });
  }
  return keys;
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
