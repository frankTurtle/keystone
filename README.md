# keystone

[![CI](https://github.com/frankTurtle/keystone/actions/workflows/ci.yml/badge.svg)](https://github.com/frankTurtle/keystone/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/create-keystone.svg)](https://www.npmjs.com/package/create-keystone)
[![license](https://img.shields.io/github/license/frankTurtle/keystone.svg)](LICENSE)
[![M8ven Verified](https://m8ven.ai/badge/mcp/frankturtle-keystone-stcw4a?variant=verified&v=18e1f179d15178a059d6a8e710e25318)](https://m8ven.ai/mcp/frankturtle-keystone-stcw4a?s=readme)

Make a working [MCP](https://modelcontextprotocol.io) server with one command.

## What's an MCP server?

AI apps like Claude can't see your data or call your code on their own. An MCP server is a small program that gives them tools to do it: look something up, call an API, run a task. Keystone writes that program for you, so you start with something that already works instead of a blank folder.

## Quick start

You need [Node.js](https://nodejs.org) 20 or newer.

**1. Create your server**

```bash
npm create keystone@latest my-server
```

**2. Build it**

```bash
cd my-server
npm run build
```

Dependencies are installed for you. `npm test` runs the included tests if you want to check it.

**3. Connect it to Claude Code**

```bash
claude mcp add my-server -- node "$(pwd)/dist/index.js"
```

Using Claude Desktop instead? The new project's README has the config to paste.

That's it. Your server has a few example tools you can edit in `src/server.ts`.

## Pick a template

Add `--template <name>` to the create command.

| Template          | Use it when                                                                                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `basic` (default) | You want to run it on your own machine with Claude Desktop or Claude Code.                                                            |
| `http`            | You want to host it as a web service. Supports no auth, an API key, or any OIDC/JWT login (Cognito, Auth0, Okta, Entra), or your own. |
| `lambda`          | You want it on AWS Lambda. Includes Terraform.                                                                                        |
| `agent`           | You want agents to talk to each other over MCP. A hosted server that also acts as an MCP client and hands work to other MCP servers.  |

```bash
npm create keystone@latest my-server -- --template http
```

To script a project end to end, add `-y` and choose the auth with `--auth` (`none`, `api-key`, `oidc` or `wag` for http; `oidc` or `api-key` for lambda; `none`, `api-key`, `oidc` or `wag` for agent): `npm create keystone@latest my-server -- -y --template http --auth api-key`. It sets the provider in `.env.example` (or the Terraform vars example for lambda); the server's built-in defaults are unchanged.

For agents that authenticate with workload identity instead of a user login (for example Claude Managed Agents), add `--wag`. The server then accepts [Workload Authorization Grants](https://github.com/frankTurtle/tailwag) from issuers you trust: `npm create keystone@latest my-server -- --template http --wag` (also works with `--template agent`). It depends on the `tailwag` package (beta). The agent template can also use WAG on the way out, to authenticate to its peers without a shared key.

## Already have an API?

Inside an `http`, `lambda` or `agent` project, point Keystone at your API's spec and it suggests which endpoints to turn into tools. It works with REST (OpenAPI/Swagger) and GraphQL.

```bash
npx create-keystone init --from https://api.example.com/openapi.json
```

`--from` takes a URL or a local file. Only read-only endpoints are suggested unless you add `--include-writes`. Set `API_BASE_URL` and `API_TOKEN` when you run the server.

## Extras

- **Guardrails:** add `--guardrails --owner <github-login>` to set up [Rollcage](https://github.com/frankTurtle/rollcage) (PR risk checks, secrets guard, and rules for AI coding agents).
- **Audit log with session IDs:** every tool call is logged with a session ID, the caller, their scopes and the tool's tags. Tag tools `sensitive-read` or `egress`, and a policy flags (or, with `AUDIT_POLICY=deny`, blocks) an egress call that follows a sensitive read in the same session.
- **Long-running tools:** the `basic` and `http` templates include `long_job`, which runs as an [MCP task](https://modelcontextprotocol.io/specification/2025-11-25/basic/utilities/tasks) on clients that support tasks and as a normal call everywhere else.
- **What you get:** TypeScript, ESLint, Prettier, and tests that call your server through a real MCP client.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Also: [Code of Conduct](CODE_OF_CONDUCT.md), [Security](SECURITY.md), [Changelog](CHANGELOG.md).

MIT licensed.
