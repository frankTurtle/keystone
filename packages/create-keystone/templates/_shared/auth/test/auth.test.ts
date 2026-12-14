import { describe, expect, it } from 'vitest';
import {
  AuthError,
  apiKeyAuth,
  apiKeysFromEnv,
  hasScopes,
  identityOf,
  noAuth,
  requireScopes,
} from '../src/auth/index.js';

describe('apiKeyAuth', () => {
  it('gives plain keys full access', async () => {
    expect(await apiKeyAuth(['k']).verify('k')).toEqual({ subject: 'api-key', scopes: ['*'] });
  });

  it('maps each key to its own identity and scopes', async () => {
    const auth = apiKeyAuth([
      { key: 'a', subject: 'alice', scopes: ['notes:read'] },
      { key: 'b', subject: 'bob', scopes: ['notes:read', 'notes:write'] },
    ]);
    expect(await auth.verify('a')).toEqual({ subject: 'alice', scopes: ['notes:read'] });
    expect(await auth.verify('b')).toEqual({
      subject: 'bob',
      scopes: ['notes:read', 'notes:write'],
    });
    await expect(auth.verify('c')).rejects.toBeInstanceOf(AuthError);
    await expect(auth.verify(undefined)).rejects.toBeInstanceOf(AuthError);
  });
});

describe('apiKeysFromEnv', () => {
  it('reads both variables', () => {
    const keys = apiKeysFromEnv({
      API_KEYS: 'x,y',
      API_KEYS_JSON: '[{"key":"z","subject":"zed","scopes":["s"]}]',
    });
    expect(keys).toEqual(['x', 'y', { key: 'z', subject: 'zed', scopes: ['s'] }]);
  });

  it('rejects malformed JSON', () => {
    expect(() => apiKeysFromEnv({ API_KEYS_JSON: '{' })).toThrow(/valid JSON/);
    expect(() => apiKeysFromEnv({ API_KEYS_JSON: '{}' })).toThrow(/array/);
    expect(() => apiKeysFromEnv({ API_KEYS_JSON: '[{"key":""}]' })).toThrow(/array/);
    expect(() => apiKeysFromEnv({ API_KEYS_JSON: '[{"key":"k","scopes":"read"}]' })).toThrow(
      /array/,
    );
  });
});

describe('scopes', () => {
  const caller = (scopes: string[]) => ({ authInfo: { token: 't', clientId: 'u', scopes } });
  const guarded = requireScopes(['notes:write'], () => ({
    content: [{ type: 'text' as const, text: 'ok' }],
  }));

  it('identityOf is anonymous with no auth info', () => {
    expect(identityOf({})).toEqual({ subject: 'anonymous', scopes: [] });
    expect(identityOf(caller(['a']))).toEqual({ subject: 'u', scopes: ['a'] });
  });

  it('runs the handler only when every scope is held', async () => {
    expect(await guarded(caller(['notes:write']))).toMatchObject({ content: [{ text: 'ok' }] });
    expect(await guarded(caller(['notes:read']))).toMatchObject({
      isError: true,
      content: [{ text: 'Missing scope: notes:write' }],
    });
  });

  it('treats * as every scope, including for no auth', async () => {
    expect(hasScopes(await noAuth().verify(undefined), ['anything'])).toBe(true);
    expect(await guarded(caller(['*']))).toMatchObject({ content: [{ text: 'ok' }] });
  });
});
