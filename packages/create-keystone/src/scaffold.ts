import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const TEMPLATES = ['basic', 'http', 'lambda', 'agent'];
export const DEFAULT_TEMPLATE = 'basic';
export const DEFAULT_DESCRIPTION = 'An MCP server.';

/** Files shared between templates live in `templates/_shared/<layer>` and are copied in first. */
const SHARED_LAYERS: Record<string, string[]> = {
  basic: ['base', 'audit', 'tasks'],
  http: ['base', 'auth', 'audit', 'tasks'],
  lambda: ['base', 'auth', 'audit'],
};

/**
 * Templates built on another one: they get its shared layers, then its files, then their own on top.
 * A file named `<file>.append` is appended to `<file>` instead of replacing it.
 */
const EXTENDS: Record<string, string> = {
  agent: 'http',
};

/** Auth providers each template can be scaffolded with (`--auth`). The first is the template's default. */
export const AUTH_BY_TEMPLATE: Record<string, string[]> = {
  basic: [],
  http: ['none', 'api-key', 'oidc', 'wag'],
  // A public Function URL must never run without auth, so Lambda has no 'none'.
  lambda: ['oidc', 'api-key'],
  agent: ['none', 'api-key', 'oidc'],
};

/** Example Terraform variables for each Lambda provider; fills `{{auth_vars}}` in terraform.tfvars.example. */
const AUTH_VARS: Record<string, string> = {
  oidc: 'oidc_issuer   = "https://your-issuer.example.com/"\noidc_audience = "your-api-identifier"',
  'api-key': 'api_keys      = "change-me"',
};

export interface ScaffoldOptions {
  /** Directory to create (relative or absolute). */
  targetDir: string;
  /** npm package name for the generated project. */
  name: string;
  description?: string;
  template?: string;
  /** Add Workload Authorization Grant (WAG) auth, via the `tailwag` package. http template only. */
  wag?: boolean;
  /** Default auth provider to configure (see AUTH_BY_TEMPLATE). `wag` implies the WAG overlay. */
  auth?: string;
}

const here = path.dirname(fileURLToPath(import.meta.url));
export const templatesRoot = path.resolve(here, '..', 'templates');

/** npm doesn't publish dotfiles reliably, so templates store them with a leading underscore. */
const RENAMES: Record<string, string> = {
  _gitignore: '.gitignore',
  _prettierignore: '.prettierignore',
};

export function validateName(name: string): string | undefined {
  if (!/^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/.test(name)) {
    return 'Use a valid npm package name (lowercase, no spaces).';
  }
  return undefined;
}

export function render(content: string, vars: Record<string, string>): string {
  return content.replace(/\{\{(\w+)\}\}/g, (m, key: string) => vars[key] ?? m);
}

function copyDir(src: string, dest: string, vars: Record<string, string>) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, RENAMES[entry.name] ?? entry.name);
    if (entry.isDirectory()) {
      copyDir(from, to, vars);
    } else if (to.endsWith('.append')) {
      fs.appendFileSync(
        to.slice(0, -'.append'.length),
        render(fs.readFileSync(from, 'utf8'), vars),
      );
    } else {
      fs.writeFileSync(to, render(fs.readFileSync(from, 'utf8'), vars));
    }
  }
}

export function scaffold(opts: ScaffoldOptions): void {
  const { template = DEFAULT_TEMPLATE, description = DEFAULT_DESCRIPTION } = opts;
  const problem = validateName(opts.name);
  if (problem) throw new Error(problem);
  if (!TEMPLATES.includes(template)) {
    throw new Error(`Unknown template "${template}". Available: ${TEMPLATES.join(', ')}`);
  }

  const dest = path.resolve(opts.targetDir);
  if (fs.existsSync(dest) && fs.readdirSync(dest).length > 0) {
    throw new Error(`Directory ${dest} is not empty.`);
  }
  if (opts.wag && opts.auth && opts.auth !== 'wag')
    throw new Error(`--wag conflicts with --auth ${opts.auth}.`);
  const auth = opts.auth ?? (opts.wag ? 'wag' : undefined);
  const wag = auth === 'wag';
  if (wag && template !== 'http')
    throw new Error('--wag is only available with the http template.');
  if (auth && !AUTH_BY_TEMPLATE[template].includes(auth)) {
    const choices = AUTH_BY_TEMPLATE[template].join(', ') || 'none (this template has no auth)';
    throw new Error(
      `--auth ${auth} is not available for the ${template} template. Use: ${choices}`,
    );
  }
  const provider = auth ?? AUTH_BY_TEMPLATE[template][0] ?? '';
  const vars = {
    name: opts.name,
    description,
    auth: provider,
    auth_vars: AUTH_VARS[provider] ?? '',
  };
  const base = EXTENDS[template];
  for (const layer of SHARED_LAYERS[base ?? template]) {
    copyDir(path.join(templatesRoot, '_shared', layer), dest, vars);
  }
  if (base) copyDir(path.join(templatesRoot, base), dest, vars);
  copyDir(path.join(templatesRoot, template), dest, vars);
  if (wag) applyWagOverlay(dest);
}

/** Pinned so generated projects are reproducible. tailwag is an individual-draft implementation (beta). */
export const TAILWAG_VERSION = '^0.1.3';

/** Adds WAG auth to a scaffolded http project: new provider files, one switch case, one dependency. */
function applyWagOverlay(dest: string): void {
  const overlay = path.join(templatesRoot, '_overlays', 'wag');
  copyDir(path.join(overlay, 'src'), path.join(dest, 'src'), {});
  copyDir(path.join(overlay, 'test'), path.join(dest, 'test'), {});
  const indexFile = path.join(dest, 'src', 'auth', 'index.ts');
  const marker = '    // keystone:extra-auth-providers';
  let index = fs.readFileSync(indexFile, 'utf8');
  if (!index.includes(marker))
    throw new Error('http template changed: auth/index.ts has no provider marker.');
  index = index.replace(marker, `    case 'wag':\n      return wagAuthFromEnv(env);\n${marker}`);
  fs.writeFileSync(indexFile, `import { wagAuthFromEnv } from './wag.js';\n${index}`);
  for (const [file, section] of [
    ['README.md', 'README.section.md'],
    ['.env.example', 'env.section'],
  ]) {
    fs.appendFileSync(path.join(dest, file), fs.readFileSync(path.join(overlay, section), 'utf8'));
  }
  const pkgFile = path.join(dest, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8')) as {
    dependencies: Record<string, string>;
  };
  pkg.dependencies['tailwag'] = TAILWAG_VERSION;
  fs.writeFileSync(pkgFile, `${JSON.stringify(pkg, null, 2)}\n`);
}
