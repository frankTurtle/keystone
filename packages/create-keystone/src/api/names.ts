/** MCP tool names: letters, digits, underscore and dash, at most 64 characters. */
export function toolName(raw: string, taken: Set<string>): string {
  const base =
    raw
      .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .toLowerCase()
      .slice(0, 56) || 'tool';
  let name = base;
  for (let i = 2; taken.has(name); i++) name = `${base}_${i}`;
  taken.add(name);
  return name;
}

const RISKY =
  /admin|internal|debug|metrics|health|auth|token|login|logout|password|secret|webhook/i;

/** Paths and names that rarely belong in an LLM-facing tool set. */
export const isRisky = (s: string) => RISKY.test(s);

/** First line of a spec description, capped, for use as a tool description. */
export const firstLine = (text: string, max = 300) => text.split('\n')[0].slice(0, max);

export interface ScoreInput {
  readOnly: boolean;
  documented: boolean;
  requiredParams: number;
  risky: boolean;
  deprecated: boolean;
}

/** Shared ranking policy for REST and GraphQL: reads, documented, small and safe-looking rank higher. */
export function baseScore(i: ScoreInput): number {
  return (
    (i.readOnly ? 5 : -3) +
    (i.documented ? 1 : 0) -
    Math.max(0, i.requiredParams - 3) -
    (i.risky ? 3 : 0) -
    (i.deprecated ? 3 : 0)
  );
}
