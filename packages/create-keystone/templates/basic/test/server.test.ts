import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../src/server.js';

async function connect() {
  const server = createServer();
  const client = new Client({ name: 'test', version: '0.0.0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

describe('server', () => {
  it('lists tools', async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['add', 'echo', 'long_job']);
  });

  it('calls add', async () => {
    const client = await connect();
    const res = await client.callTool({ name: 'add', arguments: { a: 2, b: 3 } });
    expect(res.content).toEqual([{ type: 'text', text: '5' }]);
  });

  it('reads the greeting resource', async () => {
    const client = await connect();
    const res = await client.readResource({ uri: 'greeting://Ada' });
    expect(res.contents[0]).toMatchObject({ text: 'Hello, Ada!' });
  });

  it('gets the prompt', async () => {
    const client = await connect();
    const res = await client.getPrompt({ name: 'summarize', arguments: { text: 'hi' } });
    expect(res.messages).toHaveLength(1);
  });
});
