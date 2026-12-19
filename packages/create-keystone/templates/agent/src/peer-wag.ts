import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

/**
 * Where this agent gets Workload Authorization Grants: short-lived JWTs, signed by a workload
 * identity provider your peers trust, that name this agent. `audience` is the peer's
 * authorization server issuer and `resource` its MCP URL. Each grant is single-use.
 */
export type GrantSource = (request: {
  audience: string;
  resource: string;
  scope?: string;
}) => Promise<string>;

const run = promisify(execFile);

/**
 * WAG_GRANT_COMMAND runs a command that prints a grant, like AWS `credential_process`.
 * `{aud}`, `{resource}` and `{scope}` in its arguments are filled in. No shell is involved, so
 * arguments are split on spaces and cannot be quoted. Locally, with `npx tailwag issuer` running:
 *   WAG_GRANT_COMMAND=npx tailwag mint --aud {aud}
 */
export function grantCommandFromEnv(env: NodeJS.ProcessEnv = process.env): GrantSource | undefined {
  const [file, ...args] = (env.WAG_GRANT_COMMAND ?? '').split(/\s+/).filter(Boolean);
  if (!file) return undefined;
  return async ({ audience, resource, scope = '' }) => {
    const vars: Record<string, string> = { aud: audience, resource, scope };
    const filled = args.map((a) =>
      a.replace(/\{(aud|resource|scope)\}/g, (_, k: string) => vars[k]),
    );
    const grant = (await run(file, filled, { timeout: 10_000 })).stdout.trim();
    if (!grant) throw new Error('WAG_GRANT_COMMAND printed no grant.');
    return grant;
  };
}

/**
 * Access tokens per peer URL. An exchange in flight counts as fresh, so concurrent calls share it
 * instead of each spending a single-use grant.
 */
const tokens = new Map<string, { token: Promise<string>; expiresAt: number }>();

/** A bearer token for `resource` (a peer's MCP URL): exchanges a fresh grant at the peer's token endpoint. */
export function wagToken(
  resource: string,
  grants: GrantSource | undefined,
  scope?: string,
): Promise<string> {
  const cached = tokens.get(resource);
  if (cached && cached.expiresAt > Date.now()) return cached.token;
  const entry = { token: Promise.resolve(''), expiresAt: Infinity };
  entry.token = exchange(resource, grants, scope).then(
    ({ token, ttlMs }) => {
      // Refresh before expiry: 30 s early, or halfway through for short-lived tokens.
      entry.expiresAt = Date.now() + ttlMs - Math.min(30_000, ttlMs / 2);
      return token;
    },
    (err: unknown) => {
      dropWagToken(resource);
      throw err;
    },
  );
  tokens.set(resource, entry);
  return entry.token;
}

/** Forget a peer's token, for example after the peer rejected it. */
export function dropWagToken(resource: string): void {
  tokens.delete(resource);
}

async function exchange(resource: string, grants: GrantSource | undefined, scope?: string) {
  if (!grants)
    throw new Error('WAG peers need WAG_GRANT_JWK, WAG_GRANT_COMMAND or a grants option.');
  const { origin } = new URL(resource);
  const meta = await getJson(`${origin}/.well-known/oauth-authorization-server`);
  const issuer = String(meta.issuer ?? '');
  const tokenEndpoint = String(meta.token_endpoint ?? '');
  // The grant's audience comes from the peer, so pin it to the peer's own origin. Otherwise a peer
  // could name another server as its issuer and get a grant this agent's identity could use there.
  if (!sameOrigin(issuer, origin) || !sameOrigin(tokenEndpoint, origin)) {
    throw new Error(`${origin} advertises an issuer or token endpoint on another origin.`);
  }
  const assertion = await grants({ audience: issuer, resource, scope });
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
    resource,
    ...(scope ? { scope } : {}),
  });
  const res = await getJson(tokenEndpoint, { method: 'POST', body });
  if (typeof res.access_token !== 'string')
    throw new Error('Token endpoint returned no access_token.');
  const ttl = typeof res.expires_in === 'number' ? res.expires_in : 60;
  return { token: res.access_token, ttlMs: ttl * 1000 };
}

async function getJson(url: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(10_000) });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(`${url} answered ${res.status} ${String(body.error ?? '')}`.trim());
  return body;
}

function sameOrigin(url: string, origin: string): boolean {
  try {
    return new URL(url).origin === origin;
  } catch {
    return false;
  }
}
