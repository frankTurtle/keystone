import type { Candidate } from './types.js';

export const DEFAULT_MAX_TOOLS = 15;

/** Best-first. Writes (POST, PUT, mutations, ...) are only suggested when explicitly allowed. */
export function suggest(
  candidates: Candidate[],
  max = DEFAULT_MAX_TOOLS,
  includeWrites = false,
): Candidate[] {
  return [...candidates]
    .filter((c) => (c.readOnly ? c.score > 0 : includeWrites))
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, max);
}
