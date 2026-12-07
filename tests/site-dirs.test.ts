import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { loadSiteConfig } from '../src/config/sites.js';
import { technicalAction } from '../src/reporting/consolidated-reports.js';

const roots: string[] = [];
afterEach(async () => {
  delete process.env.SEO_SITES_DIR;
  delete process.env.SEO_DATA_DIR;
  await Promise.all(roots.splice(0).map((r) => rm(r, { recursive: true, force: true })));
});

describe('sites and data directory overrides', () => {
  it('reads site config from SEO_SITES_DIR and relocates storage with SEO_DATA_DIR', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seo-dirs-'));
    roots.push(root);
    await mkdir(join(root, 'cfg'));
    await writeFile(join(root, 'cfg', 'x.yaml'), stringify({ version: 1, site: { id: 'x', name: 'X', domain: 'https://x.test' }, discovery: { sitemap: { enabled: false, urls: [] }, maxPages: 5 }, storage: { type: 'local', path: '.seo-data' } }));
    process.env.SEO_SITES_DIR = join(root, 'cfg');
    expect((await loadSiteConfig('x')).storage.path).toBe('.seo-data');
    process.env.SEO_DATA_DIR = join(root, 'out');
    expect((await loadSiteConfig('x')).storage.path).toBe(join(root, 'out'));
  });
});

describe('technical action text', () => {
  it('gives rule-specific advice and falls back to the rule id for unknown rules', () => {
    expect(technicalAction('http.temporary_redirect', 'r')).toContain('301');
    expect(technicalAction('unknown.rule', 'ref')).toContain('unknown.rule');
  });
});
