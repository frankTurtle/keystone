# {{name}}

{{description}}

Generated with [create-keystone](https://www.npmjs.com/package/create-keystone) (AWS Lambda template).

## What you get

A stateless streamable-HTTP MCP server on **AWS Lambda behind a Function URL**, deployed with
Terraform. No API Gateway, VPC, NAT or load balancer, so an idle server costs about nothing and a
low-traffic one stays inside the free tier (check current AWS pricing; this is an estimate, not a
promise). A 7-day log group and an optional budget alarm are included.

## Deploy

```bash
npm install
npm run typecheck && npm test
cp infra/terraform.tfvars.example infra/terraform.tfvars   # set auth, profile and region
npm run deploy      # bundle + terraform init + terraform apply (shows the plan, asks to confirm)
```

Terraform prints `mcp_url`. Add it to Claude Code with
`claude mcp add --transport http {{name}} <mcp_url> --header "Authorization: Bearer <key>"`.
Remove everything with `terraform -chdir=infra destroy`.

## Testing with Cognito

Set `create_cognito = true` in `terraform.tfvars` to create a user pool, app client and domain wired
in as the issuer. Get a token with the `cognito_*` outputs:

```bash
curl -s -u "$CLIENT_ID:$CLIENT_SECRET" -d "grant_type=client_credentials&scope=$SCOPE" "$TOKEN_URL"
```

Cognito bills for the app client and tokens while it exists: destroy it when you are done.

## Authentication

A public URL must be authenticated, so Terraform only accepts `api-key` or `oidc`, and the function
refuses to start with `AUTH_PROVIDER=none`. `oidc` works with any issuer that signs JWT access
tokens (Cognito, Auth0, Okta, Entra, Keycloak, Clerk) and publishes
`/.well-known/oauth-protected-resource`. Bring your own provider by implementing `AuthProvider`
(`src/auth/types.ts`) and returning it from `authFromEnv`. Browser `Origin` headers are rejected
unless listed in `allowed_origins`.

## Limits worth knowing

- Stateless JSON-response mode only: no SSE streaming or server-initiated messages.
- No MCP tasks: Lambda freezes between invocations and each one may land on a different instance,
  so long-running work needs a durable `TaskStore` (for example DynamoDB). The `basic` and `http`
  templates include a `long_job` task example.
- The Function URL is public. Auth runs inside the function, so unauthenticated traffic still costs
  invocations: set `reserved_concurrent_executions` on the function if your account limits allow,
  and use the budget alarm (`budget_email`).
- API keys and the Cognito client secret end up in Terraform state and the function environment.
  Use an encrypted remote backend for anything beyond testing, and never commit state.

## Audit: a session ID on every tool call

Every tool call writes one JSON line to CloudWatch Logs with the session ID, the caller's subject and scopes,
the tool's tags and the policy decision. Arguments are never logged. The server is stateless, so it
issues its own session ID in the `Mcp-Session-Id` response header and MCP clients send it back on
later requests; a malformed one gets 400.

Tag tools that read sensitive data or send data out (`src/audit.ts`):

```ts
server.registerTool('query_table', { inputSchema, _meta: tags('sensitive-read') }, handler);
server.registerTool('post_webhook', { inputSchema, _meta: tags('egress') }, handler);
```

An `egress` call after a `sensitive-read` call in the same session is flagged by default
(`audit_policy = "flag"` in Terraform), refused with `"deny"`, or ignored with `"off"`. Write your own
`Policy` for other rules, and pass a shared `SessionStore` (DynamoDB, Redis): the default store
lives in one warm Lambda instance's memory, so concurrent instances don't share history. A client that drops its session ID starts a
new session, so treat `flag` and `deny` as guardrails against a confused agent, not a hostile one.

## Layout

- `src/audit.ts`: per-call audit log, tool tags and policy
- `src/server.ts`: tools, resources and prompts
- `src/app.ts`: web-standard `Request` to `Response` handler (auth, discovery, MCP)
- `src/lambda.ts`: Function URL adapter
- `src/config.ts`: typed settings, validated at cold start
- `infra/`: Terraform (function, URL, role, logs, budget)
- `test/`: tests over the handler, including a mock OIDC issuer
