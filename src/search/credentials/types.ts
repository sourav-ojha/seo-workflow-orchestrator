export interface OAuthTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  scope?: string;
  tokenType?: string;
}

export interface OAuthClientConfig {
  clientId: string;
  clientSecret: string;
  redirectUri?: string;
}

export interface OAuthCredentialStore {
  saveCredentials(siteId: string, tokens: OAuthTokens): Promise<void>;
  loadCredentials(siteId: string): Promise<OAuthTokens | null>;
  deleteCredentials(siteId: string): Promise<void>;
}
