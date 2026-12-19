import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { checkSearchAccess } from '../src/search/credentials/access-check.js';

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const env = {
  GSC_SERVICE_ACCOUNT_JSON: JSON.stringify({ type: 'service_account', client_email: 'sa@p.iam.gserviceaccount.com', private_key: privateKey }),
};

function fetchWith(sites: unknown, sitesStatus = 200): typeof fetch {
  return vi.fn(async (url: string | URL | Request) => {
    if (String(url).includes('oauth2.googleapis.com')) {
      return new Response(JSON.stringify({ access_token: 'ya29.t' }), { status: 200 });
    }
    return new Response(JSON.stringify(sites), { status: sitesStatus });
  }) as unknown as typeof fetch;
}

describe('checkSearchAccess', () => {
  it('passes when the property is visible', async () => {
    const r = await checkSearchAccess('/nope', 's', 'sc-domain:a.com', env, fetchWith({ siteEntry: [{ siteUrl: 'sc-domain:a.com', permissionLevel: 'siteOwner' }] }));
    expect(r).toMatchObject({ ok: true, method: 'service-account', permissionLevel: 'siteOwner' });
  });

  it('fails at access and lists what it can see when the property is missing', async () => {
    const r = await checkSearchAccess('/nope', 's', 'sc-domain:a.com', env, fetchWith({ siteEntry: [{ siteUrl: 'https://other.com/' }] }));
    expect(r.ok).toBe(false);
    expect(r.failedAt).toBe('access');
    expect(r.message).toContain('https://other.com/');
  });

  it('explains the not-yet-propagated case when nothing is visible', async () => {
    const r = await checkSearchAccess('/nope', 's', 'sc-domain:a.com', env, fetchWith({}));
    expect(r.failedAt).toBe('access');
    expect(r.message).toContain('cannot see any properties');
  });

  it('fails at list on API errors and at auth with no credentials', async () => {
    const list = await checkSearchAccess('/nope', 's', 'sc-domain:a.com', env, fetchWith({}, 403));
    expect(list.failedAt).toBe('list');
    const auth = await checkSearchAccess('/nope', 's', 'sc-domain:a.com', {}, fetchWith({}));
    expect(auth.failedAt).toBe('auth');
  });
});
