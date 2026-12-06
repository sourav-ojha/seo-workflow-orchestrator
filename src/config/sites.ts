import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import { siteConfigSchema, type SiteConfig } from './schema.js';

/** Directory holding site YAML files: --sites-dir / SEO_SITES_DIR, default ./sites. */
export function sitesDirectory(): string {
  return resolve(process.env.SEO_SITES_DIR || 'sites');
}

export async function loadSiteConfig(siteId: string, directory = sitesDirectory()): Promise<SiteConfig> {
  const base = resolve(directory);
  let files: string[];
  try { files = (await readdir(base)).filter((file) => /\.ya?ml$/i.test(file)); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('No sites configured. Run `seo init` first.');
    throw error;
  }
  for (const file of files) {
    const config = siteConfigSchema.parse(parse(await readFile(resolve(base, file), 'utf8')));
    if (config.site.id !== siteId) continue;
    // --data-dir / SEO_DATA_DIR relocates all run output (e.g. into a site repo or CI workspace).
    return process.env.SEO_DATA_DIR ? { ...config, storage: { ...config.storage, path: process.env.SEO_DATA_DIR } } : config;
  }
  throw new Error(`Unknown site: ${siteId}`);
}
