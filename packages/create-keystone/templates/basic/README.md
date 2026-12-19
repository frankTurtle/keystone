# {{name}}

{{description}}

Generated with [create-keystone](https://www.npmjs.com/package/create-keystone).

## Develop

```bash
npm install
npm run build
npm test
npm run inspect   # opens MCP Inspector against the built server
```

## Use it from an MCP client

Claude Code:

```bash
claude mcp add {{name}} -- node /absolute/path/to/{{name}}/dist/index.js
```

Claude Desktop (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "{{name}}": { "command": "node", "args": ["/absolute/path/to/{{name}}/dist/index.js"] }
  }
}
```

## Audit: a session ID on every tool call

Every tool call writes one JSON line to stderr with a session ID (one per process, since a stdio
server serves one client), the tool's tags and the policy decision. Arguments are never logged.
Tag tools that read sensitive data or send data out (`src/audit.ts`):

```ts
server.registerTool('query_table', { inputSchema, _meta: tags('sensitive-read') }, handler);
server.registerTool('post_webhook', { inputSchema, _meta: tags('egress') }, handler);
```

An `egress` call after a `sensitive-read` call in the same session is flagged by default
(`AUDIT_POLICY=flag`), refused with `AUDIT_POLICY=deny`, or ignored with `off`. `AUDIT_LOG=off`
stops the log lines. Write your own `Policy` in `src/audit.ts` for other rules.

## Layout

- `src/audit.ts`: per-call audit log, tool tags and policy
- `src/server.ts`: tools, resources and prompts (transport-agnostic)
- `src/index.ts`: stdio entry point (never write to stdout; use stderr for logs)
- `test/`: tests that talk to the server through a real MCP client
