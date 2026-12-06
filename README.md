# keystone

[![CI](https://github.com/frankTurtle/keystone/actions/workflows/ci.yml/badge.svg)](https://github.com/frankTurtle/keystone/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/create-keystone.svg)](https://www.npmjs.com/package/create-keystone)
[![GitHub release](https://img.shields.io/github/v/release/frankTurtle/keystone)](https://github.com/frankTurtle/keystone/releases)
[![license](https://img.shields.io/github/license/frankTurtle/keystone.svg)](LICENSE)

Scaffold a production-minded [MCP](https://modelcontextprotocol.io) server in one command.

```bash
npm create keystone@latest my-mcp-server
```

Generated servers include example tools, a resource and a prompt, tests that talk to them through a real MCP client, ESLint + Prettier + strict TypeScript, and connect snippets for Claude Code and Claude Desktop.

Templates: `basic` (stdio, for local clients like Claude Desktop and Claude Code), `lambda` (the same server on AWS Lambda behind a Function URL, with Terraform and an optional Cognito test pool) and `http` (stateless streamable HTTP with bring-your-own-auth: none, API key, or any OIDC/JWT issuer such as Cognito, Auth0, Okta or Entra, plus a one-method interface for your own).

```bash
npm create keystone@latest my-server -- --template http
```

Status: early development (`create-keystone` v0.1, unreleased). Planned: API-aware setup that analyzes an OpenAPI/GraphQL API and suggests which endpoints to expose as tools.

## Guardrails (Rollcage)

Keystone integrates [Rollcage](https://github.com/frankTurtle/rollcage), the AI DevSecOps guardrails library: a PR risk gate, enforced rules for AI coding agents, a secrets guard, DORA metrics and SBOM/CVE triage. This repo uses it, and new projects can opt in:

```bash
npm create keystone@latest my-server -- --guardrails --owner <github-login>
```

This runs `npx rollcage-init` in the new project (new files only, pinned to a commit SHA). Review the output and open a pull request as the Rollcage setup guide describes.

## Develop

See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, checks and the end-to-end test.

## Releases

To release, push a `vX.Y.Z` tag on `main` (see `.github/workflows/release.yml`; publishes through npm trusted publishing: after the workflow stages the version, approve it on npmjs.com; the trusted publisher must be set up for this repo and `release.yml` in the package's npm settings).

## Contributing

Gitflow and Conventional Commits; see [CONTRIBUTING.md](CONTRIBUTING.md), the [Code of Conduct](CODE_OF_CONDUCT.md) and [SECURITY.md](SECURITY.md). Release notes live in [CHANGELOG.md](CHANGELOG.md).

MIT licensed.
