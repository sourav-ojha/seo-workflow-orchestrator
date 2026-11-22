import { createServer, type Server } from 'node:http';
import { randomBytes } from 'node:crypto';
import type { OAuthTokens } from './types.js';

export const GSC_READONLY_SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';

export function createOAuthAuthorizationUrl(options: {
  clientId: string;
  redirectUri: string;
  state?: string;
}): { url: string; state: string } {
  const state = options.state ?? randomBytes(24).toString('hex');
  const params = new URLSearchParams({
    client_id: options.clientId,
    redirect_uri: options.redirectUri,
    response_type: 'code',
    scope: GSC_READONLY_SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    state,
  });

  return {
    url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
    state,
  };
}

export function getRevocationInstructions(): string {
  return [
    'To revoke Search Console access for this application at any time:',
    '1. Open Google Account Security: https://myaccount.google.com/permissions',
    '2. Find this application under "Third-party apps with account access"',
    '3. Click "Remove Access"',
    '4. Delete local tokens with: seo auth gsc <site> --revoke',
  ].join('\n');
}

export interface CallbackServerOptions {
  expectedState: string;
  port?: number;
  timeoutMs?: number;
  exchangeCode?: (code: string) => Promise<OAuthTokens>;
}

export async function processOAuthCallback(
  requestUrl: string,
  options: {
    expectedState: string;
    exchangeCode?: (code: string) => Promise<OAuthTokens>;
  }
): Promise<OAuthTokens> {
  const parsedUrl = new URL(requestUrl, 'http://127.0.0.1');
  if (parsedUrl.pathname !== '/oauth/callback') {
    throw new Error(`Invalid callback path: ${parsedUrl.pathname}`);
  }

  const state = parsedUrl.searchParams.get('state');
  const code = parsedUrl.searchParams.get('code');
  const error = parsedUrl.searchParams.get('error');

  if (error) {
    throw new Error(`OAuth callback returned error: ${error}`);
  }

  if (!state || state !== options.expectedState) {
    throw new Error('OAuth state validation failed: state does not match expected state');
  }

  if (!code) {
    throw new Error('Missing authorization code in callback');
  }

  if (!options.exchangeCode) {
    throw new Error('No exchangeCode function provided');
  }

  return options.exchangeCode(code);
}

export interface CallbackServerHandle {
  ready: Promise<{ port: number }>;
  result: Promise<OAuthTokens>;
  close: () => Promise<void>;
}

export function handleOAuthCallbackServer(options: CallbackServerOptions): CallbackServerHandle {
  let server: Server;
  let timer: NodeJS.Timeout | undefined;

  let resolveReady: (value: { port: number }) => void;
  let rejectReady: (reason?: unknown) => void;
  const ready = new Promise<{ port: number }>((res, rej) => {
    resolveReady = res;
    rejectReady = rej;
  });

  let resolveResult: (value: OAuthTokens) => void;
  let rejectResult: (reason?: unknown) => void;
  const result = new Promise<OAuthTokens>((res, rej) => {
    resolveResult = (val) => {
      if (timer) clearTimeout(timer);
      res(val);
    };
    rejectResult = (reason) => {
      if (timer) clearTimeout(timer);
      rej(reason);
    };
  });

  const timeoutMs = options.timeoutMs ?? 120000;
  if (timeoutMs > 0) {
    timer = setTimeout(() => {
      server.close();
      rejectResult(new Error(`OAuth callback server timed out after ${timeoutMs}ms waiting for user authorization`));
    }, timeoutMs);
  }

  server = createServer(async (req, res) => {
    try {
      const fullUrl = req.url ?? '/';
      const parsedUrl = new URL(fullUrl, `http://${req.headers.host ?? '127.0.0.1'}`);
      if (parsedUrl.pathname !== '/oauth/callback') {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not Found');
        return;
      }

      const tokens = await processOAuthCallback(fullUrl, options);
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<h1>Authentication successful!</h1><p>You may close this tab and return to the terminal.</p>');
      server.close();
      resolveResult(tokens);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.writeHead(400, { 'Content-Type': 'text/html' });
      res.end(`<h1>Authentication failed</h1><p>${message}</p>`);
      server.close();
      rejectResult(err);
    }
  });

  server.listen(options.port ?? 0, '127.0.0.1', () => {
    const address = server.address();
    if (address && typeof address === 'object') {
      resolveReady({ port: address.port });
    } else {
      rejectReady(new Error('Failed to obtain server address'));
    }
  });

  server.on('error', (err) => {
    rejectReady(err);
    rejectResult(err);
  });

  const close = async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };

  return { ready, result, close };
}

export async function exchangeAuthCode(
  code: string,
  clientId: string,
  clientSecret: string,
  redirectUri: string
): Promise<OAuthTokens> {
  const params = new URLSearchParams({
    code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  });

  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  });

  const data = (await response.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    token_type?: string;
    error?: string;
    error_description?: string;
  };

  if (!response.ok || !data.access_token) {
    throw new Error(`Token exchange failed: ${data.error ?? response.statusText} - ${data.error_description ?? ''}`);
  }

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: data.expires_in ? Date.now() + data.expires_in * 1000 : undefined,
    scope: data.scope,
    tokenType: data.token_type ?? 'Bearer',
  };
}
