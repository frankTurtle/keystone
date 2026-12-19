import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTaskStore } from '@modelcontextprotocol/sdk/experimental/tasks/stores/in-memory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import {
  auditFromEnv,
  egressAfterSensitiveRead,
  memoryStore,
  sessionIdFor,
  tags,
  withAudit,
  type AuditOptions,
  type AuditRecord,
} from '../src/audit.js';

const ok = async (): Promise<CallToolResult> => ({ content: [{ type: 'text', text: 'ok' }] });

/** A real server with one sensitive-read tool, one egress tool and one untagged tool. */
function build(opts: AuditOptions) {
  const server = withAudit(new McpServer({ name: 't', version: '0.0.0' }), opts);
  server.registerTool('read_table', { _meta: tags('sensitive-read') }, ok);
  server.registerTool('send_out', { _meta: tags('egress') }, ok);
  server.registerTool('plain', {}, ok);
  return server;
}

async function connect(server: McpServer) {
  const client = new Client({ name: 'test', version: '0.0.0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

/** Call a tool the way the SDK does, with a chosen caller and session in `extra`. */
function caller(opts: AuditOptions) {
  const handlers: Record<string, (extra: object) => Promise<CallToolResult>> = {};
  const fake = {
    registerTool: (
      name: string,
      _config: unknown,
      h: (extra: object) => Promise<CallToolResult>,
    ) => {
      handlers[name] = h;
    },
  } as unknown as McpServer;
  withAudit(fake, opts);
  fake.registerTool('read_table', { _meta: tags('sensitive-read') }, ok);
  fake.registerTool('send_out', { _meta: tags('egress') }, ok);
  return (tool: string, subject: string, sessionId: string) =>
    handlers[tool]({
      authInfo: { token: '', clientId: subject, scopes: ['notes:read'], extra: { sessionId } },
    });
}

describe('withAudit', () => {
  it('stamps every call with session, caller, scopes, tags and decision', async () => {
    const records: AuditRecord[] = [];
    const client = await connect(build({ sink: (r) => records.push(r) }));
    await client.callTool({ name: 'plain', arguments: {} });
    await client.callTool({ name: 'read_table', arguments: {} });
    expect(records).toHaveLength(2);
    expect(records[1]).toMatchObject({
      type: 'audit',
      tool: 'read_table',
      tags: ['sensitive-read'],
      subject: 'anonymous',
      scopes: [],
      decision: 'allow',
      outcome: 'ok',
    });
    // One stdio connection is one session.
    expect(records[0].sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(records[1].sessionId).toBe(records[0].sessionId);
  });

  it('publishes tags in the tool list', async () => {
    const client = await connect(build({ sink: () => {} }));
    const { tools } = await client.listTools();
    expect(tools.find((t) => t.name === 'send_out')?._meta).toEqual({
      'keystone/tags': ['egress'],
    });
  });

  it('flags egress after a sensitive read, without blocking it', async () => {
    const records: AuditRecord[] = [];
    const client = await connect(
      build({ policy: egressAfterSensitiveRead('flag'), sink: (r) => records.push(r) }),
    );
    await client.callTool({ name: 'send_out', arguments: {} });
    await client.callTool({ name: 'read_table', arguments: {} });
    const res = await client.callTool({ name: 'send_out', arguments: {} });
    expect(res.isError).toBeFalsy();
    expect(records.map((r) => r.decision)).toEqual(['allow', 'allow', 'flag']);
    expect(records[2].reason).toMatch(/sensitive read/);
  });

  it('denies egress after a sensitive read when asked to', async () => {
    const records: AuditRecord[] = [];
    const client = await connect(
      build({ policy: egressAfterSensitiveRead('deny'), sink: (r) => records.push(r) }),
    );
    await client.callTool({ name: 'read_table', arguments: {} });
    const res = await client.callTool({ name: 'send_out', arguments: {} });
    expect(res.isError).toBe(true);
    expect(res.content).toEqual([
      { type: 'text', text: 'Denied: egress after a sensitive read in this session.' },
    ]);
    expect(records[1]).toMatchObject({ decision: 'deny', outcome: 'denied' });
  });

  it('audits task tools when the task is created, and fails denied ones', async () => {
    const records: AuditRecord[] = [];
    const server = withAudit(
      new McpServer(
        { name: 't', version: '0.0.0' },
        {
          capabilities: { tasks: { requests: { tools: { call: {} } } } },
          taskStore: new InMemoryTaskStore(),
        },
      ),
      { policy: egressAfterSensitiveRead('deny'), sink: (r) => records.push(r) },
    );
    server.registerTool('read_table', { _meta: tags('sensitive-read') }, ok);
    server.experimental.tasks.registerToolTask(
      'export',
      { _meta: tags('egress'), execution: { taskSupport: 'optional' } },
      {
        async createTask({ taskStore }) {
          const task = await taskStore.createTask({ ttl: 60_000, pollInterval: 10 });
          await taskStore.storeTaskResult(task.taskId, 'completed', await ok());
          return { task };
        },
        getTask: ({ taskId, taskStore }) => taskStore.getTask(taskId),
        getTaskResult: async ({ taskId, taskStore }) =>
          (await taskStore.getTaskResult(taskId)) as CallToolResult,
      },
    );
    const client = await connect(server);
    expect((await client.callTool({ name: 'export', arguments: {} })).isError).toBeFalsy();
    await client.callTool({ name: 'read_table', arguments: {} });
    const res = await client.callTool({ name: 'export', arguments: {} });
    expect(res.isError).toBe(true);
    expect(res.content).toEqual([
      { type: 'text', text: 'Denied: egress after a sensitive read in this session.' },
    ]);
    expect(records.map((r) => [r.tool, r.outcome])).toEqual([
      ['export', 'ok'],
      ['read_table', 'ok'],
      ['export', 'denied'],
    ]);
  });

  it('keeps sessions and callers apart', async () => {
    const call = caller({
      policy: egressAfterSensitiveRead('deny'),
      store: memoryStore(),
      sink: () => {},
    });
    await call('read_table', 'alice', 's1');
    expect((await call('send_out', 'alice', 's2')).isError).toBeFalsy();
    // Same session ID from another caller is a different session.
    expect((await call('send_out', 'bob', 's1')).isError).toBeFalsy();
    expect((await call('send_out', 'alice', 's1')).isError).toBe(true);
  });

  it('logs a tool that throws as an error', async () => {
    const records: AuditRecord[] = [];
    const server = withAudit(new McpServer({ name: 't', version: '0.0.0' }), {
      sink: (r) => records.push(r),
    });
    server.registerTool('boom', {}, async () => {
      throw new Error('nope');
    });
    const res = await (await connect(server)).callTool({ name: 'boom', arguments: {} });
    expect(res.isError).toBe(true);
    expect(records[0].outcome).toBe('error');
  });
});

describe('memoryStore', () => {
  it('forgets idle sessions and keeps at most max', async () => {
    const store = memoryStore({ ttlMs: -1 });
    store.record('a', ['egress']);
    expect(store.history('a')).toEqual([]);
    const small = memoryStore({ max: 1 });
    small.record('a', ['x']);
    small.record('b', ['y']);
    expect(small.history('a')).toEqual([]);
    expect(small.history('b')).toEqual(['y']);
  });
});

describe('sessionIdFor', () => {
  it('issues an ID, keeps a valid one and rejects a malformed one', () => {
    expect(sessionIdFor(undefined)).toMatch(/^[0-9a-f-]{36}$/);
    expect(sessionIdFor('abc-123')).toBe('abc-123');
    expect(sessionIdFor('has space')).toBeUndefined();
    expect(sessionIdFor('x'.repeat(129))).toBeUndefined();
  });
});

describe('auditFromEnv', () => {
  it('rejects unknown policies', () => {
    expect(() => auditFromEnv({ AUDIT_POLICY: 'block' })).toThrow(/flag, deny or off/);
    expect(auditFromEnv({}).policy).toBeTypeOf('function');
  });
});
