# keystone

[![CI](https://github.com/frankTurtle/keystone/actions/workflows/ci.yml/badge.svg)](https://github.com/frankTurtle/keystone/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/create-keystone.svg)](https://www.npmjs.com/package/create-keystone)
[![npm downloads](https://img.shields.io/npm/dm/create-keystone.svg)](https://www.npmjs.com/package/create-keystone)
[![GitHub release](https://img.shields.io/github/v/release/frankTurtle/keystone)](https://github.com/frankTurtle/keystone/releases)
[![node](https://img.shields.io/node/v/create-keystone.svg)](https://www.npmjs.com/package/create-keystone)
[![license](https://img.shields.io/github/license/frankTurtle/keystone.svg)](LICENSE)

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

## What you get

A server with example tools, a resource and a prompt, tests that talk to it through a real MCP client, ESLint + Prettier + strict TypeScript, and README snippets for Claude Code and Claude Desktop.

## Releasing

Push a `vX.Y.Z` tag from `main`. The release workflow runs the checks, publishes `create-keystone` to npm with provenance (needs an `NPM_TOKEN` repo secret) and creates the GitHub release.

## Workflow

Gitflow: `main` holds releases, `develop` is integration, work happens on `feature/*` branches merged with `--no-ff`. Commits follow [Conventional Commits](https://www.conventionalcommits.org).

MIT licensed.
