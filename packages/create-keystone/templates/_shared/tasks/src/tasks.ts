import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ServerOptions } from '@modelcontextprotocol/sdk/server/index.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import {
  isTerminal,
  type TaskStore,
} from '@modelcontextprotocol/sdk/experimental/tasks/interfaces.js';
import { InMemoryTaskStore } from '@modelcontextprotocol/sdk/experimental/tasks/stores/in-memory.js';
import { z } from 'zod';

/**
 * MCP tasks (experimental in the 2025-11-25 spec). Tasks outlive the request that started them,
 * so one store serves the whole process. Use a shared TaskStore to run more than one instance.
 */
const store = new InMemoryTaskStore();

const DEFAULT_TTL_MS = 10 * 60_000;
const MAX_TTL_MS = 60 * 60_000;

/**
 * The shared store as one caller sees it: only their own tasks. The owner stands in for the
 * session ID, which stdio and stateless HTTP don't have.
 */
export function ownedTaskStore(owner: string): TaskStore {
  return {
    createTask: (params, requestId, request) => store.createTask(params, requestId, request, owner),
    getTask: (taskId) => store.getTask(taskId, owner),
    storeTaskResult: (taskId, status, result) =>
      store.storeTaskResult(taskId, status, result, owner),
    getTaskResult: (taskId) => store.getTaskResult(taskId, owner),
    updateTaskStatus: (taskId, status, message) =>
      store.updateTaskStatus(taskId, status, message, owner),
    listTasks: (cursor) => store.listTasks(cursor, owner),
  };
}

/** Server options that turn on tasks (get, result, list, cancel) for tools/call. */
export function taskOptions(tasks: TaskStore): ServerOptions {
  return {
    capabilities: { tasks: { list: {}, cancel: {}, requests: { tools: { call: {} } } } },
    taskStore: tasks,
  };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Example long-running tool. With taskSupport 'optional', task-aware clients get a task handle
 * and poll; other clients just call it and the SDK waits for the task to finish.
 * Replace the loop body with real work (a report, an export, a batch job).
 */
export function registerTaskTools(server: McpServer, tasks: TaskStore): void {
  server.experimental.tasks.registerToolTask(
    'long_job',
    {
      title: 'Long job',
      description:
        'Run a slow job in steps. Runs as a task when the client supports MCP tasks, otherwise blocks until done.',
      inputSchema: {
        steps: z.number().int().min(1).max(20).default(5).describe('How many steps to run'),
        stepMs: z
          .number()
          .int()
          .min(0)
          .max(10_000)
          .default(1_000)
          .describe('Milliseconds per step'),
      },
      execution: { taskSupport: 'optional' },
    },
    {
      async createTask({ steps, stepMs }, { taskStore, taskRequestedTtl }) {
        const task = await taskStore.createTask({
          ttl: Math.min(taskRequestedTtl ?? DEFAULT_TTL_MS, MAX_TTL_MS),
          pollInterval: Math.max(stepMs, 100),
        });
        void run(task.taskId, steps, stepMs);
        return { task };
      },
      getTask: (_args, { taskId, taskStore }) => taskStore.getTask(taskId),
      getTaskResult: async (_args, { taskId, taskStore }) =>
        (await taskStore.getTaskResult(taskId)) as CallToolResult,
    },
  );

  // The work writes to `tasks`, not the request-scoped store from createTask: over stateless
  // HTTP that request (and its transport) is gone by the time the work finishes.
  async function run(taskId: string, steps: number, stepMs: number) {
    try {
      for (let step = 1; step <= steps; step++) {
        await sleep(stepMs);
        const task = await tasks.getTask(taskId);
        if (!task || isTerminal(task.status)) return; // cancelled or expired
        if (step < steps) await tasks.updateTaskStatus(taskId, 'working', `step ${step}/${steps}`);
      }
      await tasks.storeTaskResult(taskId, 'completed', {
        content: [{ type: 'text', text: `Finished ${steps} steps.` }],
      });
    } catch (err) {
      // The task may have been cancelled or expired in the meantime; only report live failures.
      await tasks
        .storeTaskResult(taskId, 'failed', {
          content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
          isError: true,
        })
        .catch(() => undefined);
    }
  }
}
