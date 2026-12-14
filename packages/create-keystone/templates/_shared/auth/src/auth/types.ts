import type { IncomingMessage, ServerResponse } from 'node:http';

/** What a verified request looks like to your tools (available as `extra.authInfo`). */
export interface Identity {
  subject: string;
  scopes: string[];
}

/** A scope that satisfies every scope check. Granted by `none` and by plain API keys. */
export const ANY_SCOPE = '*';

export class AuthError extends Error {}

/**
 * Bring your own auth: implement this one method. Throw AuthError to reject the request.
 * `token` is the bearer token, or undefined when the request had none.
 */
export interface AuthProvider {
  name: string;
  verify(token: string | undefined): Promise<Identity>;
  /** Set for OAuth providers: the issuer clients should use (published as protected-resource metadata). */
  issuer?: string;
  /**
   * Optional: serve extra routes (for example an OAuth token endpoint and its metadata).
   * Return true if the request was handled.
   */
  handleRequest?(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean>;
}
