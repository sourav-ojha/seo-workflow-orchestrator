import { chmod, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { siteConfigSchema } from '../src/config/schema.js';
import { runTechnicalAudit } from '../src/technical/audit.js';

const roots: string[] = [];
const oldBinary = process.env.SITEONE_CRAWLER_BIN;
afterEach(async () => {
  vi.unstubAllGlobals();
  if (oldBinary === undefined) delete process.env.SITEONE_CRAWLER_BIN;
  else process.env.SITEONE_CRAWLER_BIN = oldBinary;
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('technical audit lifecycle scope', () => {
  it('resolves absent page findings only for audited URLs and site-wide findings only for complete sitemap scope', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seo-audit-scope-'));
    roots.push(root);
    const siteId = 'scope-test';
    await mkdir(join(root, siteId), { recursive: true });
    const previous = [
      { schemaVersion: 1, id: 'other-page', identity: { siteId: 'https://example.test', ruleId: 'seo.title_missing', target: 'https://example.test/other' }, siteId: 'https://example.test', ruleId: 'seo.title_missing', title: 'Missing title', severity: 'warning', status: 'open', source: { tool: 'siteone-crawler', findingId: 'seo-title-missing' }, url: 'https://example.test/other', evidence: {}, rawEvidenceRef: 'runs/old/raw/siteone.json' },
      { schemaVersion: 1, id: 'sitewide', identity: { siteId: 'https://example.test', ruleId: 'security.tls_unsafe_protocol', target: 'https://example.test' }, siteId: 'https://example.test', ruleId: 'security.tls_unsafe_protocol', title: 'Unsafe TLS', severity: 'critical', status: 'open', source: { tool: 'siteone-crawler', findingId: 'ssl-protocol-unsafe' }, evidence: {}, rawEvidenceRef: 'runs/old/raw/siteone.json' },
    ];
    await writeFile(join(root, siteId, 'findings.json'), JSON.stringify(previous));
    const binary = join(root, 'fake-siteone');
    await writeFile(binary, `#!/usr/bin/env node\nif (process.argv.includes('--version')) { console.log('SiteOne 9.1'); } else { const out = process.argv.find((arg) => arg.startsWith('--output-json-file=')).split('=')[1]; require('fs').writeFileSync(out, JSON.stringify({ crawler: { version: '9.1' }, results: [{ url: 'https://example.test/a', status: '200' }], summary: { items: [] }, tables: {} })); }\n`);
    await chmod(binary, 0o700);
    process.env.SITEONE_CRAWLER_BIN = binary;
    vi.stubGlobal('fetch', async () => new Response('<urlset><url><loc>https://example.test/a</loc></url></urlset>', { status: 200 }));
    const site = siteConfigSchema.parse({
      version: 1,
      site: { id: siteId, name: 'Scope test', domain: 'https://example.test/' },
      discovery: { sitemap: { enabled: true, urls: ['https://example.test/sitemap.xml'] }, maxPages: 5 },
      storage: { type: 'local', path: root },
    });
    const result = await runTechnicalAudit(site);
    expect(result.status).toBe('complete');
    const index = JSON.parse(await readFile(join(root, siteId, 'findings.json'), 'utf8'));
    expect(index.find((item: { id: string }) => item.id === 'other-page').status).toBe('open');
    expect(index.find((item: { id: string }) => item.id === 'sitewide').status).toBe('resolved');
  });
});
