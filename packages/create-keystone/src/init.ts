import fs from 'node:fs';
import path from 'node:path';
import { analyze } from './api/detect.js';
import { renderConfig, renderTools } from './api/generate.js';
import { DEFAULT_MAX_TOOLS, suggest } from './api/select.js';
import type { Analysis, Candidate } from './api/types.js';

export interface InitOptions {
  dir: string;
  source: string;
  max?: number;
  includeWrites?: boolean;
  /** Let the caller pick from the ranked suggestions (interactive); default accepts them all. */
  choose?: (analysis: Analysis, suggested: Candidate[]) => Promise<Candidate[]>;
  fetchImpl?: typeof fetch;
}

export interface InitResult {
  analysis: Analysis;
  picked: Candidate[];
}

/** Analyze an API and write src/api-tools.ts plus keystone.config.json into an existing project. */
export async function initFromApi(opts: InitOptions): Promise<InitResult> {
  const toolsFile = path.join(opts.dir, 'src', 'api-tools.ts');
  if (!fs.existsSync(toolsFile)) {
    throw new Error(
      `${toolsFile} not found. Run init inside a project scaffolded with the http, lambda or agent template.`,
    );
  }
  const analysis = await analyze(opts.source, opts.fetchImpl);
  const suggested = suggest(analysis.candidates, opts.max ?? DEFAULT_MAX_TOOLS, opts.includeWrites);
  if (suggested.length === 0) throw new Error('No suitable endpoints found. Try --include-writes.');
  const picked = opts.choose ? await opts.choose(analysis, suggested) : suggested;
  if (picked.length === 0) throw new Error('No tools selected.');
  fs.writeFileSync(toolsFile, renderTools(analysis, picked));
  fs.writeFileSync(
    path.join(opts.dir, 'keystone.config.json'),
    renderConfig(opts.source, analysis, picked),
  );
  return { analysis, picked };
}
