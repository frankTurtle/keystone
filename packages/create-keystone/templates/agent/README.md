# {{name}}

{{description}}

Generated with [create-keystone](https://www.npmjs.com/package/create-keystone) (agent template).

An MCP server that is also an MCP client. Callers connect to it like any MCP server, and it hands
work to other MCP servers (other agents) on their behalf. Agent-to-agent over plain MCP: no extra
protocol, and every hop keeps its own auth.

```
caller ──MCP──▶ {{name}} ──MCP──▶ notes server
                     └────MCP──▶ search agent
```

## Run

```bash
npm install
npm run build && npm test
export PEERS_JSON='[{"name":"notes","url":"http://127.0.0.1:4000/mcp","scopes":[]}]'
AUTH_PROVIDER=none npm run dev   # http://127.0.0.1:3000/mcp
npm run inspect                  # MCP Inspector: connect to the URL above
```

## Tools

- `list_peers`: the peers this caller may use, and the tools each one offers (with input schemas)
- `delegate`: run `tool` on `peer` with `arguments` and return the peer's result as-is
- `whoami`: the authenticated caller

A model calls `list_peers` once, then `delegate` as needed. To give it a narrower surface, write
your own tool in `src/server.ts` that calls `callPeerTool` (from `src/peers.ts`) with fixed
arguments, and drop `delegate`.

## Peers

Peers are set by whoever deploys the agent, in `PEERS_JSON` (see `.env.example`). Callers can only
pick a peer by name, so they cannot point the agent at an arbitrary URL.

| Field    | Meaning                                                                       |
| -------- | ----------------------------------------------------------------------------- |
| `name`   | What callers pass as `peer`                                                   |
| `url`    | The peer's streamable HTTP endpoint                                           |
| `token`  | This agent's bearer token for the peer (optional)                             |
| `wag`    | `{}` or `{"scope":"..."}`: get a token with a WAG instead of `token`          |
| `tools`  | Peer tools callers may run. Omitted: all of them                              |
| `scopes` | Scopes a caller needs to use this peer. Default `delegate:<name>`; `[]` = any |

**Credentials do not pass through.** The agent authenticates to each peer with its own `token`,
never the caller's, as the MCP spec requires. A peer sees the agent as its caller, so grant the
agent's key only what its callers should be able to reach.

Each call opens a fresh client and closes it afterwards, so the agent stays stateless like the
server around it. The price is an MCP handshake per call (two extra round trips to the peer); if
that matters, cache one connected `Client` per peer in `withPeer`. `PEER_TIMEOUT_MS` (default 30 s) bounds each peer call. Peers that need stdio
can use the SDK's `StdioClientTransport` in `withPeer`.

## Workload Authorization Grants (WAG) to peers

Instead of a static `token`, give a peer `"wag": {}`. The agent then gets a grant that names it
(from your workload identity provider), trades it at the peer's token endpoint for a short-lived
token limited to that peer's MCP URL, and reuses that token until shortly before it expires. No
shared secret per peer. Peers scaffolded with `--wag` (http or agent templates) accept these.

Where the grant comes from depends on your platform. `WAG_GRANT_COMMAND` runs a command that prints
one; for anything else, pass your own `GrantSource` (see `src/peer-wag.ts`) as `grants` to `createServer` in `src/server.ts`. The
grant's audience is the issuer the peer advertises, which must be on the peer's own origin.

Try it on one machine with [tailwag](https://github.com/frankTurtle/tailwag)'s test issuer:

```bash
npx tailwag issuer                       # terminal 1: a local workload identity provider
# terminal 2: a peer that trusts it (scaffolded with --wag)
AUTH_PROVIDER=wag PUBLIC_URL=http://127.0.0.1:4000 WAG_ISSUERS=http://localhost:4455 \
  WAG_ALLOW_LOCALHOST_ISSUER=1 PORT=4000 npm start
# terminal 3: this agent, delegating to it with WAG
WAG_GRANT_COMMAND='npx tailwag mint --aud {aud}' \
  PEERS_JSON='[{"name":"helper","url":"http://127.0.0.1:4000/mcp","wag":{},"scopes":[]}]' npm start
```

## Authentication (bring your own)

Callers authenticate to the agent exactly as in the http template: pick `AUTH_PROVIDER`
(`none`, `api-key` or `oidc`, or `wag` when scaffolded with `--wag`) and see `.env.example`. `none` is for local development only and
grants every scope. API keys from `API_KEYS_JSON` and OIDC tokens carry their own scopes, which
decide which peers a caller can see and use.

**Your own provider:** implement `AuthProvider` (`src/auth/types.ts`) and return it from
`authFromEnv` in `src/auth/index.ts`.

## Layout

- `src/server.ts`: the agent's tools (`list_peers`, `delegate`); reads `PEERS_JSON` at startup
- `src/peers.ts`: peer config, the MCP client, and `callPeerTool`
- `src/peer-wag.ts`: outbound WAG: grant source, token exchange and token cache
- `src/http.ts`: streamable HTTP handler with auth and discovery metadata
- `src/auth/`: provider interface and built-in providers
- `test/`: tests with a real peer over HTTP
