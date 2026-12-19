import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { SESSION_ID_KEY, sessionIdFor } from './audit.js';
import { AuthError, type AuthProvider } from './auth/index.js';
import { createServer } from './server.js';

export interface AppOptions {
  auth: AuthProvider;
  /** Browser origins allowed to call the server. Requests with any other Origin get 403. */
  allowedOrigins?: string[];
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

/**
 * Web-standard request handler (Request in, Response out), so it is trivial to test and to host
 * anywhere: Lambda today, Workers or Bun tomorrow. `publicUrl` is the externally visible base URL.
 * Stateless: every POST /mcp gets a fresh server and transport.
 */
export function createApp({ auth, allowedOrigins = [] }: AppOptions) {
  return async function handle(req: Request, publicUrl: string): Promise<Response> {
    const url = new URL(req.url);

    if (url.pathname === '/healthz') return json(200, { ok: true });

    if (url.pathname === '/.well-known/oauth-protected-resource' && auth.issuer) {
      return json(200, {
        resource: `${publicUrl}/mcp`,
        authorization_servers: [auth.issuer],
        bearer_methods_supported: ['header'],
      });
    }

    if (url.pathname !== '/mcp') return json(404, { error: 'Not found.' });
    if (req.method !== 'POST') return json(405, { error: 'Use POST (stateless server).' }, { allow: 'POST' });

    const origin = req.headers.get('origin');
    if (origin && !allowedOrigins.includes(origin)) return json(403, { error: 'Origin not allowed.' });

    const token = /^Bearer (.+)$/i.exec(req.headers.get('authorization') ?? '')?.[1];
    let identity;
    try {
      identity = await auth.verify(token);
    } catch (err) {
      if (!(err instanceof AuthError)) throw err;
      const challenge = auth.issuer
        ? `Bearer resource_metadata="${publicUrl}/.well-known/oauth-protected-resource"`
        : 'Bearer';
      return json(401, { error: err.message }, { 'www-authenticate': challenge });
    }

    const sessionId = sessionIdFor(req.headers.get('mcp-session-id'));
    if (!sessionId) return json(400, { error: 'Invalid Mcp-Session-Id.' });

    // A fresh server per request keeps requests isolated; tool registration is cheap.
    const server = createServer();
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await server.connect(transport);
    const res = await transport.handleRequest(req, {
      authInfo: {
        token: token ?? '',
        clientId: identity.subject,
        scopes: identity.scopes,
        extra: { [SESSION_ID_KEY]: sessionId },
      },
    });
    // Stateless transport issues no session ID, so hand out ours; clients send it back.
    res.headers.set('mcp-session-id', sessionId);
    return res;
  };
}
