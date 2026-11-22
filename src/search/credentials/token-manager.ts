import type { OAuthClientConfig, OAuthCredentialStore, OAuthTokens } from './types.js';
import { redactTokens } from './redact.js';

export type RefreshTokenFn = (refreshToken: string) => Promise<{ accessToken: string; expiresAt?: number }>;

export class TokenManager {
  constructor(
    private readonly store: OAuthCredentialStore,
    private readonly clientConfig: OAuthClientConfig,
    private readonly refreshFn?: RefreshTokenFn
  ) {}

  async getValidAccessToken(siteId: string): Promise<string> {
    const tokens = await this.store.loadCredentials(siteId);
    if (!tokens || !tokens.accessToken) {
      throw new Error(
        `No Google Search Console credentials found for site '${siteId}'. Run 'seo auth gsc ${siteId}' to authenticate.`
      );
    }

    const expiresAt = tokens.expiresAt;
    const isExpired = expiresAt !== undefined && Date.now() >= expiresAt - 60000;

    if (!isExpired) {
      return tokens.accessToken;
    }

    if (!tokens.refreshToken) {
      throw new Error(
        `Google Search Console access token for '${siteId}' is expired and no refresh token is stored. Run 'seo auth gsc ${siteId}' to re-authenticate.`
      );
    }

    try {
      const refreshed = this.refreshFn
        ? await this.refreshFn(tokens.refreshToken)
        : await this.performTokenRefresh(tokens.refreshToken);

      const updatedTokens: OAuthTokens = {
        ...tokens,
        accessToken: refreshed.accessToken,
        expiresAt: refreshed.expiresAt,
      };

      await this.store.saveCredentials(siteId, updatedTokens);
      return updatedTokens.accessToken;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const cleanMessage = redactTokens(message);
      if (/invalid_grant|revoked|expired/i.test(cleanMessage)) {
        throw new Error(
          `Google Search Console credentials for '${siteId}' have been revoked or expired. Please re-authenticate using 'seo auth gsc ${siteId}'.`
        );
      }
      throw new Error(`Failed to refresh Google Search Console credentials for '${siteId}': ${cleanMessage}`);
    }
  }

  private async performTokenRefresh(refreshToken: string): Promise<{ accessToken: string; expiresAt?: number }> {
    const params = new URLSearchParams({
      client_id: this.clientConfig.clientId,
      client_secret: this.clientConfig.clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    });

    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });

    const data = (await response.json()) as {
      access_token?: string;
      expires_in?: number;
      error?: string;
      error_description?: string;
    };

    if (!response.ok || !data.access_token) {
      throw new Error(`${data.error ?? response.statusText}: ${data.error_description ?? ''}`);
    }

    return {
      accessToken: data.access_token,
      expiresAt: data.expires_in ? Date.now() + data.expires_in * 1000 : undefined,
    };
  }
}
