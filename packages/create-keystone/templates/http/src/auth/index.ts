import { apiKeyAuth, noAuth, oidcAuth } from './providers.js';
import type { AuthProvider } from './types.js';

export * from './types.js';
export * from './providers.js';

/**
 * Pick a provider from environment variables:
 *   AUTH_PROVIDER=none | api-key | oidc   (default: none)
 *   API_KEYS=key1,key2                    (api-key)
 *   OIDC_ISSUER, OIDC_AUDIENCE, OIDC_JWKS_URI (oidc; JWKS URI optional)
 *   OIDC_AUDIENCE_CLAIM=client_id         (Cognito access tokens; default aud)
 * To use your own provider, return it here instead.
 */
export function authFromEnv(env: NodeJS.ProcessEnv = process.env): AuthProvider {
  switch (env.AUTH_PROVIDER ?? 'none') {
    case 'none':
      return noAuth();
    case 'api-key':
      return apiKeyAuth((env.API_KEYS ?? '').split(',').filter(Boolean));
    case 'oidc': {
      const { OIDC_ISSUER: issuer, OIDC_AUDIENCE: audience } = env;
      if (!issuer || !audience) throw new Error('oidc needs OIDC_ISSUER and OIDC_AUDIENCE.');
      return oidcAuth({
        issuer,
        audience,
        jwksUri: env.OIDC_JWKS_URI,
        audienceClaim: env.OIDC_AUDIENCE_CLAIM === 'client_id' ? 'client_id' : 'aud',
      });
    }
    // keystone:extra-auth-providers
    default:
      throw new Error(`Unknown AUTH_PROVIDER "${env.AUTH_PROVIDER}".`);
  }
}
