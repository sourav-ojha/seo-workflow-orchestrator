export interface PropertyValidationResult {
  valid: boolean;
  type?: 'domain' | 'urlPrefix';
  error?: string;
}

export function validatePropertyFormat(property: string): PropertyValidationResult {
  if (property.startsWith('sc-domain:')) {
    const domain = property.slice('sc-domain:'.length);
    if (!domain || !domain.includes('.') || domain.includes('/') || domain.includes(':')) {
      return { valid: false, error: 'Domain property must have valid domain name after sc-domain:' };
    }
    return { valid: true, type: 'domain' };
  }

  try {
    const url = new URL(property);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      return { valid: false, error: 'URL-prefix property must use http or https protocol' };
    }
    if (!property.endsWith('/')) {
      return { valid: false, error: 'URL-prefix property must end with a trailing slash /' };
    }
    return { valid: true, type: 'urlPrefix' };
  } catch {
    return {
      valid: false,
      error: 'Invalid Search Console property format. Must be sc-domain:<domain> or URL-prefix (e.g. https://example.com/)',
    };
  }
}

export interface GscSiteItem {
  siteUrl: string;
  permissionLevel?: string;
}

export async function verifyPropertyAccess(
  property: string,
  accessToken: string,
  fetchSitesFn?: (token: string) => Promise<GscSiteItem[]>
): Promise<{ accessible: boolean; permissionLevel?: string; error?: string }> {
  try {
    const fetchSites =
      fetchSitesFn ??
      (async (token: string) => {
        const response = await fetch('https://www.googleapis.com/webmasters/v3/sites', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!response.ok) {
          throw new Error(`Failed to list GSC sites: ${response.status} ${response.statusText}`);
        }
        const data = (await response.json()) as { siteEntry?: GscSiteItem[] };
        return data.siteEntry ?? [];
      });

    const sites = await fetchSites(accessToken);
    const match = sites.find((s) => s.siteUrl === property);
    if (!match) {
      return {
        accessible: false,
        error: `Property '${property}' was not found in accessible Google Search Console sites. Available sites: ${sites.map((s) => s.siteUrl).join(', ') || 'none'}`,
      };
    }

    return {
      accessible: true,
      permissionLevel: match.permissionLevel,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { accessible: false, error: message };
  }
}
