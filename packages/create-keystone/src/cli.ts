#!/usr/bin/env node
import path from 'node:path';
import { parseArgs } from 'node:util';
import { spawnSync } from 'node:child_process';
import * as p from '@clack/prompts';
import {
  DEFAULT_DESCRIPTION,
  DEFAULT_TEMPLATE,
  TEMPLATES,
  scaffold,
  validateName,
} from './scaffold.js';

// Pinned so scaffolding is reproducible and matches Rollcage's SHA-pinned output.
const ROLLCAGE_INIT = 'rollcage-init@0.6.1';

const HELP = `create-keystone: scaffold an MCP server

Usage: npm create keystone@latest [dir] [options]

Options:
  -t, --template <name>   Template (${TEMPLATES.join(', ')})
  -d, --description <s>   Package description
      --no-install        Skip dependency install
      --no-git            Skip git init
      --guardrails        Add Rollcage CI guardrails (PR risk gate, agent policy, secrets guard)
      --owner <login>     GitHub owner for the new repo (used by --guardrails)
  -y, --yes               Accept defaults, no prompts
  -h, --help              Show this help
`;

/** Await a clack prompt; exit cleanly if the user cancels. */
async function ask(prompt: Promise<string | symbol>): Promise<string> {
  const answer = await prompt;
  if (p.isCancel(answer)) {
    p.cancel('Cancelled.');
    process.exit(0);
  }
  return answer as string;
}

function run(cmd: string, args: string[], cwd: string, stdio: 'inherit' | 'ignore') {
  const { status } = spawnSync(cmd, args, { cwd, stdio });
  if (status !== 0) console.error(`Warning: \`${cmd} ${args.join(' ')}\` failed.`);
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      template: { type: 'string', short: 't' },
      description: { type: 'string', short: 'd' },
      'no-install': { type: 'boolean' },
      'no-git': { type: 'boolean' },
      guardrails: { type: 'boolean' },
      owner: { type: 'string' },
      yes: { type: 'boolean', short: 'y' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(HELP);
    return;
  }
  if (values.guardrails && !values.owner) {
    console.error('--guardrails requires --owner <github-login>.');
    process.exit(1);
  }

  const interactive = !values.yes && process.stdin.isTTY;
  let dir = positionals[0];
  let description = values.description;

  if (interactive) {
    p.intro('create-keystone');
    dir ??= await ask(
      p.text({
        message: 'Project name?',
        placeholder: 'my-mcp-server',
        validate: (v) => validateName(v ?? ''),
      }),
    );
    description ??= await ask(
      p.text({ message: 'Description?', defaultValue: DEFAULT_DESCRIPTION }),
    );
  }

  if (!dir) {
    console.error('Missing project directory.\n\n' + HELP);
    process.exit(1);
  }

  const name = path.basename(path.resolve(dir));
  scaffold({ targetDir: dir, name, description, template: values.template ?? DEFAULT_TEMPLATE });

  if (!values['no-git']) run('git', ['init', '-q'], dir, 'ignore');
  if (!values['no-install']) {
    console.log('Installing dependencies...');
    run('npm', ['install'], dir, 'inherit');
  }

  if (values.guardrails) {
    run('npx', ['-y', ROLLCAGE_INIT, '--owner', values.owner!, '--repo', name], dir, 'inherit');
  }

  const msg = `Created ${name}. Next:\n  cd ${dir}\n  npm run build && npm test\n  npm run inspect   # try it in MCP Inspector`;
  if (interactive) p.outro(msg);
  else console.log(msg);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
