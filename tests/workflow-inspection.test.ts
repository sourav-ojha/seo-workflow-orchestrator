import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runAuditWorkflow } from '../src/workflow/runner.js';
import { SiteOneAdapter } from '../src/technical/siteone-adapter.js';
import * as inspector from '../src/architecture/page-inspector.js';
import type { SiteConfig } from '../src/config/schema.js';
import type { TechnicalFinding } from '../src/technical/siteone-normalizer.js';

const tempDirs: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function site(root: string): SiteConfig {
  return {
    version: 1,
    site: { id: 'sizetune', name: 'SizeTune', domain: 'https://sizetune.com' },
    discovery: { sitemap: { enabled: false, urls: [] }, include: [], exclude: [], maxPages: 10 },
    integrations: { siteone: { enabled: true }, unlighthouse: { enabled: false, strategy: ['mobile'] }, searchConsole: { enabled: false, dataState: 'final' } },
    audits: { technical: true, performance: false, searchPerformance: false },
    storage: { type: 'local', path: root },
  };
}

const inspectionFinding: TechnicalFinding = {
  schemaVersion: 1,
  id: 'insp-1',
  identity: { siteId: 'sizetune', ruleId: 'seo.og_image_missing', target: 'https://sizetune.com/' },
  siteId: 'sizetune',
  ruleId: 'seo.og_image_missing',
  title: 'Missing og:image',
  severity: 'info',
  status: 'new',
  source: { tool: 'siteone-crawler', findingId: 'og' },
  url: 'https://sizetune.com/',
  evidence: {},
  rawEvidenceRef: 'inline',
};

function mockSiteOne() {
  vi.spyOn(SiteOneAdapter.prototype, 'run').mockImplementation(async (options) => ({
    version: '9.1.0',
    report: { crawler: {}, results: [], summary: { items: [] }, tables: {} },
    rawReportPath: join(options.outputDir, 'raw', 'siteone.json'),
  }));
}

describe('workflow page inspection integration', () => {
  it('keeps inspection findings unique and open across consecutive runs', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seo-insp-'));
    tempDirs.push(root);
    mockSiteOne();
    vi.spyOn(inspector, 'inspectPagesArchitectureAndSchemas').mockResolvedValue({
      linkGraph: { totalPages: 1, orphanPages: [], maxClickDepth: 0, nodes: {} },
      schemas: [],
    pages: [],
      findings: [inspectionFinding],
      unreachable: [],
    });
    const runners = { discoveryFn: async () => ['https://sizetune.com/'] };

    await runAuditWorkflow(site(root), runners);
    await runAuditWorkflow(site(root), runners);

    const stored = JSON.parse(await readFile(join(root, 'sizetune', 'findings.json'), 'utf8')) as TechnicalFinding[];
    const ids = stored.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(stored.find((f) => f.id === 'insp-1')?.status).toBe('open');
  });

  it('marks the run partial and records an architecture step when pages are unreachable', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seo-insp-'));
    tempDirs.push(root);
    mockSiteOne();
    vi.spyOn(inspector, 'inspectPagesArchitectureAndSchemas').mockResolvedValue({
      linkGraph: { totalPages: 1, orphanPages: [], maxClickDepth: 0, nodes: {} },
      schemas: [],
    pages: [],
      findings: [],
      unreachable: [{ url: 'https://sizetune.com/', reason: 'timeout' }],
    });

    const result = await runAuditWorkflow(site(root), { discoveryFn: async () => ['https://sizetune.com/'] });

    expect(result.status).toBe('partial');
    expect(result.incompleteDomains).toContain('architecture');
    const manifest = JSON.parse(await readFile(join(result.runPath, 'manifest.json'), 'utf8')) as { steps: { name: string; status: string }[] };
    expect(manifest.steps.find((s) => s.name === 'architecture')?.status).toBe('partial');
  });

  it('skips page inspection when technical audits are disabled', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seo-insp-'));
    tempDirs.push(root);
    const spy = vi.spyOn(inspector, 'inspectPagesArchitectureAndSchemas');
    const config = { ...site(root), audits: { technical: false, performance: false, searchPerformance: false } };

    const result = await runAuditWorkflow(config, { discoveryFn: async () => ['https://sizetune.com/'] });

    expect(spy).not.toHaveBeenCalled();
    expect(result.status).toBe('complete');
  });
});
