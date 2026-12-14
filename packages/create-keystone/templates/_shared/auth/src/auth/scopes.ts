import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { ANY_SCOPE, type Identity } from './types.js';

/** The caller of a tool, from its `extra` argument. */
export function identityOf(extra: { authInfo?: AuthInfo }): Identity {
  const info = extra.authInfo;
  return info
    ? { subject: info.clientId, scopes: info.scopes }
    : { subject: 'anonymous', scopes: [] };
}

export function hasScopes(identity: Identity, required: string[]): boolean {
  return identity.scopes.includes(ANY_SCOPE) || required.every((s) => identity.scopes.includes(s));
}

/**
 * Guard a tool handler: callers missing any of `required` get an error result and the handler
 * does not run. Works for handlers with or without an input schema (`extra` is the last argument).
 *
 *   server.registerTool('delete_note', { inputSchema }, requireScopes(['notes:write'], async (args) => ...));
 */
export function requireScopes<A extends [...unknown[], { authInfo?: AuthInfo }]>(
  required: string[],
  handler: (...args: A) => CallToolResult | Promise<CallToolResult>,
): (...args: A) => CallToolResult | Promise<CallToolResult> {
  return (...args) => {
    const identity = identityOf(args[args.length - 1] as { authInfo?: AuthInfo });
    const missing = required.filter((s) => !hasScopes(identity, [s]));
    if (missing.length > 0) {
      return {
        isError: true,
        content: [{ type: 'text', text: `Missing scope: ${missing.join(', ')}` }],
      };
    }
    return handler(...args);
  };
}
