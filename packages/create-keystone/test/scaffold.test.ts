import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { initFromApi } from '../src/init.js';
import {
  TAILWAG_VERSION,
  TEMPLATES,
  render,
  scaffold,
  templatesRoot,
  validateName,
} from '../src/scaffold.js';

const dirs: string[] = [];
/** A fresh temp dir (or a not-yet-created child of one), removed after each test. */
function tmp(child = ''): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-'));
  dirs.push(root);
  return path.join(root, child);
}
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe('helpers', () => {
  it('renders tokens', () => {
    expect(render('hi {{name}} {{x}}', { name: 'a' })).toBe('hi a {{x}}');
  });
  it('validates names', () => {
    expect(validateName('my-server')).toBeUndefined();
    expect(validateName('My Server')).toBeDefined();
  });
});

describe('scaffold', () => {
  it('writes the basic template with substitutions and a .gitignore', () => {
    const dir = tmp('demo-server');
    scaffold({ targetDir: dir, name: 'demo-server' });
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    expect(pkg.name).toBe('demo-server');
    expect(fs.existsSync(path.join(dir, '.gitignore'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '_gitignore'))).toBe(false);
  });
  it('scaffolds every template with a package.json', () => {
    for (const template of TEMPLATES) {
      const dir = tmp('t');
      scaffold({ targetDir: dir, name: 'demo', template });
      expect(fs.existsSync(path.join(dir, 'package.json'))).toBe(true);
    }
  });
  it('layers shared files into every template that needs them', () => {
    const expected: Record<string, string[]> = {
      basic: [
        'tsconfig.json',
        'eslint.config.js',
        '.prettierrc.json',
        'vitest.config.ts',
        'src/audit.ts',
        'test/audit.test.ts',
        'src/tasks.ts',
      ],
      http: [
        'tsconfig.json',
        'src/api-tools.ts',
        'src/auth/providers.ts',
        'src/auth/types.ts',
        'src/config.ts',
        'src/audit.ts',
        'src/tasks.ts',
      ],
      lambda: [
        'tsconfig.json',
        'src/api-tools.ts',
        'src/auth/providers.ts',
        'src/auth/types.ts',
        'src/config.ts',
        'src/audit.ts',
      ],
      agent: [
        'tsconfig.json',
        'src/auth/providers.ts',
        'src/config.ts',
        // From the http template it extends, then its own files on top.
        'src/http.ts',
        'test/http.test.ts',
        'src/peers.ts',
        'src/routes.ts',
        'test/agent.test.ts',
      ],
    };
    for (const [template, files] of Object.entries(expected)) {
      const dir = tmp('t');
      scaffold({ targetDir: dir, name: 'demo', template });
      for (const f of files)
        expect(fs.existsSync(path.join(dir, f)), `${template}/${f}`).toBe(true);
    }
  });
  it('lambda infra grants both permissions a public Function URL needs', () => {
    const main = fs.readFileSync(path.join(templatesRoot, 'lambda', 'infra', 'main.tf'), 'utf8');
    // Without both statements AWS answers 403 before the function runs; only a real deploy shows it.
    expect(main).toContain('"lambda:InvokeFunctionUrl"');
    expect(main).toContain('function_url_auth_type = "NONE"');
    expect(main).toContain('"lambda:InvokeFunction"');
    expect(main).toContain('invoked_via_function_url = true');
  });
  it('lambda infra pins an aws provider that supports invoked_via_function_url', () => {
    const versions = fs.readFileSync(
      path.join(templatesRoot, 'lambda', 'infra', 'versions.tf'),
      'utf8',
    );
    // The argument first shipped in hashicorp/aws 6.28.0; 5.x rejects it at validate time.
    const [, major, minor] = /hashicorp\/aws",\s*version = "~> (\d+)\.(\d+)"/.exec(versions) ?? [];
    expect(Number(major) * 1000 + Number(minor)).toBeGreaterThanOrEqual(6028);
  });
  it('agent overrides the http files it extends', () => {
    const dir = tmp('a');
    scaffold({ targetDir: dir, name: 'a', template: 'agent', auth: 'api-key' });
    const read = (f: string, root = dir) => fs.readFileSync(path.join(root, f), 'utf8');
    expect(read('src/server.ts')).toContain("'delegate'");
    expect(read('src/routes.ts')).toContain('envIssuer');
    expect(read('README.md')).toContain('agent template');
    expect(read('.env.example')).toMatch(/^AUTH_PROVIDER=api-key$/m);
    expect(read('.env.example')).toMatch(/^# PEERS_JSON=/m);
    const wag = tmp('w');
    scaffold({ targetDir: wag, name: 'w', template: 'agent', auth: 'wag' });
    expect(read('src/auth/index.ts', wag)).toContain("case 'wag'");
    expect(read('src/server.ts', wag)).toContain("'delegate'");
  });
  it('rejects unknown templates', () => {
    expect(() => scaffold({ targetDir: tmp('x'), name: 'x', template: 'nope' })).toThrow(/Unknown/);
  });
  it('refuses a non-empty directory', () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, 'x'), '');
    expect(() => scaffold({ targetDir: dir, name: 'demo' })).toThrow(/not empty/);
  });
});

