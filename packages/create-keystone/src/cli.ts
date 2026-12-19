#!/usr/bin/env node
import path from 'node:path';
import { parseArgs } from 'node:util';
import { spawnSync } from 'node:child_process';
import * as p from '@clack/prompts';
import {
  AUTH_BY_TEMPLATE,
  DEFAULT_DESCRIPTION,
  DEFAULT_TEMPLATE,
  TEMPLATES,
  scaffold,
  validateName,
} from './scaffold.js';
import { initFromApi } from './init.js';
import { DEFAULT_MAX_TOOLS } from './api/select.js';

// Pinned so scaffolding is reproducible and matches Rollcage's SHA-pinned output.
const ROLLCAGE_INIT = 'rollcage-init@0.10.0';

const HELP = `create-keystone: scaffold an MCP server

Usage: npm create keystone@latest [dir] [options]
       create-keystone init --from <openapi|graphql url or file> [dir] [options]

Options:
  -t, --template <name>   Template (${TEMPLATES.join(', ')})
  -d, --description <s>   Package description
      --no-install        Skip dependency install
      --no-git            Skip git init
      --auth <provider>   Auth in the example config: ${Object.entries(AUTH_BY_TEMPLATE)
        .filter(([, v]) => v.length)
        .map(([t, v]) => `${t} ${v.join('|')}`)
        .join(', ')}
      --wag               Add Workload Authorization Grant (WAG) auth (http and agent templates; uses tailwag, beta)
      --guardrails        Add Rollcage CI guardrails (PR risk gate, agent policy, secrets guard)
      --owner <login>     GitHub owner for the new repo (used by --guardrails)
  -y, --yes               Accept defaults, no prompts
  -h, --help              Show this help

init options:
      --from <source>     OpenAPI/GraphQL URL or file; suggests tools and writes src/api-tools.ts
      --max <n>           Max suggested tools (default ${DEFAULT_MAX_TOOLS})
      --include-writes    Also suggest endpoints that change data
`;

/** Await a clack prompt; exit cleanly if the user cancels. */
async function ask<T>(prompt: Promise<T>): Promise<Exclude<T, symbol>> {
  const answer = await prompt;
  if (p.isCancel(answer)) {
    p.cancel('Cancelled.');
    process.exit(0);
  }
  return answer as Exclude<T, symbol>;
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
      wag: { type: 'boolean' },
      auth: { type: 'string' },
      guardrails: { type: 'boolean' },
      owner: { type: 'string' },
      from: { type: 'string' },
      max: { type: 'string' },
      'include-writes': { type: 'boolean' },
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

  if (positionals[0] === 'init') {
    if (!values.from) {
      console.error('init requires --from <openapi|graphql url or file>.');
      process.exit(1);
    }
    const max = values.max === undefined ? undefined : Number(values.max);
    if (max !== undefined && !(Number.isInteger(max) && max > 0)) {
      console.error('--max must be a positive integer.');
      process.exit(1);
    }
    const { analysis, picked } = await initFromApi({
      dir: positionals[1] ?? '.',
      source: values.from,
      max,
      includeWrites: values['include-writes'],
      choose: interactive
        ? async (a, suggested) => {
            p.intro(
              `Found a ${a.kind.toUpperCase()} API: ${a.title} (${a.candidates.length} operations)`,
            );
            const chosen = await ask(
              p.multiselect({
                message: 'Which should become MCP tools?',
                options: suggested.map((c) => ({
                  value: c.name,
                  label: c.name,
                  hint: `${c.readOnly ? 'read' : 'WRITE'} · ${c.description.slice(0, 60)}`,
                })),
                initialValues: suggested.filter((c) => c.readOnly).map((c) => c.name),
                required: true,
              }),
            );
            return suggested.filter((c) => chosen.includes(c.name));
          }
        : undefined,
    });
    console.log(
      `Wrote ${picked.length} tool(s) from the ${analysis.kind} API to src/api-tools.ts. ` +
        `Set API_BASE_URL${analysis.baseUrl ? '' : ' (not found in the spec)'} and API_TOKEN, then build.`,
    );
    return;
  }
  let dir = positionals[0];
  let description = values.description;
  let template = values.template;
  let auth = values.auth ?? (values.wag ? 'wag' : undefined);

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
    template ??= await ask(
      p.select({
        message: 'Template?',
        options: TEMPLATES.map((value) => ({ value, label: value })),
        initialValue: DEFAULT_TEMPLATE,
      }),
    );
    const providers = AUTH_BY_TEMPLATE[template] ?? [];
    if (!auth && providers.length > 1) {
      auth = await ask(
        p.select({
          message: 'Auth?',
          options: providers.map((value) => ({ value, label: value })),
          initialValue: providers[0],
        }),
      );
    }
  }

  if (!dir) {
    console.error('Missing project directory.\n\n' + HELP);
    process.exit(1);
  }

  const name = path.basename(path.resolve(dir));
  scaffold({
    targetDir: dir,
    name,
    description,
    template: template ?? DEFAULT_TEMPLATE,
    wag: values.wag,
    auth,
  });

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
