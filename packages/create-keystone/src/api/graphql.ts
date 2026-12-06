import type { Analysis, Candidate, Json, ParamSpec, ParamType } from './types.js';
import { baseScore, firstLine, isRisky, toolName } from './names.js';

/** Render an introspection type reference such as `[ID!]!`. */
function typeRef(t: Json): string {
  if (t.kind === 'NON_NULL') return `${typeRef(t.ofType)}!`;
  if (t.kind === 'LIST') return `[${typeRef(t.ofType)}]`;
  return t.name;
}

const unwrap = (t: Json): Json => (t.ofType ? unwrap(t.ofType) : t);

function argType(t: Json): ParamType {
  const named = unwrap(t);
  if (typeRef(t).includes('[')) return 'json';
  if (named.kind === 'ENUM' || ['String', 'ID'].includes(named.name)) return 'string';
  if (['Int', 'Float'].includes(named.name)) return 'number';
  if (named.name === 'Boolean') return 'boolean';
  return 'json';
}

/** Scalar and enum fields of the return type (one level), so the generated query is valid. */
function selection(types: Map<string, Json>, ret: Json): string {
  const named = unwrap(ret);
  if (named.kind === 'SCALAR' || named.kind === 'ENUM') return '';
  const fields: Json[] = types.get(named.name)?.fields ?? [];
  const scalars = fields
    .filter((f) => ['SCALAR', 'ENUM'].includes(unwrap(f.type).kind) && !f.args?.length)
    .map((f) => f.name)
    .slice(0, 12);
  return scalars.length ? `{ ${scalars.join(' ')} }` : '{ __typename }';
}

export function analyzeGraphql(introspection: Json, endpoint = ''): Analysis {
  const schema = introspection.__schema ?? introspection.data?.__schema;
  const types = new Map<string, Json>((schema?.types ?? []).map((t: Json) => [t.name, t]));
  const taken = new Set<string>();
  const candidates: Candidate[] = [];

  const roots: Array<['query' | 'mutation', string | undefined]> = [
    ['query', schema?.queryType?.name],
    ['mutation', schema?.mutationType?.name],
  ];
  for (const [operation, typeName] of roots) {
    for (const field of (typeName && types.get(typeName)?.fields) || ([] as Json[])) {
      if (field.name.startsWith('__')) continue;
      const params: ParamSpec[] = (field.args ?? []).map((a: Json) => ({
        name: a.name,
        in: 'arg',
        type: argType(a.type),
        required: a.type.kind === 'NON_NULL',
        description: a.description ?? undefined,
        gqlType: typeRef(a.type),
      }));
      const readOnly = operation === 'query';
      const score =
        baseScore({
          readOnly,
          documented: Boolean(field.description),
          requiredParams: params.filter((p) => p.required).length,
          risky: isRisky(field.name),
          deprecated: Boolean(field.isDeprecated),
        }) - (params.some((p) => p.type === 'json' && p.required) ? 1 : 0);

      candidates.push({
        name: toolName(field.name, taken),
        description: firstLine(String(field.description ?? `GraphQL ${operation} ${field.name}`)),
        readOnly,
        score,
        params,
        gql: { operation, field: field.name, selection: selection(types, field.type) },
      });
    }
  }
  return { kind: 'graphql', title: 'GraphQL API', baseUrl: endpoint, candidates };
}
