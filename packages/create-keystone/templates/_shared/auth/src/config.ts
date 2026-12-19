import { z } from 'zod';

const originsSchema = z.object({
  ALLOWED_ORIGINS: z
    .string()
    .default('')
    .transform((s) =>
      s
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean),
    ),
});

const serverSchema = originsSchema.extend({
  PORT: z.coerce.number().int().min(0).max(65535).default(3000),
  // Bind to loopback unless you opt in: AUTH_PROVIDER=none must never face the network.
  HOST: z.string().min(1).default('127.0.0.1'),
  PUBLIC_URL: z
    .string()
    .url()
    .optional()
    .or(z.literal('').transform(() => undefined)),
  ALLOW_INSECURE_NONE: z.string().optional(),
});

/** Validate `value` against `schema`, or throw one error that lists every problem. */
export function parse<T extends z.ZodTypeAny>(
  schema: T,
  value: unknown,
  label = 'configuration',
): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid ${label}:\n  ${problems.join('\n  ')}`);
  }
  return parsed.data;
}

/**
 * Read and validate the non-auth environment once, at startup, so a typo fails with one clear
 * message instead of surfacing later as a wrong port or a silently ignored origin.
 * Auth variables are parsed by `authFromEnv`.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const c = parse(serverSchema, env);
  return {
    port: c.PORT,
    host: c.HOST,
    publicUrl: c.PUBLIC_URL,
    allowedOrigins: c.ALLOWED_ORIGINS,
    allowInsecureNone: c.ALLOW_INSECURE_NONE === '1',
  };
}

/** Browser origins allowed to call the server. Lambda has no port or host, so it reads only this. */
export function allowedOriginsFromEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  return parse(originsSchema, env).ALLOWED_ORIGINS;
}

export function isLoopback(host: string): boolean {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
}
