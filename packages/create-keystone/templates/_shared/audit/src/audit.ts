import { randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { CreateTaskResult } from '@modelcontextprotocol/sdk/experimental/tasks/types.js';
import type { CreateTaskRequestHandlerExtra } from '@modelcontextprotocol/sdk/experimental/tasks/interfaces.js';

/**
 * Per-call audit: every tool call is stamped with a session ID, the caller's identity and scopes,
 * and the tool's tags, then passed through a policy that can allow, flag or deny it.
 *
 * Tag a tool through its `_meta`, so clients can see the tags too:
 *
 *   server.registerTool('query_table', { description, inputSchema, _meta: tags('sensitive-read') }, handler);
 *   server.registerTool('post_webhook', { description, inputSchema, _meta: tags('egress') }, handler);
 *
 * With the default policy, an `egress` call that follows a `sensitive-read` call in the same
 * session is flagged (AUDIT_POLICY=flag) or refused (AUDIT_POLICY=deny).
 */

/** Built-in tags. Use any other string for your own policies. */
export type ToolTag = 'sensitive-read' | 'egress' | (string & {});

/** Where tool tags live in a tool's `_meta`. */
export const TAGS_META_KEY = 'keystone/tags';

/** `_meta` for a tool with these tags. */
export function tags(...list: ToolTag[]): Record<string, unknown> {
  return { [TAGS_META_KEY]: list };
}

/** Where the HTTP transports put the session ID in `authInfo.extra`. */
export const SESSION_ID_KEY = 'sessionId';

/** Session IDs must be visible ASCII (MCP spec); the length cap is ours. */
const VALID_SESSION_ID = /^[\x21-\x7E]{1,128}$/;

/**
 * The session a stateless HTTP request belongs to. The servers are stateless, so they issue their
 * own ID in the `Mcp-Session-Id` response header and clients send it back on later requests.
 * Returns the client's ID, a new one when it sent none, or undefined when it is malformed.
 */
export function sessionIdFor(header: string | null | undefined): string | undefined {
  if (header == null) return randomUUID();
  return VALID_SESSION_ID.test(header) ? header : undefined;
}

/** What the HTTP layers hand the SDK as `extra.authInfo`: the verified caller plus the session. */
export function authInfoFor(
  token: string | undefined,
  identity: { subject: string; scopes: string[] },
  sessionId: string,
): AuthInfo {
  return {
    token: token ?? '',
    clientId: identity.subject,
    scopes: identity.scopes,
    extra: { [SESSION_ID_KEY]: sessionId },
  };
}

export interface ToolCall {
  sessionId: string;
  tool: string;
  tags: string[];
  subject: string;
  scopes: string[];
  /** Tags of the calls this session has already been allowed to make, oldest first, deduplicated. */
  history: string[];
}

export type Decision = { action: 'allow' } | { action: 'flag' | 'deny'; reason: string };

/** Decide what happens to a call. Runs before the tool handler. */
export type Policy = (call: ToolCall) => Decision | Promise<Decision>;

export type AuditRecord = Omit<ToolCall, 'history'> & {
  type: 'audit';
  time: string;
  decision: Decision['action'];
  reason?: string;
  outcome: 'ok' | 'error' | 'denied';
  durationMs: number;
};

/**
 * Remembers which tags each session has used. The in-memory default works for stdio and for one
 * HTTP process; with several instances (or Lambda) back it with a shared store such as Redis.
 */
export interface SessionStore {
  history(key: string): string[] | Promise<string[]>;
  record(key: string, tags: string[]): void | Promise<void>;
}

/** Sessions idle longer than `ttlMs` are forgotten; at most `max` sessions are kept. */
export function memoryStore({ ttlMs = 60 * 60_000, max = 10_000 } = {}): SessionStore {
  const sessions = new Map<string, { tags: Set<string>; seen: number }>();
  const live = (key: string) => {
    const s = sessions.get(key);
    if (s && Date.now() - s.seen > ttlMs) sessions.delete(key);
    return sessions.get(key);
  };
  return {
    history: (key) => [...(live(key)?.tags ?? [])],
    record(key, list) {
      const s = live(key) ?? { tags: new Set<string>(), seen: 0 };
      list.forEach((t) => s.tags.add(t));
      s.seen = Date.now();
      sessions.delete(key); // re-insert so Map order is least recently used first
      sessions.set(key, s);
      if (sessions.size > max) sessions.delete(sessions.keys().next().value!);
    },
  };
}

/** Flag or deny an `egress` call made after a `sensitive-read` call in the same session. */
export function egressAfterSensitiveRead(action: 'flag' | 'deny' = 'flag'): Policy {
  return ({ tags, history }) =>
    tags.includes('egress') && history.includes('sensitive-read')
      ? { action, reason: 'egress after a sensitive read in this session' }
      : { action: 'allow' };
}

export const allowAll: Policy = () => ({ action: 'allow' });

/** One JSON line per call on stderr (stdout is the protocol channel in stdio mode). Never logs arguments. */
export const stderrSink = (record: AuditRecord) => console.error(JSON.stringify(record));

export interface AuditOptions {
  policy?: Policy;
  store?: SessionStore;
  sink?: (record: AuditRecord) => void;
}

/**
 * Read audit settings from the environment:
 *   AUDIT_POLICY=flag | deny | off   (default flag: log egress after a sensitive read, don't block)
 *   AUDIT_LOG=off                    (stop writing audit records to stderr)
 */
export function auditFromEnv(env: NodeJS.ProcessEnv = process.env): AuditOptions {
  const mode = env.AUDIT_POLICY ?? 'flag';
  if (mode !== 'flag' && mode !== 'deny' && mode !== 'off') {
    throw new Error(`AUDIT_POLICY must be flag, deny or off (got "${mode}").`);
  }
  return {
    policy: mode === 'off' ? allowAll : egressAfterSensitiveRead(mode),
    store: memoryStore(),
    sink: env.AUDIT_LOG === 'off' ? () => {} : stderrSink,
  };
}

type Extra = { authInfo?: AuthInfo; sessionId?: string };
type Handler<R> = (...args: unknown[]) => R | Promise<R>;
type Register<H> = (
  name: string,
  config: { _meta?: Record<string, unknown> },
  handler: H,
) => unknown;
type TaskHandler = { createTask: Handler<CreateTaskResult> };

const denied = (reason: string): CallToolResult => ({
  isError: true,
  content: [{ type: 'text', text: `Denied: ${reason}.` }],
});

const tagsOf = (config: { _meta?: Record<string, unknown> }) => {
  const raw = config._meta?.[TAGS_META_KEY];
  return Array.isArray(raw) ? raw.map(String) : [];
};

/** How long a denied task call's failed task stays readable, unless the client asked otherwise. */
const DENIED_TASK_TTL_MS = 10 * 60_000;

let envDefaults: AuditOptions | undefined;

/**
 * Audit every tool registered on `server` from now on, with `registerTool` or (for MCP tasks)
 * `experimental.tasks.registerToolTask`. The deprecated `server.tool()` is not covered.
 * Call it before registering tools.
 *
 * Without `opts`, settings come from the environment, read once per process so the session store
 * outlives the per-request servers of the HTTP templates.
 *
 * The session ID is the transport's, else the one the HTTP layer put in `authInfo.extra`, else one
 * generated for this server instance (a stdio process is one session).
 */
export function withAudit(
  server: McpServer,
  opts: AuditOptions = (envDefaults ??= auditFromEnv()),
): McpServer {
  const { policy = allowAll, store = memoryStore(), sink = stderrSink } = opts;
  let fallbackSessionId: string | undefined;

  /** Run one call through the policy and the log. `deny` builds the refusal in the handler's shape. */
  const audited =
    <R>(
      tool: string,
      toolTags: string[],
      handler: Handler<R>,
      deny: (reason: string, extra: unknown) => R | Promise<R>,
    ): Handler<R> =>
    async (...args) => {
      const start = Date.now();
      const extra = (args[args.length - 1] ?? {}) as Extra;
      const info = extra.authInfo;
      const sessionId =
        extra.sessionId ??
        (info?.extra?.[SESSION_ID_KEY] as string | undefined) ??
        (fallbackSessionId ??= randomUUID());
      // Same caller defaults as identityOf in auth/scopes.ts (not imported: basic has no auth layer).
      const call = {
        sessionId,
        tool,
        tags: toolTags,
        subject: info?.clientId ?? 'anonymous',
        scopes: info?.scopes ?? [],
      };
      // Keyed by caller too, so one principal can never read or taint another's session.
      const key = `${call.subject}\n${sessionId}`;
      const decision = await policy({ ...call, history: await store.history(key) });
      const log = (outcome: AuditRecord['outcome']) =>
        sink({
          type: 'audit',
          time: new Date(start).toISOString(),
          ...call,
          decision: decision.action,
          ...(decision.action === 'allow' ? {} : { reason: decision.reason }),
          outcome,
          durationMs: Date.now() - start,
        });

      if (decision.action === 'deny') {
        log('denied');
        return deny(decision.reason, extra);
      }
      // Record before running: a read that fails halfway may still have exposed data.
      if (toolTags.length > 0) await store.record(key, toolTags);
      try {
        const result = await handler(...args);
        log((result as { isError?: boolean }).isError ? 'error' : 'ok');
        return result;
      } catch (err) {
        log('error');
        throw err;
      }
    };

  const registerTool = server.registerTool.bind(server) as Register<Handler<CallToolResult>>;
  const patchedTool: Register<Handler<CallToolResult>> = (name, config, handler) =>
    registerTool(name, config, audited(name, tagsOf(config), handler, denied));
  server.registerTool = patchedTool as typeof server.registerTool;

  // A task tool is audited when the task is created (the tools/call); polls are not tool calls.
  // The log's duration is the time to start the task, and a denied call becomes a failed task.
  // `?.` keeps test doubles that only implement registerTool working.
  const tasks = server.experimental?.tasks;
  if (tasks) {
    const registerTask = tasks.registerToolTask.bind(tasks) as Register<TaskHandler>;
    const patchedTask: Register<TaskHandler> = (name, config, handler) =>
      registerTask(name, config, {
        ...handler,
        createTask: audited(name, tagsOf(config), handler.createTask, async (reason, extra) => {
          const { taskStore, taskRequestedTtl } = extra as CreateTaskRequestHandlerExtra;
          const task = await taskStore.createTask({
            ttl: taskRequestedTtl ?? DENIED_TASK_TTL_MS,
          });
          await taskStore.storeTaskResult(task.taskId, 'failed', denied(reason));
          return { task };
        }),
      });
    tasks.registerToolTask = patchedTask as typeof tasks.registerToolTask;
  }
  return server;
}
