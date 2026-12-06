import fs from 'node:fs';
import { buildSchema, introspectionFromSchema } from 'graphql';
import { parse as parseYaml } from 'yaml';
import { analyzeGraphql } from './graphql.js';
import { analyzeOpenApi } from './openapi.js';
import type { Analysis, Json } from './types.js';

type Fetch = typeof fetch;

const SPEC_PATHS = ['/openapi.json', '/swagger.json', '/v3/api-docs', '/openapi.yaml', '/api-docs'];
const GRAPHQL_PATHS = ['', '/graphql'];
const INTROSPECTION =
  'query { __schema { queryType { name } mutationType { name } types { kind name description fields { name description isDeprecated args { name description type { ...T } } type { ...T } } } } } ' +
  'fragment T on __Type { kind name ofType { kind name ofType { kind name ofType { kind name ofType { kind name } } } } }';

const isOpenApi = (d: unknown): d is Json =>
  typeof d === 'object' && d !== null && ('openapi' in d || 'swagger' in d) && 'paths' in d;
const isIntrospection = (d: unknown): d is Json =>
  typeof d === 'object' &&
  d !== null &&
  ('__schema' in d || '__schema' in ((d as Json).data ?? {}));

function parseDocument(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return parseYaml(text);
  }
}

function fromDocument(doc: unknown, source: string): Analysis | undefined {
  if (isOpenApi(doc)) return analyzeOpenApi(doc);
  if (isIntrospection(doc)) return analyzeGraphql(doc, source.startsWith('http') ? source : '');
  return undefined;
}

/** Local file: OpenAPI (JSON or YAML), a GraphQL introspection result, or GraphQL SDL. */
function fromFile(file: string): Analysis {
  const text = fs.readFileSync(file, 'utf8');
  if (/\.(graphql|gql|sdl)$/i.test(file) || /^\s*(type|schema)\s+\w*\s*{/m.test(text)) {
    return analyzeGraphql(introspectionFromSchema(buildSchema(text)) as Json);
  }
  const found = fromDocument(parseDocument(text), file);
  if (!found) throw new Error(`${file} is neither an OpenAPI document nor a GraphQL schema.`);
  return found;
}

async function probe(url: string, fetchImpl: Fetch): Promise<Analysis> {
  const origin = new URL(url).origin;
  const urls = [url, ...SPEC_PATHS.map((p) => origin + p)];
  for (const u of urls) {
    try {
      const res = await fetchImpl(u, {
        headers: { accept: 'application/json, application/yaml, */*' },
      });
      if (!res.ok) continue;
      const found = fromDocument(parseDocument(await res.text()), u);
      if (found) return found;
    } catch {
      /* try the next candidate */
    }
  }
  for (const suffix of GRAPHQL_PATHS) {
    const endpoint = suffix ? origin + suffix : url;
    try {
      const res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: INTROSPECTION }),
      });
      if (!res.ok) continue;
      const body = (await res.json()) as Json;
      if (isIntrospection(body)) return analyzeGraphql(body, endpoint);
    } catch {
      /* try the next candidate */
    }
  }
  throw new Error(
    `No OpenAPI document or GraphQL introspection found at ${url}. ` +
      `Tried ${SPEC_PATHS.join(', ')} and ${GRAPHQL_PATHS.map((p) => p || '/').join(', ')}. ` +
      'Pass a spec file instead (introspection may be disabled).',
  );
}

/** Work out whether `source` (a file path or URL) is REST or GraphQL and list candidate tools. */
export async function analyze(source: string, fetchImpl: Fetch = fetch): Promise<Analysis> {
  return /^https?:\/\//i.test(source) ? probe(source, fetchImpl) : fromFile(source);
}
