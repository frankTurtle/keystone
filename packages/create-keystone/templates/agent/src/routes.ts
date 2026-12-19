import type { AuthProvider } from './auth/index.js';
import { envIssuer } from './wag-issuer.js';

/** Serves one request if it is one of yours: return true when handled. */
export type PublicRoutes = NonNullable<AuthProvider['handleRequest']>;

/** Public routes that need no auth. With WAG_GRANT_JWK set, peers fetch this agent's key here. */
export const handlePublicRoute: PublicRoutes = envIssuer?.routes ?? (async () => false);
