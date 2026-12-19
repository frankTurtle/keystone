
## Workload Authorization Grants (WAG)

This project was scaffolded with `--wag`. Instead of an external identity provider or shared secrets, an agent platform signs a
short-lived grant naming one agent, and the agent exchanges it at `POST /token` for an access token that unlocks `/mcp`
([tailwag](https://github.com/frankTurtle/tailwag), an implementation of an individual IETF draft, beta).

```bash
AUTH_PROVIDER=wag
PUBLIC_URL=https://mcp.example.com          # this server's public URL: the authorization server issuer
WAG_ISSUERS=https://identity.anthropic.com/issuers/iss_abc   # trusted issuers, comma separated
WAG_SCOPES=mcp                              # optional, default "mcp"
WAG_SIGNING_JWK='{"kty":"EC",...}'          # private ES256 JWK; required unless PUBLIC_URL is loopback
```

- Grants with the `oauth-wag+jwt` header (Claude Managed Agents) and `tailwag+jwt` (tailwag's test issuer) are accepted; any other
  JWT is refused.
- Only issuers in `WAG_ISSUERS` are trusted, and an admin adds each one once. Narrow further by workspace or agent in
  `src/auth/wag.ts` (`authorizeAgent`).
- Replay protection is in memory per instance. If you run several instances, give `createWagVerifier` a shared replay store
  (see the tailwag README for a Redis example).
- Try it locally with `npx tailwag issuer`, then set `WAG_ISSUERS=http://localhost:4455` and `WAG_ALLOW_LOCALHOST_ISSUER=1`.
  Check your setup with `npx tailwag check http://localhost:3000/token --resource http://localhost:3000/mcp`.
