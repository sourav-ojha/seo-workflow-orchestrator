import { redactTokens } from './redact.js';
import { resolveSearchAccessToken, type SearchAuthMethod } from './service-account.js';

export interface SearchAccessReport {
  ok: boolean;
  method?: SearchAuthMethod;
  property: string;
  permissionLevel?: string;
  visibleProperties: { siteUrl: string; permissionLevel?: string }[];
  /** Stage that failed: auth (no usable token), list (sites.list call), access (property not visible). */
  failedAt?: 'auth' | 'list' | 'access';
  message: string;
}

/**
 * Fast, read-only check: can we get a token, and does it see the configured property?
 * Uses sites.list (one cheap call, no Search Analytics quota).
 */
export async function checkSearchAccess(
  storageRoot: string,
  siteId: string,
  property: string,
  env: NodeJS.ProcessEnv = process.env,
  fetchFn: typeof fetch = fetch
): Promise<SearchAccessReport> {
  const base = { property, visibleProperties: [] as SearchAccessReport['visibleProperties'] };

  let accessToken: string;
  let method: SearchAuthMethod;
  try {
    ({ accessToken, method } = await resolveSearchAccessToken(storageRoot, siteId, env, fetchFn));
  } catch (error) {
    const msg = redactTokens(error instanceof Error ? error.message : String(error));
    return { ...base, ok: false, failedAt: 'auth', message: msg };
  }

  try {
    const response = await fetchFn('https://www.googleapis.com/webmasters/v3/sites', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!response.ok) {
      return {
        ...base,
        ok: false,
        method,
        failedAt: 'list',
        message: `Search Console sites.list failed: ${response.status} ${response.statusText}. Is the Search Console API enabled in the key's Google Cloud project?`,
      };
    }
    const data = (await response.json()) as { siteEntry?: { siteUrl: string; permissionLevel?: string }[] };
    const visibleProperties = (data.siteEntry ?? []).map((s) => ({ siteUrl: s.siteUrl, permissionLevel: s.permissionLevel }));
    const match = visibleProperties.find((s) => s.siteUrl === property);
    if (!match || match.permissionLevel === 'siteUnverifiedUser') {
      const seen = visibleProperties.length
        ? `It can see: ${visibleProperties.map((s) => s.siteUrl).join(', ')}.`
        : 'It cannot see any properties yet (the account has not been granted access, or access has not propagated).';
      return {
        ...base,
        visibleProperties,
        ok: false,
        method,
        failedAt: 'access',
        message: `Authenticated via ${method}, but property '${property}' is not accessible. ${seen}`,
      };
    }
    return {
      ...base,
      visibleProperties,
      ok: true,
      method,
      permissionLevel: match.permissionLevel,
      message: `Authenticated via ${method}; property '${property}' is accessible (${match.permissionLevel ?? 'authorized'}).`,
    };
  } catch (error) {
    const msg = redactTokens(error instanceof Error ? error.message : String(error));
    return { ...base, ok: false, method, failedAt: 'list', message: `Search Console request failed: ${msg}` };
  }
}