// Slow end-to-end check: generated project installs, builds and passes its own tests.
describe.skipIf(!process.env.KEYSTONE_E2E)('e2e', () => {
  it.each(TEMPLATES)('%s template builds and tests', { timeout: 300_000 }, (template) => {
    const dir = tmp('e2e-server');
    scaffold({ targetDir: dir, name: 'e2e-server', template });
    const run = (...a: string[]) => execFileSync('npm', a, { cwd: dir, stdio: 'inherit' });
    run('install');
    run('run', 'build');
    run('test');
    run('run', 'lint');
  });

  it.each(['http', 'lambda', 'agent'])(
    '%s template builds with generated API tools',
    { timeout: 300_000 },
    async (template) => {
      const dir = tmp('e2e-api');
      scaffold({ targetDir: dir, name: 'e2e-api', template });
      const spec = path.join(tmp(), 'spec.json');
      fs.writeFileSync(
        spec,
        JSON.stringify({
          openapi: '3.0.0',
          info: { title: 'T' },
          servers: [{ url: 'https://api.example.com' }],
          paths: {
            '/items/{id}': {
              get: {
                operationId: 'getItem',
                summary: 'Get',
                parameters: [
                  { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
                ],
              },
            },
          },
        }),
      );
      await initFromApi({ dir, source: spec });
      const run = (...a: string[]) => execFileSync('npm', a, { cwd: dir, stdio: 'inherit' });
      run('install');
      run('run', 'build');
      run('test');
    },
  );
});

describe('wag and auth options', () => {
  it('adds WAG auth to the http-based templates only', () => {
    const dir = path.join(tmp(), 'wag-app');
    scaffold({ targetDir: dir, name: 'wag-app', template: 'http', wag: true });
    const index = fs.readFileSync(path.join(dir, 'src/auth/index.ts'), 'utf8');
    expect(index).toContain("case 'wag'");
    expect(index).toContain("import { wagAuthFromEnv } from './wag.js'");
    expect(index).toContain('keystone:extra-auth-providers');
    expect(fs.existsSync(path.join(dir, 'src/auth/wag.ts'))).toBe(true);
    expect(fs.existsSync(path.join(dir, 'test/wag.test.ts'))).toBe(true);
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    expect(pkg.dependencies['tailwag']).toBe(TAILWAG_VERSION);
    expect(() =>
      scaffold({ targetDir: path.join(tmp(), 'x'), name: 'x', template: 'basic', wag: true }),
    ).toThrow(/not available/);
  });

  it('does not add WAG unless asked', () => {
    const dir = path.join(tmp(), 'plain-http');
    scaffold({ targetDir: dir, name: 'plain-http', template: 'http' });
    expect(fs.existsSync(path.join(dir, 'src/auth/wag.ts'))).toBe(false);
    expect(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).not.toContain('tailwag');
  });

  it('--auth sets the provider in .env.example', () => {
    const dir = path.join(tmp(), 'k');
    scaffold({ targetDir: dir, name: 'k', template: 'http', auth: 'api-key' });
    expect(fs.readFileSync(path.join(dir, '.env.example'), 'utf8')).toMatch(
      /^AUTH_PROVIDER=api-key$/m,
    );
  });
  it('--auth wag adds the WAG overlay', () => {
    const dir = path.join(tmp(), 'w');
    scaffold({ targetDir: dir, name: 'w', template: 'http', auth: 'wag' });
    expect(fs.existsSync(path.join(dir, 'src/auth/wag.ts'))).toBe(true);
    expect(fs.readFileSync(path.join(dir, '.env.example'), 'utf8')).toMatch(/^AUTH_PROVIDER=wag$/m);
    expect(fs.readFileSync(path.join(dir, '.env.example'), 'utf8')).toMatch(/^# WAG_ISSUERS=/m);
  });
  it('--auth api-key switches the lambda tfvars example', () => {
    const dir = path.join(tmp(), 'l');
    scaffold({ targetDir: dir, name: 'l', template: 'lambda', auth: 'api-key' });
    const tfvars = fs.readFileSync(path.join(dir, 'infra/terraform.tfvars.example'), 'utf8');
    expect(tfvars).toMatch(/^auth_provider = "api-key"$/m);
    expect(tfvars).toMatch(/^api_keys {6}= "change-me"$/m);
  });
  it('rejects auth providers a template cannot use', () => {
    const t = (template: string, auth: string) => () =>
      scaffold({ targetDir: path.join(tmp(), 'x'), name: 'x', template, auth });
    expect(t('lambda', 'none')).toThrow(/not available/);
    expect(t('basic', 'oidc')).toThrow(/no auth/);
    expect(t('lambda', 'wag')).toThrow(/not available/);
    expect(() =>
      scaffold({
        targetDir: path.join(tmp(), 'c'),
        name: 'c',
        template: 'http',
        auth: 'oidc',
        wag: true,
      }),
    ).toThrow(/conflicts/);
  });
});
