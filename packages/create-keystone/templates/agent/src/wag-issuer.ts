import { randomUUID } from 'node:crypto';
import { SignJWT, calculateJwkThumbprint, importJWK, type JWK } from 'jose';
import { z } from 'zod';
import { loadConfig, parse } from './config.js';
import type { GrantSource } from './peer-wag.js';
import type { PublicRoutes } from './routes.js';

export interface GrantIssuerOptions {
  /** This agent's public base URL. Peers trust it by adding it to their WAG_ISSUERS. */
  issuer: string;
  /** Private ES256 JWK that signs this agent's grants. Keep it secret; peers fetch the public half. */
  privateJwk: JWK;
  /** Who the grants name. Peers see it as the caller's subject. */
  subject: string;
}

export interface GrantIssuer {
  grants: GrantSource;
  /** Serves `/.well-known/openid-configuration` and the JWKS, where peers find the public key. */
  routes: PublicRoutes;
}

/** Grants live 30 s: long enough to reach the peer, under tailwag's 60 s limit. */
const GRANT_TTL = '30s';

/**
 * Make this agent its own workload identity provider: it signs Workload Authorization Grants that
 * name itself, and publishes the public key the way an OIDC issuer does. A peer that lists this
 * agent's URL in WAG_ISSUERS trades those grants for tokens, with no secret shared between them.
 */
export function grantIssuer({ issuer, privateJwk, subject }: GrantIssuerOptions): GrantIssuer {
  const base = issuer.replace(/\/$/, '');
  const discoveryPath = new URL(`${base}/.well-known/openid-configuration`).pathname;
  const jwksPath = new URL(`${base}/jwks.json`).pathname;
  const discovery = JSON.stringify({ issuer: base, jwks_uri: `${base}/jwks.json` });
  // Built once: the signing key, its id, and the public JWKS document peers fetch.
  const ready = loadKey(privateJwk);
  const send = (res: Parameters<PublicRoutes>[1], body: string) => {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'max-age=300' });
    res.end(body);
  };

  return {
    async grants({ audience, scope }) {
      const { kid, key } = await ready;
      return new SignJWT({ jti: randomUUID(), scope })
        .setProtectedHeader({ alg: 'ES256', typ: 'tailwag+jwt', kid })
        .setIssuer(base)
        .setSubject(subject)
        .setAudience(audience)
        .setIssuedAt()
        .setExpirationTime(GRANT_TTL)
        .sign(key);
    },
    async routes(req, res, url) {
      if (req.method !== 'GET') return false;
      if (url.pathname === discoveryPath) send(res, discovery);
      else if (url.pathname === jwksPath) send(res, (await ready).jwks);
      else return false;
      return true;
    },
  };
}

async function loadKey(privateJwk: JWK) {
  const { kty, crv, x, y } = privateJwk;
  const publicJwk: JWK = { kty, crv, x, y };
  const kid = privateJwk.kid ?? (await calculateJwkThumbprint(publicJwk));
  return {
    kid,
    key: await importJWK(privateJwk, 'ES256'),
    jwks: JSON.stringify({ keys: [{ ...publicJwk, kid, alg: 'ES256', use: 'sig' }] }),
  };
}

const privateJwkSchema = z.looseObject({
  kty: z.literal('EC'),
  crv: z.literal('P-256'),
  x: z.string(),
  y: z.string(),
  d: z.string(),
  kid: z.string().optional(),
});

/**
 *   WAG_GRANT_JWK  private ES256 JWK that signs this agent's grants (turns the issuer on)
 *   PUBLIC_URL     this agent's public URL, which is the issuer peers trust
 *   WAG_AGENT_SUB  subject the grants name (default: agent:{{name}})
 */
export function grantIssuerFromEnv(env: NodeJS.ProcessEnv = process.env): GrantIssuer | undefined {
  if (!env.WAG_GRANT_JWK) return undefined;
  const { publicUrl } = loadConfig(env);
  if (!publicUrl)
    throw new Error('WAG_GRANT_JWK needs PUBLIC_URL: peers fetch the key from there.');
  let raw: unknown;
  try {
    raw = JSON.parse(env.WAG_GRANT_JWK);
  } catch {
    throw new Error('WAG_GRANT_JWK is not valid JSON.');
  }
  const privateJwk = parse(privateJwkSchema, raw, 'WAG_GRANT_JWK (a private ES256 JWK)');
  return grantIssuer({
    issuer: publicUrl,
    privateJwk,
    subject: env.WAG_AGENT_SUB || 'agent:{{name}}',
  });
}

/** Read once, at startup. */
export const envIssuer = grantIssuerFromEnv();
