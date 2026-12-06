# keystone

Scaffold a production-minded [MCP](https://modelcontextprotocol.io) server in one command.

```bash
npm create keystone@latest my-mcp-server
```

Status: early development (`create-keystone` v0.1, stdio template). Planned: streamable HTTP template with bring-your-own-auth (OIDC/JWT, introspection, API key), an AWS Lambda + Terraform deploy add-on, and API-aware setup that analyzes an OpenAPI/GraphQL API and suggests which endpoints to expose as tools.

## Develop

```bash
pnpm install
pnpm lint && pnpm typecheck && pnpm build && pnpm test
KEYSTONE_E2E=1 pnpm test   # also scaffolds, installs, builds and tests a generated project
```

## Workflow

Gitflow: `main` holds releases, `develop` is integration, work happens on `feature/*` branches merged with `--no-ff`. Commits follow [Conventional Commits](https://www.conventionalcommits.org).

MIT licensed.
