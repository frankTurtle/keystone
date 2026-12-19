import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { auditFromEnv, withAudit, type AuditOptions } from './audit.js';
import { registerApiTools } from './api-tools.js';
import { identityOf } from './auth/index.js';

/** Read once per process, so the session store outlives each per-request server. */
const defaultAudit = auditFromEnv();

/**
 * Build the server. Transport-agnostic: http.ts attaches streamable HTTP.
 */
export function createServer(audit: AuditOptions = defaultAudit): McpServer {
  // Every tool registered below is audited: session ID, caller, scopes, tags, policy decision.
  // Tag your own tools with `_meta: tags('sensitive-read')` or `_meta: tags('egress')` (see audit.ts).
  const server = withAudit(new McpServer({ name: '{{name}}', version: '0.1.0' }), audit);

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

  server.registerTool(
    'whoami',
    { title: 'Who am I', description: 'Return the authenticated identity of the caller.' },
    async (extra) => ({
      content: [
        {
          type: 'text',
          text: JSON.stringify(identityOf(extra)),
        },
      ],
    }),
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

  registerApiTools(server);

  return server;
}
