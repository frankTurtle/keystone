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

## Audit: a session ID on every tool call

Every tool call writes one JSON line to stderr with the session ID, the caller's subject and scopes,
the tool's tags and the policy decision. Arguments are never logged. The server is stateless, so it
issues its own session ID in the `Mcp-Session-Id` response header and MCP clients send it back on
later requests; a malformed one gets 400.

Tag tools that read sensitive data or send data out (`src/audit.ts`):

```ts
server.registerTool('query_table', { inputSchema, _meta: tags('sensitive-read') }, handler);
server.registerTool('post_webhook', { inputSchema, _meta: tags('egress') }, handler);
```

An `egress` call after a `sensitive-read` call in the same session is flagged by default
(`AUDIT_POLICY=flag`), refused with `AUDIT_POLICY=deny`, or ignored with `off`. Write your own
`Policy` for other rules, and pass a shared `SessionStore` (Redis, DynamoDB) when you run more
than one instance: the default store is in memory. A client that drops its session ID starts a
new session, so treat `flag` and `deny` as guardrails against a confused agent, not a hostile one.

## Long-running tools (MCP tasks)

`long_job` in `src/tasks.ts` runs as an
[MCP task](https://modelcontextprotocol.io/specification/2025-11-25/basic/utilities/tasks) on clients
that support tasks (they poll and can cancel) and as a normal blocking call everywhere else, so you
write the tool once. It goes through the audit like any other tool, when the task is created
(a denied call becomes a failed task). Tasks are experimental in the spec and SDK.

Callers only see their own tasks, told apart by identity subject: give each entry in `API_KEYS_JSON`
its own `subject`. Tasks are kept in memory, so run one instance or swap in a shared `TaskStore`.

## Layout

- `src/audit.ts`: per-call audit log, tool tags and policy
- `src/server.ts`: tools, resources and prompts (transport-agnostic)
- `src/tasks.ts`: the long-running `long_job` example (MCP tasks with a blocking fallback)
- `src/http.ts`: streamable HTTP handler with auth and discovery metadata
- `src/auth/`: provider interface and built-in providers
- `src/config.ts`: typed server settings, validated at startup
- `test/`: tests over real HTTP, including a mock OIDC issuer
