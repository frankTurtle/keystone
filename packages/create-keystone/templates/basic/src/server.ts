import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { withAudit } from './audit.js';
import { ownedTaskStore, registerTaskTools, taskOptions } from './tasks.js';

/**
 * Build the server. Transport-agnostic: index.ts attaches stdio,
 * and tests attach an in-memory transport. `owner` scopes MCP tasks to one caller.
 */
export function createServer(owner = 'local'): McpServer {
  const tasks = ownedTaskStore(owner);
  // Every tool registered below is audited: session ID, caller, scopes, tags, policy decision.
  // Tag your own tools with `_meta: tags('sensitive-read')` or `_meta: tags('egress')` (see audit.ts).
  const server = withAudit(
    new McpServer({ name: '{{name}}', version: '0.1.0' }, taskOptions(tasks)),
  );

  server.registerTool(
    'echo',
    {
      title: 'Echo',
      description: 'Return the provided text unchanged. Replace this with your own tool.',
      inputSchema: { text: z.string().describe('Text to echo back') },
    },
    async ({ text }) => ({ content: [{ type: 'text', text }] }),
  );

  server.registerTool(
    'add',
    {
      title: 'Add',
      description: 'Add two numbers.',
      inputSchema: { a: z.number(), b: z.number() },
    },
    async ({ a, b }) => ({ content: [{ type: 'text', text: String(a + b) }] }),
  );

  server.registerResource(
    'greeting',
    new ResourceTemplate('greeting://{name}', { list: undefined }),
    { title: 'Greeting', description: 'A personalized greeting.' },
    async (uri, { name }) => ({
      contents: [{ uri: uri.href, text: `Hello, ${String(name)}!` }],
    }),
  );

  server.registerPrompt(
    'summarize',
    {
      title: 'Summarize',
      description: 'Ask the model to summarize some text.',
      argsSchema: { text: z.string() },
    },
    ({ text }) => ({
      messages: [{ role: 'user', content: { type: 'text', text: `Summarize this:\n\n${text}` } }],
    }),
  );

  registerTaskTools(server, tasks);

  return server;
}
