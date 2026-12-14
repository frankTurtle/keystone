import { describe, expect, it } from 'vitest';
import { allowedOriginsFromEnv, isLoopback, loadConfig } from '../src/config.js';

describe('loadConfig', () => {
  it('defaults to loopback on port 3000', () => {
    expect(loadConfig({})).toEqual({
      port: 3000,
      host: '127.0.0.1',
      publicUrl: undefined,
      allowedOrigins: [],
      allowInsecureNone: false,
    });
  });
  it('parses typed values', () => {
    const c = loadConfig({
      PORT: '8080',
      HOST: '0.0.0.0',
      PUBLIC_URL: 'https://mcp.example.com',
      ALLOWED_ORIGINS: 'https://a.example.com, https://b.example.com,',
      ALLOW_INSECURE_NONE: '1',
    });
    expect(c).toMatchObject({ port: 8080, host: '0.0.0.0', allowInsecureNone: true });
    expect(c.allowedOrigins).toEqual(['https://a.example.com', 'https://b.example.com']);
    expect(c.publicUrl).toBe('https://mcp.example.com');
  });
  it('treats empty PUBLIC_URL as unset', () => {
    expect(loadConfig({ PUBLIC_URL: '' }).publicUrl).toBeUndefined();
  });
  it('reports every invalid variable at once', () => {
    expect(() => loadConfig({ PORT: 'abc', PUBLIC_URL: 'nope' })).toThrow(
      /PORT[\s\S]*PUBLIC_URL/,
    );
    expect(() => loadConfig({ PORT: '70000' })).toThrow(/PORT/);
  });
  it('only ALLOW_INSECURE_NONE=1 opts in', () => {
    expect(loadConfig({ ALLOW_INSECURE_NONE: 'true' }).allowInsecureNone).toBe(false);
  });
});

describe('allowedOriginsFromEnv', () => {
  it('ignores server-only variables', () => {
    expect(allowedOriginsFromEnv({ PORT: 'abc', ALLOWED_ORIGINS: 'https://a.example.com' })).toEqual([
      'https://a.example.com',
    ]);
  });
});

describe('isLoopback', () => {
  it('recognises loopback hosts only', () => {
    expect(isLoopback('localhost')).toBe(true);
    expect(isLoopback('::1')).toBe(true);
    expect(isLoopback('0.0.0.0')).toBe(false);
  });
});
