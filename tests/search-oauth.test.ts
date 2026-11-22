import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { redactTokens } from '../src/search/credentials/redact.js';
import { FileOAuthCredentialStore } from '../src/search/credentials/file-store.js';
import {
  createOAuthAuthorizationUrl,
  processOAuthCallback,
  handleOAuthCallbackServer,
  getRevocationInstructions,
} from '../src/search/credentials/oauth-flow.js';
import { TokenManager } from '../src/search/credentials/token-manager.js';
import { validatePropertyFormat, verifyPropertyAccess } from '../src/search/credentials/property-validator.js';

const tempDirs: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('Search Console OAuth & Credentials', () => {
  describe('Token redaction', () => {
    it('redacts sensitive token keys in structured objects', () => {
      const sensitive = {
        access_token: 'ya29.a0AfH6SMD-fake-access-token-1234567890',
        refresh_token: '1//0gFakeRefreshToken-abcde12345',
        client_secret: 'GOCSPX-fakeClientSecret98765',
        client_id: '12345-my-client.apps.googleusercontent.com',
        scope: 'https://www.googleapis.com/auth/webmasters.readonly',
      };
      const redacted = redactTokens(sensitive);
      expect(redacted.access_token).toBe('[REDACTED]');
      expect(redacted.refresh_token).toBe('[REDACTED]');
      expect(redacted.client_secret).toBe('[REDACTED]');
      expect(redacted.client_id).toBe('12345-my-client.apps.googleusercontent.com');
      expect(redacted.scope).toBe('https://www.googleapis.com/auth/webmasters.readonly');
    });

    it('redacts tokens and secrets in log and error text strings', () => {
      const text = 'Failed at url: https://oauth2.googleapis.com/token?client_secret=secret123&code=4/0Abc with Authorization: Bearer ya29.a0FakeAccessToken123';
      const clean = redactTokens(text);
      expect(clean).not.toContain('secret123');
      expect(clean).not.toContain('ya29.a0FakeAccessToken123');
      expect(clean).toContain('[REDACTED]');
    });
  });

  describe('Secure file credential store', () => {
    it('saves credentials with restricted file permissions and loads them back', async () => {
      const root = await mkdtemp(join(tmpdir(), 'seo-cred-'));
      tempDirs.push(root);
      const store = new FileOAuthCredentialStore(root);

      const tokens = {
        accessToken: 'ya29.test-access',
        refreshToken: '1//test-refresh',
        expiresAt: Date.now() + 3600 * 1000,
        scope: 'https://www.googleapis.com/auth/webmasters.readonly',
        tokenType: 'Bearer',
      };

      await store.saveCredentials('sizetune', tokens);
      const loaded = await store.loadCredentials('sizetune');
      expect(loaded).toEqual(tokens);

      const filePath = store.getCredentialPath('sizetune');
      const fileStat = await stat(filePath);
      // Mode 0o600: user read/write only
      expect(fileStat.mode & 0o777).toBe(0o600);
    });

    it('returns null when credentials do not exist', async () => {
      const root = await mkdtemp(join(tmpdir(), 'seo-cred-'));
      tempDirs.push(root);
      const store = new FileOAuthCredentialStore(root);
      const loaded = await store.loadCredentials('nonexistent');
      expect(loaded).toBeNull();
    });
  });

  describe('OAuth flow & state validation', () => {
    it('generates an authorization URL restricted to the webmasters.readonly scope', () => {
      const { url, state } = createOAuthAuthorizationUrl({
        clientId: 'test-client-id.apps.googleusercontent.com',
        redirectUri: 'http://127.0.0.1:8989/oauth/callback',
      });

      const parsed = new URL(url);
      expect(parsed.origin).toBe('https://accounts.google.com');
      expect(parsed.pathname).toBe('/o/oauth2/v2/auth');
      expect(parsed.searchParams.get('client_id')).toBe('test-client-id.apps.googleusercontent.com');
      expect(parsed.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:8989/oauth/callback');
      expect(parsed.searchParams.get('response_type')).toBe('code');
      expect(parsed.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/webmasters.readonly');
      expect(parsed.searchParams.get('access_type')).toBe('offline');
      expect(parsed.searchParams.get('prompt')).toBe('consent');
      expect(parsed.searchParams.get('state')).toBe(state);
      expect(state.length).toBeGreaterThanOrEqual(32);
    });

    it('rejects callback with invalid or mismatched state parameter', async () => {
      await expect(
        processOAuthCallback('http://127.0.0.1:8989/oauth/callback?code=mock_code&state=wrong-state', {
          expectedState: 'valid-expected-state-value-1234567890',
        })
      ).rejects.toThrow(/state validation failed/i);
    });

    it('accepts callback with matching state and exchanges code for tokens', async () => {
      const expectedState = 'correct-state-token-1234567890';
      const result = await processOAuthCallback(
        `http://127.0.0.1:8989/oauth/callback?code=test-auth-code&state=${expectedState}`,
        {
          expectedState,
          exchangeCode: async (code) => {
            expect(code).toBe('test-auth-code');
            return {
              accessToken: 'mock-access-token',
              refreshToken: 'mock-refresh-token',
              expiresAt: Date.now() + 3600000,
              scope: 'https://www.googleapis.com/auth/webmasters.readonly',
              tokenType: 'Bearer',
            };
          },
        }
      );

      expect(result.accessToken).toBe('mock-access-token');
      expect(result.refreshToken).toBe('mock-refresh-token');
    });

    it('includes revocation instructions referencing Google Account permissions', () => {
      const instructions = getRevocationInstructions();
      expect(instructions).toContain('https://myaccount.google.com/permissions');
    });

    it('rejects with timeout error when authorization callback times out', async () => {
      const serverHandle = handleOAuthCallbackServer({
        expectedState: 'test-timeout-state',
        timeoutMs: 50,
      });
      await expect(serverHandle.result).rejects.toThrow(/timed out/i);
    });
  });

  describe('TokenManager lifecycle', () => {
    it('returns existing access token if still valid', async () => {
      const root = await mkdtemp(join(tmpdir(), 'seo-tm-'));
      tempDirs.push(root);
      const store = new FileOAuthCredentialStore(root);
      await store.saveCredentials('sizetune', {
        accessToken: 'active-token',
        refreshToken: 'refresh-token',
        expiresAt: Date.now() + 600000,
        scope: 'https://www.googleapis.com/auth/webmasters.readonly',
        tokenType: 'Bearer',
      });

      const manager = new TokenManager(store, { clientId: 'client', clientSecret: 'secret' });
      const token = await manager.getValidAccessToken('sizetune');
      expect(token).toBe('active-token');
    });

    it('refreshes expired access token using refresh token', async () => {
      const root = await mkdtemp(join(tmpdir(), 'seo-tm-'));
      tempDirs.push(root);
      const store = new FileOAuthCredentialStore(root);
      await store.saveCredentials('sizetune', {
        accessToken: 'expired-token',
        refreshToken: 'refresh-token-valid',
        expiresAt: Date.now() - 1000,
        scope: 'https://www.googleapis.com/auth/webmasters.readonly',
        tokenType: 'Bearer',
      });

      const refreshMock = vi.fn().mockResolvedValue({
        accessToken: 'new-refreshed-token',
        expiresAt: Date.now() + 3600000,
      });

      const manager = new TokenManager(store, { clientId: 'client', clientSecret: 'secret' }, refreshMock);
      const token = await manager.getValidAccessToken('sizetune');
      expect(token).toBe('new-refreshed-token');
      expect(refreshMock).toHaveBeenCalledWith('refresh-token-valid');

      // Stored credentials should have been updated with new access token
      const reloaded = await store.loadCredentials('sizetune');
      expect(reloaded?.accessToken).toBe('new-refreshed-token');
    });

    it('throws clear error when credentials are missing', async () => {
      const root = await mkdtemp(join(tmpdir(), 'seo-tm-'));
      tempDirs.push(root);
      const store = new FileOAuthCredentialStore(root);
      const manager = new TokenManager(store, { clientId: 'client', clientSecret: 'secret' });

      await expect(manager.getValidAccessToken('sizetune')).rejects.toThrow(
        /No Google Search Console credentials found for site 'sizetune'/
      );
    });

    it('handles revoked or expired refresh token with actionable re-auth message', async () => {
      const root = await mkdtemp(join(tmpdir(), 'seo-tm-'));
      tempDirs.push(root);
      const store = new FileOAuthCredentialStore(root);
      await store.saveCredentials('sizetune', {
        accessToken: 'expired-token',
        refreshToken: 'revoked-token',
        expiresAt: Date.now() - 1000,
        scope: 'https://www.googleapis.com/auth/webmasters.readonly',
        tokenType: 'Bearer',
      });

      const refreshMock = vi.fn().mockRejectedValue(new Error('invalid_grant: Token has been expired or revoked'));
      const manager = new TokenManager(store, { clientId: 'client', clientSecret: 'secret' }, refreshMock);

      await expect(manager.getValidAccessToken('sizetune')).rejects.toThrow(
        /Google Search Console credentials for 'sizetune' have been revoked or expired/
      );
    });
  });

  describe('Property validation', () => {
    it('validates property formats for sc-domain and URL-prefix', () => {
      expect(validatePropertyFormat('sc-domain:sizetune.com').valid).toBe(true);
      expect(validatePropertyFormat('https://sizetune.com/').valid).toBe(true);
      expect(validatePropertyFormat('http://sizetune.com/').valid).toBe(true);
      expect(validatePropertyFormat('sizetune.com').valid).toBe(false);
      expect(validatePropertyFormat('invalid-property').valid).toBe(false);
    });

    it('verifies property access against Search Console sites API', async () => {
      const fetchSitesMock = vi.fn().mockResolvedValue([
        { siteUrl: 'sc-domain:sizetune.com', permissionLevel: 'siteRestrictedUser' },
        { siteUrl: 'https://other-site.com/', permissionLevel: 'siteOwner' },
      ]);

      const verified = await verifyPropertyAccess('sc-domain:sizetune.com', 'test-token', fetchSitesMock);
      expect(verified.accessible).toBe(true);
      expect(verified.permissionLevel).toBe('siteRestrictedUser');

      const missing = await verifyPropertyAccess('sc-domain:unknown.com', 'test-token', fetchSitesMock);
      expect(missing.accessible).toBe(false);
    });
  });
});
