import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { toArrayAsync } from '@modelcontextprotocol/sdk/shared/responseMessage.js';
import { createServer } from '../src/server.js';

async function connect(owner = 'alice') {
  const server = createServer(owner);
  const client = new Client({ name: 'test', version: '0.0.0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

/** Call long_job as a task; yields taskCreated, taskStatus... and then result or error. */
const streamJob = (client: Client, steps: number, stepMs: number) =>
  client.experimental.tasks.callToolStream(
    { name: 'long_job', arguments: { steps, stepMs } },
    undefined,
    { task: { ttl: 60_000 } },
  );

/** Start long_job as a task and return its id. */
async function startTask(client: Client, steps: number, stepMs: number) {
  for await (const message of streamJob(client, steps, stepMs)) {
    if (message.type === 'taskCreated') return message.task.taskId;
  }
  throw new Error('no task created');
}

describe('MCP tasks', () => {
  it('advertises long_job as optionally task-based', async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools.find((t) => t.name === 'long_job')?.execution).toEqual({
      taskSupport: 'optional',
    });
    expect(client.getServerCapabilities()?.tasks?.requests?.tools?.call).toBeDefined();
  });

  it('blocks until done for clients that do not use tasks', async () => {
    const client = await connect();
    const res = await client.callTool({ name: 'long_job', arguments: { steps: 2, stepMs: 10 } });
    expect(res.content).toEqual([{ type: 'text', text: 'Finished 2 steps.' }]);
  });

  it('runs as a task for clients that do', async () => {
    const messages = await toArrayAsync(streamJob(await connect(), 2, 10));
    expect(messages[0].type).toBe('taskCreated');
    expect(messages.at(-1)).toMatchObject({
      type: 'result',
      result: { content: [{ type: 'text', text: 'Finished 2 steps.' }] },
    });
  });

  it('cancels a running task', async () => {
    const client = await connect();
    const taskId = await startTask(client, 20, 50);
    await client.experimental.tasks.cancelTask(taskId);
    expect((await client.experimental.tasks.getTask(taskId)).status).toBe('cancelled');
  });

  it('hides tasks from other callers', async () => {
    const taskId = await startTask(await connect('alice'), 20, 50);
    const bob = await connect('bob');
    await expect(bob.experimental.tasks.getTask(taskId)).rejects.toThrow();
    expect((await bob.experimental.tasks.listTasks()).tasks.map((t) => t.taskId)).not.toContain(
      taskId,
    );
  });
});
