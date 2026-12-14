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
- `api-key`: static keys. `API_KEYS` are full-access keys; `API_KEYS_JSON` gives each key its own subject and scopes
- `oidc`: Cognito, Auth0, Okta, Entra, Keycloak, Clerk, Google (JWT access tokens)

With `oidc` the server validates JWT access tokens and publishes
`/.well-known/oauth-protected-resource`, so MCP clients can discover your issuer. It does not run
a login flow: your identity provider does. Some clients need a pre-registered client id because
not every provider supports dynamic client registration.

**Your own provider:** implement `AuthProvider` (`src/auth/types.ts`, one `verify(token)` method) and
return it from `authFromEnv` in `src/auth/index.ts`. Tools can read the caller as `extra.authInfo`
(see the `whoami` tool).

**Scopes:** wrap a tool handler in `requireScopes` to refuse callers that lack a scope:

```ts
server.registerTool('delete_note', { inputSchema }, requireScopes(['notes:write'], async (args) => { /* ... */ }));
```

OIDC scopes come from the token's `scope`/`scp` claim. API keys get the scopes you list for them, or
all of them (`*`) when none are listed. `none` also grants `*`, so scoped tools work in local development.

## Layout

- `src/server.ts`: tools, resources and prompts (transport-agnostic)
- `src/http.ts`: streamable HTTP handler with auth and discovery metadata
- `src/auth/`: provider interface and built-in providers
- `src/config.ts`: typed server settings, validated at startup
- `test/`: tests over real HTTP, including a mock OIDC issuer
