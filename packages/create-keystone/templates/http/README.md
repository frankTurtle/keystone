# {{name}}

{{description}}

Generated with [create-keystone](https://www.npmjs.com/package/create-keystone) (streamable HTTP template).

## Run

```bash
npm install
npm run build && npm test
cp .env.example .env   # then export the variables, or set them inline
AUTH_PROVIDER=none npm run dev   # http://127.0.0.1:3000/mcp
npm run inspect                  # MCP Inspector: connect to the URL above
```

The server is **stateless**: each `POST /mcp` gets its own server and transport, so it scales
horizontally and runs the same on a VM, a container or AWS Lambda. `GET /healthz` is a liveness check. Requests with an unexpected `Origin` (or a non-loopback `Host` when `PUBLIC_URL` is unset) are rejected to prevent DNS-rebinding attacks.

## Authentication (bring your own)

Pick a provider with `AUTH_PROVIDER` (see `.env.example`):

See `.env.example` for each provider's settings. `none` is for local development only: the server refuses to start with it on a non-loopback `HOST`.

- `none`: no authentication
- `api-key`: static keys from `API_KEYS`
- `oidc`: Cognito, Auth0, Okta, Entra, Keycloak, Clerk, Google (JWT access tokens)

With `oidc` the server validates JWT access tokens and publishes
`/.well-known/oauth-protected-resource`, so MCP clients can discover your issuer. It does not run
a login flow: your identity provider does. Some clients need a pre-registered client id because
not every provider supports dynamic client registration.

**Your own provider:** implement `AuthProvider` (`src/auth/types.ts`, one `verify(token)` method) and
return it from `authFromEnv` in `src/auth/index.ts`. Tools can read the caller as `extra.authInfo`
(see the `whoami` tool).

## Layout

- `src/server.ts`: tools, resources and prompts (transport-agnostic)
- `src/http.ts`: streamable HTTP handler with auth and discovery metadata
- `src/auth/`: provider interface and built-in providers
- `test/`: tests over real HTTP, including a mock OIDC issuer
