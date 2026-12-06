import { authFromEnv } from './auth/index.js';
import { createHttpServer } from './http.js';

const auth = authFromEnv();
const port = Number(process.env.PORT ?? 3000);
// Bind to loopback unless you opt in: AUTH_PROVIDER=none must never face the network.
const host = process.env.HOST ?? '127.0.0.1';

const publicUrl = process.env.PUBLIC_URL;
const loopback = host === '127.0.0.1' || host === 'localhost' || host === '::1';

// Fail closed: never serve unauthenticated tools to the network, or OAuth metadata from a spoofable Host.
if (auth.name === 'none' && !loopback && process.env.ALLOW_INSECURE_NONE !== '1') {
  throw new Error('AUTH_PROVIDER=none is only allowed on loopback. Configure auth or set ALLOW_INSECURE_NONE=1.');
}
if (auth.issuer && !publicUrl) throw new Error('PUBLIC_URL is required with oidc auth.');

const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? '').split(',').filter(Boolean);

createHttpServer({ auth, publicUrl, allowedOrigins }).listen(port, host, () => {
  console.log(`{{name}} listening on http://${host}:${port}/mcp (auth: ${auth.name})`);
});
