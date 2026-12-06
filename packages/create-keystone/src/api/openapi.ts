import type { Analysis, Candidate, Json, ParamSpec, ParamType } from './types.js';
import { baseScore, firstLine, isRisky, toolName } from './names.js';

const METHODS = ['get', 'post', 'put', 'patch', 'delete'];

function deref(doc: Json, node: Json | undefined): Json {
  let cur = node ?? {};
  for (let i = 0; i < 5 && typeof cur.$ref === 'string' && cur.$ref.startsWith('#/'); i++) {
    cur =
      cur.$ref
        .slice(2)
        .split('/')
        .reduce((o: Json | undefined, k: string) => o?.[k], doc) ?? {};
  }
  return cur;
}

function paramType(schema: Json): ParamType {
  if (schema.type === 'integer' || schema.type === 'number') return 'number';
  if (schema.type === 'boolean') return 'boolean';
  return schema.type === 'object' || schema.type === 'array' ? 'json' : 'string';
}

function baseUrl(doc: Json): string {
  if (doc.servers?.[0]?.url) return String(doc.servers[0].url).replace(/\/$/, '');
  if (doc.host)
    return `${doc.schemes?.[0] ?? 'https'}://${doc.host}${doc.basePath ?? ''}`.replace(/\/$/, '');
  return '';
}

export function analyzeOpenApi(doc: Json): Analysis {
  const taken = new Set<string>();
  const candidates: Candidate[] = [];

  for (const [path, item] of Object.entries<Json>(doc.paths ?? {})) {
    for (const method of METHODS) {
      const op = item?.[method] as Json | undefined;
      if (!op) continue;

      const params: ParamSpec[] = [...(item.parameters ?? []), ...(op.parameters ?? [])]
        .map((p) => deref(doc, p))
        .filter((p) => p.in === 'path' || p.in === 'query')
        .map((p) => {
          const schema = deref(doc, p.schema ?? p);
          return {
            name: String(p.name),
            in: p.in,
            type: paramType(schema),
            required: p.in === 'path' || p.required === true,
            description: p.description,
            enum: Array.isArray(schema.enum) ? schema.enum.map(String) : undefined,
          } satisfies ParamSpec;
        });

      const content = deref(doc, op.requestBody)?.content as Json | undefined;
      const upload = content ? Object.keys(content).some((t) => t.includes('multipart')) : false;
      const hasBody =
        Boolean(content) || op.parameters?.some((p: Json) => deref(doc, p).in === 'body');
      if (hasBody)
        params.push({
          name: 'body',
          in: 'body',
          type: 'json',
          required: false,
          description: 'JSON request body',
        });

      const readOnly = method === 'get';
      const score =
        baseScore({
          readOnly,
          documented: Boolean(op.summary || op.description),
          requiredParams: params.filter((p) => p.required && p.in !== 'body').length,
          risky: isRisky(path) || isRisky(op.operationId ?? ''),
          deprecated: Boolean(op.deprecated),
        }) +
        (op.operationId ? 1 : 0) -
        (upload ? 4 : 0);

      const raw =
        op.operationId ??
        `${method}_${path.replace(/[{}]/g, '').split('/').filter(Boolean).join('_')}`;
      candidates.push({
        name: toolName(raw, taken),
        description: firstLine(
          String(op.summary ?? op.description ?? `${method.toUpperCase()} ${path}`),
        ),
        readOnly,
        score,
        params,
        rest: { method: method.toUpperCase(), path },
      });
    }
  }
  return {
    kind: 'rest',
    title: String(doc.info?.title ?? 'API'),
    baseUrl: baseUrl(doc),
    candidates,
  };
}
