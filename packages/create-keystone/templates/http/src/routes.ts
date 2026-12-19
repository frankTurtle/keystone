import type { AuthProvider } from './auth/index.js';

/** Serves one request if it is one of yours: return true when handled. */
export type PublicRoutes = NonNullable<AuthProvider['handleRequest']>;

/**
 * Public routes that need no auth, such as discovery documents. They run after the auth provider's
 * own routes and before the /mcp checks.
 */
export const handlePublicRoute: PublicRoutes = async () => false;
