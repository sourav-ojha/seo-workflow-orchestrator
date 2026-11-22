import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { OAuthCredentialStore, OAuthTokens } from './types.js';

export class FileOAuthCredentialStore implements OAuthCredentialStore {
  constructor(private readonly root: string) {}

  getCredentialPath(siteId: string): string {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(siteId)) throw new Error('Invalid site ID');
    return resolve(this.root, siteId, 'credentials', 'gsc-oauth.json');
  }

  async saveCredentials(siteId: string, tokens: OAuthTokens): Promise<void> {
    const path = this.getCredentialPath(siteId);
    await mkdir(dirname(path), { recursive: true });
    const tempFile = `${path}.${randomUUID()}.tmp`;
    const contents = JSON.stringify(tokens, null, 2) + '\n';
    await writeFile(tempFile, contents, { flag: 'wx', mode: 0o600 });
    await rename(tempFile, path);
  }

  async loadCredentials(siteId: string): Promise<OAuthTokens | null> {
    const path = this.getCredentialPath(siteId);
    try {
      const contents = await readFile(path, 'utf8');
      return JSON.parse(contents) as OAuthTokens;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return null;
      }
      throw error;
    }
  }

  async deleteCredentials(siteId: string): Promise<void> {
    const path = this.getCredentialPath(siteId);
    await rm(path, { force: true });
  }
}
