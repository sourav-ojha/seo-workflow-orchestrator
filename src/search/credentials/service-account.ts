import { createSign } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { redactTokens } from './redact.js';
import { FileOAuthCredentialStore } from './file-store.js';
import { TokenManager } from './token-manager.js';

export const SEARCH_CONSOLE_SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

export interface ServiceAccountKey {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

/** Parse and validate a Google service-account key. Never echoes key material in errors. */
export function parseServiceAccountKey(raw: string): ServiceAccountKey {
  let data: Partial<ServiceAccountKey> & { type?: string };
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error('Service account credentials are not valid JSON.');
  }
  if (data.type !== undefined && data.type !== 'service_account') {
    throw new Error(`Credentials are of type '${data.type}', not a service account key.`);
  }
  if (!data.client_email || !data.private_key) {
    throw new Error('Service account key is missing client_email or private_key.');
  }
  return { client_email: data.client_email, private_key: data.private_key, token_uri: data.token_uri };
}

const b64url = (input: Buffer | string): string => Buffer.from(input).toString('base64url');

export function buildServiceAccountAssertion(key: ServiceAccountKey, nowSec = Math.floor(Date.now() / 1000)): string {
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(
    JSON.stringify({
      iss: key.client_email,
      scope: SEARCH_CONSOLE_SCOPE,
      aud: key.token_uri ?? TOKEN_URL,
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );
  const signature = createSign('RSA-SHA256').update(`${header}.${claims}`).sign(key.private_key);
  return `${header}.${claims}.${b64url(signature)}`;
}

export async function getServiceAccountAccessToken(
  key: ServiceAccountKey,
  fetchFn: typeof fetch = fetch
): Promise<string> {
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion: buildServiceAccountAssertion(key),
  });
  const response = await fetchFn(key.token_uri ?? TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const data = (await response.json().catch(() => ({}))) as {
    access_token?: string;
    error?: string;
    error_description?: string;
  };
  if (!response.ok || !data.access_token) {
    const detail = redactTokens(`${data.error ?? response.statusText}: ${data.error_description ?? ''}`);
    throw new Error(`Service account token request failed for ${key.client_email}: ${detail}`);
  }
  return data.access_token;
}

/**
 * Service account key sources, in order: GSC_SERVICE_ACCOUNT_JSON (inline JSON),
 * GOOGLE_APPLICATION_CREDENTIALS (file path), <storage>/<site>/credentials/gsc-service-account.json.
 * Returns null when none is configured.
 */
export async function loadServiceAccountKey(
  storageRoot: string,
  siteId: string,
  env: NodeJS.ProcessEnv = process.env
): Promise<ServiceAccountKey | null> {
  const inline = env.GSC_SERVICE_ACCOUNT_JSON?.trim();
  if (inline) return parseServiceAccountKey(inline);

  const paths = [env.GOOGLE_APPLICATION_CREDENTIALS, resolve(storageRoot, siteId, 'credentials', 'gsc-service-account.json')];
  for (const path of paths) {
    if (!path) continue;
    try {
      return parseServiceAccountKey(await readFile(path, 'utf8'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
  }
  return null;
}

export type SearchAuthMethod = 'service-account' | 'oauth';

/** Prefer a service account (no expiry); fall back to the stored OAuth refresh token. */
export async function resolveSearchAccessToken(
  storageRoot: string,
  siteId: string,
  env: NodeJS.ProcessEnv = process.env,
  fetchFn: typeof fetch = fetch
): Promise<{ accessToken: string; method: SearchAuthMethod }> {
  const key = await loadServiceAccountKey(storageRoot, siteId, env);
  if (key) return { accessToken: await getServiceAccountAccessToken(key, fetchFn), method: 'service-account' };

  const tokenManager = new TokenManager(new FileOAuthCredentialStore(storageRoot), {
    clientId: env.GOOGLE_CLIENT_ID ?? '',
    clientSecret: env.GOOGLE_CLIENT_SECRET ?? '',
  });
  return { accessToken: await tokenManager.getValidAccessToken(siteId), method: 'oauth' };
}
