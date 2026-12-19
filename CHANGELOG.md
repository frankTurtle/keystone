# Changelog

All notable changes are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.6.0] - 2026-12-19

Three MCP gaps closed: every tool call carries a session ID and is audited, long-running tools run as MCP tasks with a blocking fallback, and agents can call other agents over plain MCP with workload identity instead of shared keys.

### Added

- Per-call audit in every template (`src/audit.ts`): each tool call is logged as one JSON line with its session ID, caller subject, scopes, tool tags and policy decision (never its arguments). The stateless http and lambda servers issue their own `Mcp-Session-Id` and clients echo it back; stdio uses one ID per process.
- Tool tags via `_meta: tags('sensitive-read' | 'egress' | ...)`, visible to clients in `tools/list`.
- Policy hook with a built-in rule that flags (`AUDIT_POLICY=flag`, the default) or denies (`deny`) an egress call after a sensitive read in the same session. Pluggable `Policy` and `SessionStore`; the lambda template adds an `audit_policy` Terraform variable.
- `basic` and `http` templates: `long_job`, an example long-running tool that runs as an MCP task (2025-11-25 experimental tasks: `tasks/get`, `tasks/result`, `tasks/list`, `tasks/cancel`) on clients that support tasks, and blocks until done on clients that don't. Tasks are scoped to the caller's identity and kept in memory for at most an hour. Not in the `lambda` template, which would need a durable task store. Task tools registered with `registerToolTask` are audited too, when the task is created; a denied call becomes a failed task.
- `agent` template: an MCP server that is also an MCP client, for agent-to-agent setups over plain MCP. Built on the http template (same BYOA auth), it adds `list_peers` and `delegate` tools that call other MCP servers configured in `PEERS_JSON`. The agent authenticates to each peer with its own token (no token passthrough), callers need a per-peer `delegate:<name>` scope by default, and each peer can allow-list its tools.
- WAG in the agent template: `--wag` / `--auth wag` now works with `agent` (callers sign in with Workload Authorization Grants), and a peer configured with `"wag": {}` gets a short-lived, peer-restricted token from a grant instead of a static key. The agent can be its own grant issuer (`WAG_GRANT_JWK` + `PUBLIC_URL`: it signs grants and publishes its key at `/.well-known/openid-configuration` and `/jwks.json`, so peers just add its URL to `WAG_ISSUERS`), or take grants from your platform (`WAG_GRANT_COMMAND` or a `grants` function).
- http template: `src/routes.ts`, a place for public routes that need no auth (the agent uses it for its issuer documents).

### Fixed

- `--wag` projects now accept grants from Claude Managed Agents. Their `typ` header is `oauth-wag+jwt`, and tailwag's default only accepted `tailwag+jwt`, so real Anthropic grants were refused with `invalid_grant`. Both are accepted now; other JWTs are still refused.

## [0.5.3] - 2026-12-17

### Security

- All templates move to `zod@^4.6.6`, which fixes GHSA-mrhx-c7xc-m3w5 (memory exhaustion when validating oversized constrained collections; no zod 3.x release has the fix). The MCP SDK already accepts zod 4.

### Changed

- Template dev dependencies move to `vitest@^5.1.2` (fixes GHSA-82fw-gwwq-j7x9 and GHSA-qxg6-89mg-rqv8) and, in the lambda template, `esbuild@^0.28.2` (required by vitest 5's vite peer). A fresh scaffold of every template now passes `npm audit` with no findings.
- Dependabot now also watches the lambda template.
- README: M8ven verified badge (#46).

## [0.5.2] - 2026-12-14

### Changed

- Rollcage pins move from v0.9.1 to v0.10.0 (Azure DevOps templates, Bicep policy checks); `create-keystone --guardrails` now runs `rollcage-init@0.10.0`.
- `--wag` projects depend on `tailwag@^0.1.3` (0.1.2 and 0.1.3 changed docs and the GitHub Action description only).

## [0.5.1] - 2026-12-14

### Changed

- `--wag` with a different `--auth` value is now an error, and a `--wag` project's `.env.example` lists the WAG settings.

## [0.5.0] - 2026-12-14

### Added

- `--auth <provider>` picks the default auth provider (http: `none`, `api-key`, `oidc`, `wag`; lambda: `oidc`, `api-key`), so `-y` can script a whole project. Interactive runs now ask for the template and auth provider.
- http and lambda templates: a typed `config.ts` validates `PORT`, `HOST`, `PUBLIC_URL`, `ALLOWED_ORIGINS` and `ALLOW_INSECURE_NONE` once at startup and reports every problem at once.
- A tarball smoke test (`pnpm --filter create-keystone smoke`) packs the package, checks every template file is included, installs it and scaffolds each template with the installed bin. CI runs it on Node 22.

### Changed

- The `lambda` template is no longer experimental: deployed to AWS and verified over its public Function URL.
- The WAG scaffold tests now run in CI; they were nested inside the end-to-end block.

## [0.4.0] - 2026-12-14

### Added

- http and lambda templates: per-key API-key identities (`API_KEYS_JSON`, with `subject` and `scopes` per key) and a `requireScopes` helper that refuses tool calls from callers missing a scope. The `lambda` Terraform gains an `api_keys_json` variable.
- Auth unit tests ship in both templates.

### Changed

- Plain `API_KEYS` and `AUTH_PROVIDER=none` now grant the `*` scope, which satisfies every scope check (previously no scopes).
- Config files and auth providers shared by several templates now live once under `templates/_shared`.

## [0.3.0] - 2026-12-10

### Added

- `--wag` (http template): Workload Authorization Grant auth. The scaffolded server accepts WAGs from trusted issuers at `POST /token` and issues audience-restricted access tokens for `/mcp`, using [tailwag](https://github.com/frankTurtle/tailwag) (beta). Auth providers can now serve their own routes through an optional `handleRequest`.

### Changed

- LICENSE copyright holder is now Barret Nobel (was "keystone contributors").

## [0.2.1] - 2026-12-09

### Changed

- Rollcage guardrails move from v0.6.1 to v0.9.1: workflow pins, the agent-policy hook and Claude settings (`disableAllHooks: false`), job permissions for signed audit attestation, and the `rollcage-init` version `--guardrails` pins.

## [0.2.0] - 2026-12-06

### Added

- `create-keystone init --from <url|file>`: API-aware setup for OpenAPI/Swagger and GraphQL. It detects the API type, ranks operations (read-only first, writes opt-in with `--include-writes`) and generates `src/api-tools.ts` and `keystone.config.json`.
- `lambda` template (experimental): the MCP server on AWS Lambda behind a Function URL, with Terraform and an optional Cognito test pool. Applied and permission-checked on AWS, not yet verified end to end over HTTP.

### Changed

- Releases publish through npm trusted publishing with staged approval, no stored token.
- The npm package now ships its README, LICENSE and repository metadata.

## [0.1.0]

### Added

- `basic` template: stdio MCP server with example tools, a resource and a prompt, tested through a real MCP client.
- `http` template: stateless streamable HTTP server with bring-your-own-auth (none, API key, OIDC/JWT, custom provider) and origin/host checks.
- `--guardrails --owner <login>` flag to opt a new project into Rollcage.
