import { authFromEnv } from './auth/index.js';
import { isLoopback, loadConfig } from './config.js';
import { createHttpServer } from './http.js';

const auth = authFromEnv();
const { port, host, publicUrl, allowedOrigins, allowInsecureNone } = loadConfig();

// Fail closed: never serve unauthenticated tools to the network, or OAuth metadata from a spoofable Host.
if (auth.name === 'none' && !isLoopback(host) && !allowInsecureNone) {
  throw new Error('AUTH_PROVIDER=none is only allowed on loopback. Configure auth or set ALLOW_INSECURE_NONE=1.');
}
if (auth.issuer && !publicUrl) throw new Error('PUBLIC_URL is required with oidc auth.');

createHttpServer({ auth, publicUrl, allowedOrigins }).listen(port, host, () => {
  console.log(`{{name}} listening on http://${host}:${port}/mcp (auth: ${auth.name})`);
});
