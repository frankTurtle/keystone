import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const TEMPLATES = ['basic', 'http', 'lambda'];
export const DEFAULT_TEMPLATE = 'basic';
export const DEFAULT_DESCRIPTION = 'An MCP server.';

export interface ScaffoldOptions {
  /** Directory to create (relative or absolute). */
  targetDir: string;
  /** npm package name for the generated project. */
  name: string;
  description?: string;
  template?: string;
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
  copyDir(path.join(templatesRoot, template), dest, { name: opts.name, description });
}
