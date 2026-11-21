import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import { siteConfigSchema, type SiteConfig } from './schema.js';

export async function loadSiteConfig(siteId: string, directory = 'sites'): Promise<SiteConfig> {
  const base = resolve(directory);
  let files: string[];
  try { files = (await readdir(base)).filter((file) => /\.ya?ml$/i.test(file)); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('No sites configured. Run `seo init` first.');
    throw error;
  }
  for (const file of files) {
    const config = siteConfigSchema.parse(parse(await readFile(resolve(base, file), 'utf8')));
    if (config.site.id === siteId) return config;
  }
  throw new Error(`Unknown site: ${siteId}`);
}
