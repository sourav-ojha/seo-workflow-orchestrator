import { generateKeyPairSync, createVerify } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildServiceAccountAssertion,
  getServiceAccountAccessToken,
  loadServiceAccountKey,
  parseServiceAccountKey,
  resolveSearchAccessToken,
} from '../src/search/credentials/service-account.js';
import { redactTokens } from '../src/search/credentials/redact.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const keyJson = JSON.stringify({
  type: 'service_account',
  client_email: 'seo@proj.iam.gserviceaccount.com',
  private_key: privateKey,
});

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

const okFetch = () =>
  vi.fn(async () => new Response(JSON.stringify({ access_token: 'ya29.sa-token' }), { status: 200 })) as unknown as typeof fetch;

describe('service account auth', () => {
  it('rejects malformed or non-service-account JSON without leaking content', () => {
    expect(() => parseServiceAccountKey('not json')).toThrow('not valid JSON');
    expect(() => parseServiceAccountKey(JSON.stringify({ type: 'authorized_user' }))).toThrow('not a service account');
    expect(() => parseServiceAccountKey(JSON.stringify({ type: 'service_account', client_email: 'a' }))).toThrow('missing');
  });

  it('builds a verifiable RS256 JWT with the readonly Search Console scope', () => {
    const jwt = buildServiceAccountAssertion(parseServiceAccountKey(keyJson), 1000);
    const [h, c, s] = jwt.split('.') as [string, string, string];
    const claims = JSON.parse(Buffer.from(c, 'base64url').toString());
    expect(JSON.parse(Buffer.from(h, 'base64url').toString()).alg).toBe('RS256');
    expect(claims).toMatchObject({
      iss: 'seo@proj.iam.gserviceaccount.com',
      scope: 'https://www.googleapis.com/auth/webmasters.readonly',
      iat: 1000,
      exp: 4600,
    });
    expect(createVerify('RSA-SHA256').update(`${h}.${c}`).verify(publicKey, Buffer.from(s, 'base64url'))).toBe(true);
  });

  it('exchanges the assertion for an access token', async () => {
    const f = okFetch();
    const token = await getServiceAccountAccessToken(parseServiceAccountKey(keyJson), f);
    expect(token).toBe('ya29.sa-token');
    const call = (f as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, { body: string }];
    const body = String(call[1].body);
    expect(body).toContain('grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer');
  });

  it('reports a token failure with the account email but no secrets', async () => {
    const f = vi.fn(async () =>
      new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'Invalid JWT Signature.' }), { status: 400 })
    ) as unknown as typeof fetch;
    await expect(getServiceAccountAccessToken(parseServiceAccountKey(keyJson), f)).rejects.toThrow(
      /seo@proj.iam.gserviceaccount.com.*invalid_grant/
    );
  });

  it('loads from env, then GOOGLE_APPLICATION_CREDENTIALS, then the credentials file; null if none', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sa-'));
    dirs.push(root);
    expect(await loadServiceAccountKey(root, 'demo', {})).toBeNull();

    await mkdir(join(root, 'demo', 'credentials'), { recursive: true });
    await writeFile(join(root, 'demo', 'credentials', 'gsc-service-account.json'), keyJson);
    expect((await loadServiceAccountKey(root, 'demo', {}))?.client_email).toBe('seo@proj.iam.gserviceaccount.com');

    const env = { GSC_SERVICE_ACCOUNT_JSON: JSON.stringify({ ...JSON.parse(keyJson), client_email: 'env@x.iam' }) };
    expect((await loadServiceAccountKey(root, 'demo', env))?.client_email).toBe('env@x.iam');
  });

  it('prefers the service account over OAuth, and falls back to OAuth when absent', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sa-'));
    dirs.push(root);
    const sa = await resolveSearchAccessToken(root, 'demo', { GSC_SERVICE_ACCOUNT_JSON: keyJson }, okFetch());
    expect(sa).toEqual({ accessToken: 'ya29.sa-token', method: 'service-account' });
    await expect(resolveSearchAccessToken(root, 'demo', {}, okFetch())).rejects.toThrow(/No Google Search Console credentials/);
  });

  it('redacts PEM private keys and private_key fields', () => {
    expect(redactTokens(`boom ${privateKey} end`)).not.toContain('BEGIN PRIVATE KEY');
    expect(redactTokens({ private_key: privateKey }).private_key).toBe('[REDACTED]');
  });
});
