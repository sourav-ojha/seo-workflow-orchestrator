import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runAuditWorkflow, type WorkflowReporter } from '../src/workflow/runner.js';
import { SiteOneAdapter } from '../src/technical/siteone-adapter.js';
import * as perfAdapter from '../src/technical/performance-adapter.js';
import * as inspector from '../src/architecture/page-inspector.js';
import type { SiteConfig } from '../src/config/schema.js';

const tempDirs: string[] = [];
beforeEach(() => {
  // Never hit the network from workflow unit tests.
  vi.spyOn(inspector, 'inspectPagesArchitectureAndSchemas').mockResolvedValue({
    linkGraph: { totalPages: 0, orphanPages: [], maxClickDepth: 0, nodes: {} },
    schemas: [],
    pages: [],
    findings: [],
    unreachable: [],
  });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function createMockSite(root: string, overrides: Partial<SiteConfig> = {}): SiteConfig {
  return {
    version: 1,
    site: { id: 'sizetune', name: 'SizeTune', domain: 'https://sizetune.com' },
    discovery: {
      sitemap: { enabled: false, urls: [] },
      include: [],
      exclude: [],
      maxPages: 10,
    },
    integrations: {
      siteone: { enabled: true },
      unlighthouse: { enabled: true, strategy: ['mobile'] },
      searchConsole: { enabled: true, property: 'sc-domain:sizetune.com', dataState: 'final' },
    },
    audits: {
      technical: true,
      performance: true,
      searchPerformance: true,
    },
    storage: { type: 'local', path: root },
    ...overrides,
  };
}

describe('Audit Workflow Orchestration', () => {
  it('executes sequential workflow: discover -> technical -> performance -> search -> normalize -> snapshot -> report', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seo-workflow-'));
    tempDirs.push(root);

    const site = createMockSite(root);

    // Provide mock implementations of step runners
    const mockDiscovery = vi.fn().mockResolvedValue(['https://sizetune.com/']);
    const mockTechnical = vi.fn().mockResolvedValue({
      status: 'complete',
      findings: [{ id: 'tech-1', ruleId: 'missing-meta', title: 'Missing Meta', severity: 'warning', status: 'new', rawEvidenceRef: 'siteone.json', evidence: {}, source: { tool: 'siteone', findingId: 'f1' } }],
    });
    const mockPerformance = vi.fn().mockResolvedValue({
      status: 'complete',
      metrics: [{ url: 'https://sizetune.com/', scores: { performance: 0.95 }, metrics: {} }],
    });
    const mockSearch = vi.fn().mockResolvedValue({
      status: 'complete',
      snapshot: {
        schemaVersion: 1,
        siteId: 'sizetune',
        property: 'sc-domain:sizetune.com',
        dateRange: { startDate: '2026-10-25', endDate: '2026-11-21' },
        byQuery: [],
        byPage: [],
        totals: { clicks: 10, impressions: 100, ctr: 0.1, averagePosition: 5.0 },
      },
      opportunities: [{ id: 'opp-1', ruleId: 'striking-distance', title: 'Striking distance', target: { query: 'kw' } }],
    });

    const result = await runAuditWorkflow(site, {
      discoveryFn: mockDiscovery,
      technicalFn: mockTechnical,
      performanceFn: mockPerformance,
      searchFn: mockSearch,
    });

    expect(result.status).toBe('complete');
    expect(result.runId).toBeDefined();

    // Verify manifest steps
    const manifestPath = join(result.runPath, 'manifest.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    expect(manifest.status).toBe('complete');
    const stepNames = manifest.steps.map((s: { name: string }) => s.name);
    expect(stepNames).toEqual(['discover', 'technical', 'architecture', 'performance', 'search', 'normalize', 'snapshot', 'report']);
    expect(manifest.steps.every((s: { status: string }) => s.status === 'complete')).toBe(true);

    // Verify persisted artifacts
    const inventory = JSON.parse(await readFile(join(result.runPath, 'inventory.json'), 'utf8'));
    expect(inventory).toHaveLength(1);

    const techFindings = JSON.parse(await readFile(join(result.runPath, 'technical-findings.json'), 'utf8'));
    expect(techFindings.findings).toHaveLength(1);

    const perfArtifact = JSON.parse(await readFile(join(result.runPath, 'performance.json'), 'utf8'));
    expect(perfArtifact.metrics).toHaveLength(1);

    const searchArtifact = JSON.parse(await readFile(join(result.runPath, 'search.json'), 'utf8'));
    expect(searchArtifact.totals.clicks).toBe(10);

    const oppArtifact = JSON.parse(await readFile(join(result.runPath, 'opportunities.json'), 'utf8'));
    expect(oppArtifact).toHaveLength(1);
  });

  it('handles optional integration failure: preserves completed results, marks manifest partial, and names incomplete domain', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seo-workflow-'));
    tempDirs.push(root);

    const site = createMockSite(root);

    const mockDiscovery = vi.fn().mockResolvedValue(['https://sizetune.com/']);
    const mockTechnical = vi.fn().mockResolvedValue({
      status: 'complete',
      findings: [{ id: 'tech-1', ruleId: 'missing-meta', title: 'Missing Meta', severity: 'warning', status: 'new', rawEvidenceRef: 'siteone.json', evidence: {}, source: { tool: 'siteone', findingId: 'f1' } }],
    });
    const mockPerformance = vi.fn().mockResolvedValue({
      status: 'complete',
      metrics: [{ url: 'https://sizetune.com/', scores: { performance: 0.95 }, metrics: {} }],
    });
    // Search Console integration fails with auth error
    const mockSearch = vi.fn().mockRejectedValue(new Error('Google Search Console authentication missing or expired'));

    const result = await runAuditWorkflow(site, {
      discoveryFn: mockDiscovery,
      technicalFn: mockTechnical,
      performanceFn: mockPerformance,
      searchFn: mockSearch,
    });

    // 1. Workflow result status must be partial
    expect(result.status).toBe('partial');
    expect(result.incompleteDomains).toContain('search');

    // 2. Completed results and reports must persist
    const manifest = JSON.parse(await readFile(join(result.runPath, 'manifest.json'), 'utf8'));
    expect(manifest.status).toBe('partial');

    const searchStep = manifest.steps.find((s: { name: string }) => s.name === 'search');
    expect(searchStep?.status).toBe('failed');
    expect(searchStep?.error).toContain('authentication missing or expired');

    // Technical and performance artifacts were completed and must be preserved
    const techFindings = JSON.parse(await readFile(join(result.runPath, 'technical-findings.json'), 'utf8'));
    expect(techFindings.findings).toHaveLength(1);

    const perfArtifact = JSON.parse(await readFile(join(result.runPath, 'performance.json'), 'utf8'));
    expect(perfArtifact.metrics).toHaveLength(1);

    // Consolidated reports must exist and explicitly name the incomplete domain
    const reportMd = await readFile(join(result.runPath, 'report.md'), 'utf8');
    expect(reportMd).toContain('Incomplete domain: search');
  });

  it('emits stage progress events through the reporter', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seo-workflow-'));
    tempDirs.push(root);

    const site = createMockSite(root);

    const mockDiscovery = vi.fn().mockResolvedValue(['https://sizetune.com/']);
    const mockTechnical = vi.fn().mockResolvedValue({
      status: 'complete',
      findings: [{ id: 'tech-1', ruleId: 'missing-meta', title: 'Missing Meta', severity: 'warning', status: 'new', rawEvidenceRef: 'siteone.json', evidence: {}, source: { tool: 'siteone', findingId: 'f1' } }],
    });
    const mockPerformance = vi.fn().mockResolvedValue({
      status: 'complete',
      metrics: [{ url: 'https://sizetune.com/', scores: { performance: 0.95 }, metrics: {} }],
    });
    const mockSearch = vi.fn().mockResolvedValue({
      status: 'complete',
      snapshot: {
        schemaVersion: 1,
        siteId: 'sizetune',
        property: 'sc-domain:sizetune.com',
        dateRange: { startDate: '2026-10-25', endDate: '2026-11-21' },
        byQuery: [],
        byPage: [],
        totals: { clicks: 10, impressions: 100, ctr: 0.1, averagePosition: 5.0 },
      },
      opportunities: [{ id: 'opp-1', ruleId: 'striking-distance', title: 'Striking distance', target: { query: 'kw' } }],
    });

    const events: string[] = [];
    const reporter: WorkflowReporter = {
      onProgress: (step, msg) => events.push(`${step}:${msg}`),
    };

    const result = await runAuditWorkflow(
      site,
      {
        discoveryFn: mockDiscovery,
        technicalFn: mockTechnical,
        performanceFn: mockPerformance,
        searchFn: mockSearch,
      },
      undefined,
      reporter
    );

    expect(result.status).toBe('complete');
    expect(events.some((e) => e.startsWith('discover:'))).toBe(true);
    expect(events.some((e) => e.startsWith('technical:'))).toBe(true);
    expect(events.some((e) => e.startsWith('performance:'))).toBe(true);
    expect(events.some((e) => e.startsWith('search:'))).toBe(true);
  });

  it('emits failure and skipped progress events when steps fail or are disabled', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seo-workflow-'));
    tempDirs.push(root);

    const site = createMockSite(root, {
      audits: { technical: false, performance: true, searchPerformance: true },
    });

    const mockDiscovery = vi.fn().mockResolvedValue(['https://sizetune.com/']);
    const mockPerformance = vi.fn().mockRejectedValue(new Error('Unlighthouse timeout'));
    const mockSearch = vi.fn().mockResolvedValue({
      status: 'complete',
      snapshot: {
        schemaVersion: 1,
        siteId: 'sizetune',
        property: 'sc-domain:sizetune.com',
        dateRange: { startDate: '2026-10-25', endDate: '2026-11-21' },
        byQuery: [],
        byPage: [],
        totals: { clicks: 10, impressions: 100, ctr: 0.1, averagePosition: 5.0 },
      },
      opportunities: [],
    });

    const events: string[] = [];
    const reporter: WorkflowReporter = {
      onProgress: (step, msg) => events.push(`${step}:${msg}`),
    };

    const result = await runAuditWorkflow(
      site,
      {
        discoveryFn: mockDiscovery,
        performanceFn: mockPerformance,
        searchFn: mockSearch,
      },
      undefined,
      reporter
    );

    expect(result.status).toBe('partial');
    expect(events.some((e) => e.startsWith('technical:Skipping'))).toBe(true);
    expect(events.some((e) => e.includes('Unlighthouse audit failed'))).toBe(true);
  });

  it('wires onLog callback to reporter from default tool adapters', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seo-workflow-'));
    tempDirs.push(root);

    const site = createMockSite(root, {
      audits: { technical: true, performance: true, searchPerformance: false },
    });

    const mockDiscovery = vi.fn().mockResolvedValue(['https://sizetune.com/']);
    vi.spyOn(SiteOneAdapter.prototype, 'run').mockImplementation(async (options) => {
      options.onLog?.('crawling url...');
      return {
        version: '9.1.0',
        report: { crawler: {}, results: [{ url: 'https://sizetune.com/' }], summary: { items: [] }, tables: {} },
        rawReportPath: join(options.outputDir, 'raw', 'siteone.json'),
      };
    });

    vi.spyOn(perfAdapter, 'runPerformanceAudit').mockImplementation(async (options) => {
      options.onLog?.('auditing performance route...');
      const rawDir = join(options.outputDir, 'raw', 'unlighthouse');
      await (await import('node:fs/promises')).mkdir(rawDir, { recursive: true });
      await (await import('node:fs/promises')).writeFile(join(rawDir, 'lighthouse.json'), JSON.stringify({ lighthouseVersion: '12.0.0', requestedUrl: options.urls[0], categories: {} }));
      return {
        strategy: 'mobile',
        requestedUrls: options.urls,
        sampleCount: 1,
        selectedSample: 'single',
        toolVersion: '0.20.0',
        configFingerprint: 'mock-fingerprint',
        rawDir,
        artifacts: ['lighthouse.json'],
      };
    });

    const logs: { source: string; chunk: string }[] = [];
    const reporter: WorkflowReporter = {
      onLog: (source, chunk) => logs.push({ source, chunk }),
    };

    const result = await runAuditWorkflow(
      site,
      {
        discoveryFn: mockDiscovery,
      },
      undefined,
      reporter
    );

    expect(result.status).toBe('complete');
    expect(logs).toEqual([
      { source: 'siteone', chunk: 'crawling url...' },
      { source: 'unlighthouse', chunk: 'auditing performance route...' },
    ]);
  });

  it('emits warning progress events when step finishes with partial status', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seo-workflow-'));
    tempDirs.push(root);

    const site = createMockSite(root, {
      audits: { technical: true, performance: true, searchPerformance: true },
    });

    const mockDiscovery = vi.fn().mockResolvedValue(['https://sizetune.com/']);
    const mockTechnical = vi.fn().mockResolvedValue({
      status: 'partial',
      findings: [{ id: 'tech-1', ruleId: 'missing-meta', title: 'Missing Meta', severity: 'warning', status: 'new', rawEvidenceRef: 'siteone.json', evidence: {}, source: { tool: 'siteone', findingId: 'f1' } }],
    });
    const mockPerformance = vi.fn().mockResolvedValue({
      status: 'partial',
      metrics: [{ url: 'https://sizetune.com/', scores: { performance: 0.95 }, metrics: {} }],
    });
    const mockSearch = vi.fn().mockResolvedValue({
      status: 'partial',
      snapshot: {
        schemaVersion: 1,
        siteId: 'sizetune',
        property: 'sc-domain:sizetune.com',
        dateRange: { startDate: '2026-10-25', endDate: '2026-11-21' },
        byQuery: [],
        byPage: [],
        totals: { clicks: 10, impressions: 100, ctr: 0.1, averagePosition: 5.0 },
      },
      opportunities: [],
    });

    const events: string[] = [];
    const reporter: WorkflowReporter = {
      onProgress: (step, msg) => events.push(`${step}:${msg}`),
    };

    const result = await runAuditWorkflow(
      site,
      {
        discoveryFn: mockDiscovery,
        technicalFn: mockTechnical,
        performanceFn: mockPerformance,
        searchFn: mockSearch,
      },
      undefined,
      reporter
    );

    expect(result.status).toBe('partial');
    expect(events.some((e) => e.includes('⚠ SiteOne crawl completed with partial results'))).toBe(true);
    expect(events.some((e) => e.includes('⚠ Unlighthouse audit completed with partial results'))).toBe(true);
    expect(events.some((e) => e.includes('⚠ Search opportunities evaluated with partial results'))).toBe(true);
  });

  it('skips CrUX without failing the run when no API key is configured', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seo-workflow-'));
    tempDirs.push(root);
    vi.stubEnv('GOOGLE_CRUX_API_KEY', '');
    vi.stubEnv('CRUX_API_KEY', '');
    const site = createMockSite(root, {
      integrations: { crux: { enabled: true, formFactor: 'ALL_FORM_FACTORS' } },
      audits: { technical: false, performance: false, searchPerformance: false },
    });
    const result = await runAuditWorkflow(site, { discoveryFn: vi.fn().mockResolvedValue(['https://sizetune.com/']) });
    vi.unstubAllEnvs();
    expect(result.status).toBe('complete');
    const manifest = JSON.parse(await readFile(join(root, 'sizetune', 'runs', result.runId, 'manifest.json'), 'utf8'));
    expect(manifest.steps.find((st: { name: string }) => st.name === 'crux')?.status).toBe('skipped');
  });
});
