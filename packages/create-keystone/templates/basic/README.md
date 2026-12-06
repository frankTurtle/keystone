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

## Layout

- `src/server.ts`: tools, resources and prompts (transport-agnostic)
- `src/index.ts`: stdio entry point (never write to stdout; use stderr for logs)
- `test/`: tests that talk to the server through a real MCP client
