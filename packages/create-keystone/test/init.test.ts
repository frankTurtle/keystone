import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import { analyze } from '../src/api/detect.js';
import { suggest } from '../src/api/select.js';
import { initFromApi } from '../src/init.js';
import { scaffold } from '../src/scaffold.js';

const dirs: string[] = [];
function tmp(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-init-'));
  dirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const openapi = {
  openapi: '3.0.0',
  info: { title: 'Pets "API"' },
  servers: [{ url: 'https://api.example.com/v1' }],
  paths: {
    '/pets': {
      get: {
        operationId: 'listPets',
        summary: 'List pets',
        parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer' } }],
      },
      post: { operationId: 'createPet', summary: 'Create a pet' },
    },
    '/pets/{id}': {
      get: {
        operationId: 'getPet',
        summary: 'Get a pet`; process.exit(1); `',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      },
    },
    '/admin/reset': { get: { operationId: 'adminReset', summary: 'Internal reset' } },
  },
};

const sdl = `type Query { user(id: ID!): User  users(first: Int): [User!]! }
type Mutation { deleteUser(id: ID!): Boolean }
type User { id: ID! name: String }`;

function write(name: string, content: string): string {
  const f = path.join(tmp(), name);
  fs.writeFileSync(f, content);
  return f;
}

describe('analyze', () => {
  it('detects OpenAPI and ranks reads above writes', async () => {
    const a = await analyze(write('spec.json', JSON.stringify(openapi)));
    expect(a.kind).toBe('rest');
    expect(a.baseUrl).toBe('https://api.example.com/v1');
    const names = suggest(a.candidates).map((c) => c.name);
    expect(names).toContain('list_pets');
    expect(names).toContain('get_pet');
    expect(names).not.toContain('create_pet');
    // Risky-looking names are penalised, not hidden.
    expect(names.indexOf('admin_reset')).toBe(names.length - 1);
    expect(suggest(a.candidates, 15, true).map((c) => c.name)).toContain('create_pet');
  });
  it('detects GraphQL SDL', async () => {
    const a = await analyze(write('schema.graphql', sdl));
    expect(a.kind).toBe('graphql');
    const names = suggest(a.candidates).map((c) => c.name);
    expect(names).toContain('user');
    expect(names).not.toContain('delete_user');
  });
  it('probes a URL for a spec', async () => {
    const fetchImpl = (async (u: string | URL | Request) =>
      String(u).endsWith('/openapi.json')
        ? new Response(JSON.stringify(openapi))
        : new Response('nope', { status: 404 })) as typeof fetch;
    expect((await analyze('https://x.test/docs', fetchImpl)).kind).toBe('rest');
  });
  it('explains when nothing is found', async () => {
    const fetchImpl = (async () => new Response('no', { status: 404 })) as typeof fetch;
    await expect(analyze('https://x.test', fetchImpl)).rejects.toThrow(/No OpenAPI/);
  });
});

describe('initFromApi', () => {
  it('writes valid TypeScript and never executes spec text', async () => {
    const dir = path.join(tmp(), 'srv');
    scaffold({ targetDir: dir, name: 'srv', template: 'http' });
    const { picked } = await initFromApi({ dir, source: write('s.json', JSON.stringify(openapi)) });
    expect(picked.length).toBeGreaterThan(0);
    const code = fs.readFileSync(path.join(dir, 'src', 'api-tools.ts'), 'utf8');
    const out = ts.transpileModule(code, {
      reportDiagnostics: true,
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    });
    expect(out.diagnostics).toHaveLength(0);
    // The hostile description stays inside a string literal.
    expect(code).toContain(JSON.stringify('Get a pet`; process.exit(1); `'));
    const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'keystone.config.json'), 'utf8'));
    expect(cfg.kind).toBe('rest');
  });
  it('lets the caller choose', async () => {
    const dir = path.join(tmp(), 'srv');
    scaffold({ targetDir: dir, name: 'srv', template: 'lambda' });
    const { picked } = await initFromApi({
      dir,
      source: write('s.graphql', sdl),
      choose: async (_a, s) => s.slice(0, 1),
    });
    expect(picked).toHaveLength(1);
  });
  it('refuses a project without src/api-tools.ts', async () => {
    const dir = path.join(tmp(), 'basic');
    scaffold({ targetDir: dir, name: 'basic' });
    await expect(initFromApi({ dir, source: write('s.json', '{}') })).rejects.toThrow(
      /http, lambda or agent/,
    );
  });
});
