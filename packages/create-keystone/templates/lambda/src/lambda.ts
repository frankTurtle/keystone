import { authFromEnv } from './auth/index.js';
import { allowedOriginsFromEnv } from './config.js';
import { createApp } from './app.js';

/** The subset of a Lambda Function URL / API Gateway v2 event we use. */
export interface UrlEvent {
  rawPath: string;
  rawQueryString?: string;
  headers: Record<string, string | undefined>;
  body?: string;
  isBase64Encoded?: boolean;
  requestContext: { domainName: string; http: { method: string } };
}

export interface UrlResult {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

const auth = authFromEnv();
// Created once per cold start. Fail closed: a deployed function must never run without auth.
if (auth.name === 'none') throw new Error('Refusing to start Lambda with AUTH_PROVIDER=none.');
const app = createApp({
  auth,
  allowedOrigins: allowedOriginsFromEnv(),
});

export async function handler(event: UrlEvent): Promise<UrlResult> {
  // domainName is set by AWS, unlike the client-controlled Host header.
  const publicUrl = `https://${event.requestContext.domainName}`;
  const query = event.rawQueryString ? `?${event.rawQueryString}` : '';
  const method = event.requestContext.http.method;
  const headers = Object.entries(event.headers).flatMap(([k, v]) => (v === undefined ? [] : [[k, v]]));
  const body = event.body
    ? event.isBase64Encoded
      ? Buffer.from(event.body, 'base64')
      : event.body
    : undefined;

  const res = await app(
    new Request(`${publicUrl}${event.rawPath}${query}`, {
      method,
      headers: headers as [string, string][],
      body: method === 'GET' || method === 'HEAD' ? undefined : body,
    }),
    publicUrl,
  );
  return {
    statusCode: res.status,
    headers: Object.fromEntries(res.headers),
    body: await res.text(),
  };
}
