import { createServer as createNodeServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { authInfoFor, sessionIdFor } from './audit.js';
import { AuthError, type AuthProvider } from './auth/index.js';
import { handlePublicRoute } from './routes.js';
import { createServer } from './server.js';

const LOOPBACK_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}

export interface HttpOptions {
  auth: AuthProvider;
  /** Public base URL, used in OAuth discovery metadata. Without it, only loopback Hosts are served. */
  publicUrl?: string;
  /** Browser origins allowed to call the server. Requests with any other Origin get 403. */
  allowedOrigins?: string[];
}

/**
 * Stateless streamable HTTP: every POST /mcp gets a fresh server + transport, so it scales
 * horizontally and runs the same on a VM, a container or AWS Lambda.
 */
export function createHttpServer({ auth, publicUrl, allowedOrigins = [] }: HttpOptions) {
  const baseUrl = (req: IncomingMessage) => publicUrl ?? `http://${req.headers.host}`;

  return createNodeServer((req, res) => {
    void handle(req, res).catch(() => {
      if (!res.headersSent) send(res, 500, { error: 'Internal error.' });
    });
  });

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://localhost');

    if (url.pathname === '/healthz') return send(res, 200, { ok: true });

    if (url.pathname === '/.well-known/oauth-protected-resource' && auth.issuer) {
      return send(res, 200, {
        resource: `${baseUrl(req)}/mcp`,
        authorization_servers: [auth.issuer],
        bearer_methods_supported: ['header'],
      });
    }

    // Provider routes (for example an OAuth token endpoint), then public routes (src/routes.ts), run
    // before the /mcp Origin and Host checks below.
    if (await auth.handleRequest?.(req, res, url)) return;
    if (await handlePublicRoute(req, res, url)) return;

    if (url.pathname !== '/mcp') return send(res, 404, { error: 'Not found.' });

    // DNS-rebinding protection (MCP spec): validate Origin, and Host when serving on loopback.
    const { origin, host } = req.headers;
    if (origin && !allowedOrigins.includes(origin)) return send(res, 403, { error: 'Origin not allowed.' });
    if (!publicUrl && !LOOPBACK_HOST.test(host ?? '')) return send(res, 403, { error: 'Host not allowed.' });

    if (req.method !== 'POST') {
      return send(res, 405, { error: 'Use POST (stateless server).' }, { allow: 'POST' });
    }

    const token = /^Bearer (.+)$/i.exec(req.headers.authorization ?? '')?.[1];
    let identity;
    try {
      identity = await auth.verify(token);
    } catch (err) {
      if (!(err instanceof AuthError)) throw err;
      const challenge = auth.issuer
        ? `Bearer resource_metadata="${baseUrl(req)}/.well-known/oauth-protected-resource"`
        : 'Bearer';
      return send(res, 401, { error: err.message }, { 'www-authenticate': challenge });
    }

    const sessionId = sessionIdFor(req.headers['mcp-session-id'] as string | undefined);
    if (!sessionId) return send(res, 400, { error: 'Invalid Mcp-Session-Id.' });
    res.setHeader('mcp-session-id', sessionId);

    // The SDK exposes `req.auth` to tools as `extra.authInfo`; the audit layer reads the session from it.
    Object.assign(req, { auth: authInfoFor(token, identity, sessionId) });

    // A fresh server per request keeps requests isolated; tool registration is cheap.
    const server = createServer(identity.subject);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res);
  }
}
