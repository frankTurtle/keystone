import { describe, expect, it, vi } from 'vitest';

describe('lambda handler', () => {
  it('maps a Function URL event to a response, and refuses to start without auth', async () => {
    vi.stubEnv('AUTH_PROVIDER', 'api-key');
    vi.stubEnv('API_KEYS', 'k');
    const { handler } = await import('../src/lambda.js');
    const event = {
      rawPath: '/healthz',
      headers: {},
      requestContext: { domainName: 'x.lambda-url.us-east-2.on.aws', http: { method: 'GET' } },
    };
    const res = await handler(event);
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ ok: true });

    const unauth = await handler({
      ...event,
      rawPath: '/mcp',
      body: '{}',
      requestContext: { ...event.requestContext, http: { method: 'POST' } },
    });
    expect(unauth.statusCode).toBe(401);

    vi.resetModules();
    vi.stubEnv('AUTH_PROVIDER', 'none');
    await expect(import('../src/lambda.js')).rejects.toThrow(/Refusing/);
  });
});
