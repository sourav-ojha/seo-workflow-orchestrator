import { chmod, mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { createStreamLineBuffer } from '../src/cli.js';

const workdirs: string[] = [];
const cliPath = resolve('src/cli.ts');
const tsxPath = resolve('node_modules/tsx/dist/cli.mjs');

async function runInTemp(...args: string[]) {
  const cwd = await mkdtemp(join(tmpdir(), 'seo-cli-'));
  workdirs.push(cwd);
  const result = spawnSync(process.execPath, [tsxPath, cliPath, ...args], { cwd, encoding: 'utf8' });
  return { cwd, ...result };
}

afterEach(async () => { await Promise.all(workdirs.splice(0).map((path) => rm(path, { recursive: true, force: true }))); });

describe('CLI site commands', () => {
  it('reports missing site configuration cleanly for show', async () => {
    const result = await runInTemp('sites', 'show', 'missing');
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Run `seo init` first.');
    expect(result.stderr).not.toContain('Error:');
  });

  it('lists and displays configured sites', async () => {
    const result = await runInTemp();
    await mkdir(join(result.cwd, 'sites'));
    await writeFile(join(result.cwd, 'sites', 'sizetune.yaml'), stringify({
      version: 1,
      site: { id: 'sizetune', name: 'SizeTune', domain: 'https://sizetune.com/' },
    }));
    const list = spawnSync(process.execPath, [tsxPath, cliPath, 'sites', 'list'], { cwd: result.cwd, encoding: 'utf8' });
    const show = spawnSync(process.execPath, [tsxPath, cliPath, 'sites', 'show', 'sizetune'], { cwd: result.cwd, encoding: 'utf8' });
    expect(list.status).toBe(0);
    expect(list.stdout).toContain('sizetune\tSizeTune');
    expect(show.status).toBe(0);
    expect(show.stdout).toContain('"id": "sizetune"');
  });

  it('runs a bounded technical audit and exposes findings plus CSV report through the CLI', async () => {
    const result = await runInTemp();
    await mkdir(join(result.cwd, 'sites'));
    const siteConfig = join(result.cwd, 'sites', 'example.yaml');
    await writeFile(siteConfig, stringify({
      version: 1,
      site: { id: 'example', name: 'Example', domain: 'https://example.test/' },
      discovery: { sitemap: { enabled: false, urls: [] }, maxPages: 5 },
      storage: { type: 'local', path: '.seo-data' },
      integrations: { linkGraph: { enabled: false }, structuredData: { enabled: false } },
    }));
    const urlList = join(result.cwd, 'urls.txt');
    await writeFile(urlList, 'https://example.test/\nhttps://evil.test/\n');
    await mkdir(join(result.cwd, '.seo-data', 'example'), { recursive: true });
    await writeFile(join(result.cwd, '.seo-data', 'example', 'findings.json'), JSON.stringify([{
      schemaVersion: 1,
      id: 'preexisting-other-page',
      identity: { siteId: 'https://example.test', ruleId: 'seo.title_missing', target: 'https://example.test/other' },
      siteId: 'https://example.test',
      ruleId: 'seo.title_missing',
      title: 'Missing page title',
      severity: 'warning',
      status: 'open',
      source: { tool: 'siteone-crawler', findingId: 'seo-title-missing' },
      url: 'https://example.test/other',
      evidence: { field: 'title', value: '' },
      rawEvidenceRef: 'runs/old/raw/siteone.json',
      firstSeenAt: '2026-01-01T00:00:00.000Z',
      lastSeenAt: '2026-01-01T00:00:00.000Z',
    }, {
      schemaVersion: 1,
      id: 'preexisting-sitewide',
      identity: { siteId: 'https://example.test', ruleId: 'security.tls_unsafe_protocol', target: 'https://example.test' },
      siteId: 'https://example.test',
      ruleId: 'security.tls_unsafe_protocol',
      title: 'Unsafe TLS protocol is enabled',
      severity: 'critical',
      status: 'open',
      source: { tool: 'siteone-crawler', findingId: 'ssl-protocol-unsafe' },
      evidence: { text: 'TLSv1.0' },
      rawEvidenceRef: 'runs/old/raw/siteone.json',
      firstSeenAt: '2026-01-01T00:00:00.000Z',
      lastSeenAt: '2026-01-01T00:00:00.000Z',
    }]));
    const binary = join(result.cwd, 'fake-siteone');
    await writeFile(binary, `#!/usr/bin/env node\nif (process.argv.includes('--version')) { console.log('SiteOne 9.1'); } else { const out = process.argv.find((arg) => arg.startsWith('--output-json-file=')).split('=')[1]; require('fs').writeFileSync(out, JSON.stringify({ crawler: { version: '9.1' }, results: [{ url: 'https://example.test/', status: '200' }], summary: { items: [{ aplCode: 'seo-canonical-mismatch', status: 'WARNING', text: 'canonical mismatch' }] }, tables: {} })); }\n`);
    await chmod(binary, 0o700);
    const env = { ...process.env, SITEONE_CRAWLER_BIN: binary };
    const audit = spawnSync(process.execPath, [tsxPath, cliPath, 'audit', 'example', '--type', 'technical', '--url-list', urlList], { cwd: result.cwd, encoding: 'utf8', env });
    expect(audit.status).toBe(0);
    expect(audit.stdout).toContain('Audit complete');
    const findings = spawnSync(process.execPath, [tsxPath, cliPath, 'findings', 'example'], { cwd: result.cwd, encoding: 'utf8' });
    expect(findings.status).toBe(0);
    expect(findings.stdout).toContain('seo.canonical_mismatch');
    const findingsIndex = JSON.parse(findings.stdout);
    expect(findingsIndex.find((item: { id: string }) => item.id === 'preexisting-other-page').status).toBe('open');
    expect(findingsIndex.find((item: { id: string }) => item.id === 'preexisting-sitewide').status).toBe('open');
    const csv = spawnSync(process.execPath, [tsxPath, cliPath, 'report', 'example', '--format', 'csv'], { cwd: result.cwd, encoding: 'utf8' });
    expect(csv.status).toBe(0);
    expect(csv.stdout).toContain('seo.canonical_mismatch');
    const runIds = await readdir(join(result.cwd, '.seo-data', 'example', 'runs'));
    const runPath = join(result.cwd, '.seo-data', 'example', 'runs', runIds[0]!);
    const manifest = JSON.parse(await readFile(join(runPath, 'manifest.json'), 'utf8'));
    expect(manifest.status).toBe('complete');
    expect(manifest.steps).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'discover', status: 'complete' }), expect.objectContaining({ name: 'technical', status: 'complete' })]));
    expect(await readFile(join(runPath, 'raw', 'siteone.json'), 'utf8')).toContain('canonical mismatch');
    expect(await readFile(join(runPath, 'report.md'), 'utf8')).toContain(`runs/${runIds[0]}/raw/siteone.json`);

    await writeFile(binary, `#!/usr/bin/env node\nif (process.argv.includes('--version')) { console.log('SiteOne 9.1'); } else { const out = process.argv.find((arg) => arg.startsWith('--output-json-file=')).split('=')[1]; require('fs').writeFileSync(out, JSON.stringify({ crawler: { version: '9.1' }, results: [], summary: { items: [] }, tables: {} })); }\n`);
    const partial = spawnSync(process.execPath, [tsxPath, cliPath, 'audit', 'example', '--type', 'technical', '--url-list', urlList], { cwd: result.cwd, encoding: 'utf8', env });
    expect(partial.status).toBe(1);
    expect(partial.stdout).toContain('Audit partial');
    const latestRunId = (await readdir(join(result.cwd, '.seo-data', 'example', 'runs'))).sort().at(-1)!;
    const partialManifest = JSON.parse(await readFile(join(result.cwd, '.seo-data', 'example', 'runs', latestRunId, 'manifest.json'), 'utf8'));
    expect(partialManifest.status).toBe('partial');
    const afterPartial = JSON.parse((await spawnSync(process.execPath, [tsxPath, cliPath, 'findings', 'example'], { cwd: result.cwd, encoding: 'utf8' })).stdout);
    expect(afterPartial[0].status).toBe('new');
    expect(afterPartial.find((item: { id: string }) => item.id === 'preexisting-other-page').status).toBe('open');
    expect(afterPartial.find((item: { id: string }) => item.id === 'preexisting-sitewide').status).toBe('open');
  });

  it('distinguishes a completed zero-finding audit from a failed tool run', async () => {
    const result = await runInTemp();
    await mkdir(join(result.cwd, 'sites'));
    const configPath = join(result.cwd, 'sites', 'empty.yaml');
    await writeFile(configPath, stringify({ version: 1, site: { id: 'empty', name: 'Empty', domain: 'https://example.test/' }, discovery: { sitemap: { enabled: false, urls: [] }, maxPages: 1 }, storage: { type: 'local', path: '.seo-data' }, integrations: { linkGraph: { enabled: false }, structuredData: { enabled: false } } }));
    const urlList = join(result.cwd, 'urls.txt');
    await writeFile(urlList, 'https://example.test/\n');
    const binary = join(result.cwd, 'fake-siteone');
    await writeFile(binary, `#!/usr/bin/env node\nif (process.argv.includes('--version')) { console.log('SiteOne 9.1'); } else { const out = process.argv.find((arg) => arg.startsWith('--output-json-file=')).split('=')[1]; require('fs').writeFileSync(out, JSON.stringify({ crawler: { version: '9.1' }, results: [{ url: 'https://example.test/', status: '200' }], summary: { items: [] }, tables: {} })); }\n`);
    await chmod(binary, 0o700);
    const env = { ...process.env, SITEONE_CRAWLER_BIN: binary };
    const empty = spawnSync(process.execPath, [tsxPath, cliPath, 'audit', 'empty', '--type', 'technical', '--url-list', urlList], { cwd: result.cwd, encoding: 'utf8', env });
    expect(empty.status).toBe(0);
    expect(empty.stdout).toContain('Findings: 0');
    const emptyRun = (await readdir(join(result.cwd, '.seo-data', 'empty', 'runs')))[0]!;
    expect(JSON.parse(await readFile(join(result.cwd, '.seo-data', 'empty', 'runs', emptyRun, 'manifest.json'), 'utf8')).status).toBe('complete');

    const failedConfig = join(result.cwd, 'sites', 'failed.yaml');
    await writeFile(failedConfig, stringify({ version: 1, site: { id: 'failed', name: 'Failed', domain: 'https://example.test/' }, discovery: { sitemap: { enabled: false, urls: [] }, maxPages: 1 }, storage: { type: 'local', path: '.seo-data' }, integrations: { linkGraph: { enabled: false }, structuredData: { enabled: false } } }));
    await writeFile(binary, `#!/usr/bin/env node\nif (process.argv.includes('--version')) { console.log('SiteOne 9.1'); } else { console.log('crawler failed'); process.exit(7); }\n`);
    const failed = spawnSync(process.execPath, [tsxPath, cliPath, 'audit', 'failed', '--type', 'technical', '--url-list', urlList], { cwd: result.cwd, encoding: 'utf8', env });
    expect(failed.status).toBe(1);
    const failedRun = (await readdir(join(result.cwd, '.seo-data', 'failed', 'runs')))[0]!;
    const failedManifest = JSON.parse(await readFile(join(result.cwd, '.seo-data', 'failed', 'runs', failedRun, 'manifest.json'), 'utf8'));
    expect(failedManifest.status).toBe('failed');
    expect(failedManifest.steps).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'discover', status: 'complete' }), expect.objectContaining({ name: 'technical', status: 'failed' })]));
  });

  it('runs, persists, and compares bounded lab performance audits through the CLI', async () => {
    const result = await runInTemp();
    await mkdir(join(result.cwd, 'sites'));
    await writeFile(join(result.cwd, 'sites', 'example.yaml'), stringify({
      version: 1,
      site: { id: 'example', name: 'Example', domain: 'https://example.test/' },
      discovery: { sitemap: { enabled: false, urls: [] }, maxPages: 1 },
      storage: { type: 'local', path: '.seo-data' },
    }));
    const urlList = join(result.cwd, 'urls.txt'); await writeFile(urlList, 'https://example.test/\n');
    const binary = join(result.cwd, 'fake-unlighthouse-ci.mjs');
    await writeFile(binary, `#!/usr/bin/env node\nimport fs from 'node:fs'; import path from 'node:path'; const a=process.argv.slice(2); const out=a[a.indexOf('--output-path')+1]; const site=a[a.indexOf('--site')+1]; const route=a[a.indexOf('--urls')+1].split(',')[0]; const dir=path.join(out,new URL(site).host,'run','reports'); fs.mkdirSync(dir,{recursive:true}); fs.writeFileSync(path.join(out,'ci-result.json'),JSON.stringify([{path:route,performance:0.9}])); fs.writeFileSync(path.join(dir,'lighthouse.json'),JSON.stringify({requestedUrl:new URL(route,site).href,lighthouseVersion:'13.6.0',categories:{performance:{score:0.9}},audits:{'largest-contentful-paint':{numericValue:1200}}}));\n`);
    await chmod(binary, 0o700);
    const env = { ...process.env, UNLIGHTHOUSE_CI_BIN: binary };
    const first = spawnSync(process.execPath, [tsxPath, cliPath, 'audit', 'example', '--type', 'performance', '--strategy', 'mobile', '--url-list', urlList], { cwd: result.cwd, encoding: 'utf8', env });
    expect(first.status).toBe(0);
    expect(first.stdout).toContain('Performance audit complete');
    const runDirs = join(result.cwd, '.seo-data', 'example', 'runs');
    const firstId = (await readdir(runDirs)).sort().at(-1)!;
    const firstPath = join(runDirs, firstId);
    expect(JSON.parse(await readFile(join(firstPath, 'manifest.json'), 'utf8')).status).toBe('complete');
    expect(JSON.parse(await readFile(join(firstPath, 'performance.json'), 'utf8'))).toMatchObject({ status: 'complete', strategy: 'mobile', metrics: expect.arrayContaining([expect.objectContaining({ dataKind: 'lab' })]) });
    expect(await readFile(join(firstPath, 'performance.md'), 'utf8')).toContain('Data kind: lab');
    expect(await readFile(join(firstPath, 'inventory.json'), 'utf8')).toContain('https://example.test/');
    const second = spawnSync(process.execPath, [tsxPath, cliPath, 'audit', 'example', '--type', 'performance', '--strategy', 'mobile', '--url-list', urlList], { cwd: result.cwd, encoding: 'utf8', env });
    expect(second.status).toBe(0);
    const compare = spawnSync(process.execPath, [tsxPath, cliPath, 'compare', 'example'], { cwd: result.cwd, encoding: 'utf8', env });
    expect(compare.status).toBe(0);
    expect(JSON.parse(compare.stdout)).toMatchObject({ dataKind: 'lab', comparable: true, strategy: 'mobile' });
  });

  it('AC-1 & AC-2: prune preview and execute via CLI', async () => {
    const result = await runInTemp();
    await mkdir(join(result.cwd, 'sites'));
    await writeFile(join(result.cwd, 'sites', 'sizetune.yaml'), stringify({
      version: 1,
      site: { id: 'sizetune', name: 'SizeTune', domain: 'https://sizetune.test/' },
      discovery: { sitemap: { enabled: false, urls: [] }, maxPages: 5 },
      storage: { type: 'local', path: '.seo-data' },
    }));

    const runsDir = join(result.cwd, '.seo-data', 'sizetune', 'runs');
    const now = Date.now();
    const daysAgo = (days: number) => new Date(now - days * 86400 * 1000).toISOString();

    // Create 10 runs spanning 60 days
    const daysList = [2, 7, 13, 19, 25, 28, 35, 42, 49, 56];
    for (const d of daysList) {
      const rPath = join(runsDir, `run-day-${d}`);
      await mkdir(rPath, { recursive: true });
      await writeFile(join(rPath, 'manifest.json'), JSON.stringify({
        runId: `run-day-${d}`,
        siteId: 'sizetune',
        status: 'complete',
        startedAt: daysAgo(d),
      }));
      await writeFile(join(rPath, 'artifact.json'), JSON.stringify({ hello: 'world' }));
    }

    // AC-2: Preview mode
    const preview = spawnSync(process.execPath, [tsxPath, cliPath, 'prune', 'sizetune', '--older-than', '30', '--keep', '3', '--preview'], { cwd: result.cwd, encoding: 'utf8' });
    expect(preview.status).toBe(0);
    expect(preview.stdout).toContain('Prune preview for site \'sizetune\'');
    expect(preview.stdout).toContain('0 files modified or deleted');
    expect(preview.stdout).toContain('reclaimable');

    // Confirm nothing deleted
    let remaining = await readdir(runsDir);
    expect(remaining).toHaveLength(10);

    // AC-1: Execute prune
    const prune = spawnSync(process.execPath, [tsxPath, cliPath, 'prune', 'sizetune', '--older-than', '30', '--keep', '3'], { cwd: result.cwd, encoding: 'utf8' });
    expect(prune.status).toBe(0);
    expect(prune.stdout).toContain('Pruned 4 run(s)');

    remaining = await readdir(runsDir);
    expect(remaining).toHaveLength(6);
    expect(remaining).not.toContain('run-day-35');
    expect(remaining).toContain('run-day-2');
  });

  it('ER-1 & ER-2: validates arguments and errors cleanly', async () => {
    const result = await runInTemp();
    await mkdir(join(result.cwd, 'sites'));
    await writeFile(join(result.cwd, 'sites', 'sizetune.yaml'), stringify({
      version: 1,
      site: { id: 'sizetune', name: 'SizeTune', domain: 'https://sizetune.test/' },
      discovery: { sitemap: { enabled: false, urls: [] }, maxPages: 5 },
      storage: { type: 'local', path: '.seo-data' },
    }));

    // ER-1: unknown site
    const unknownSite = spawnSync(process.execPath, [tsxPath, cliPath, 'prune', 'nonexistent'], { cwd: result.cwd, encoding: 'utf8' });
    expect(unknownSite.status).toBe(2);
    expect(unknownSite.stderr).toContain('Unknown site: nonexistent');

    // ER-2: negative or non-integer --older-than
    const invalidOlder = spawnSync(process.execPath, [tsxPath, cliPath, 'prune', 'sizetune', '--older-than', '-5'], { cwd: result.cwd, encoding: 'utf8' });
    expect(invalidOlder.status).toBe(2);
    expect(invalidOlder.stderr).toContain('Validation error: --older-than must be a non-negative integer.');

    // ER-2: invalid --keep
    const invalidKeep = spawnSync(process.execPath, [tsxPath, cliPath, 'prune', 'sizetune', '--keep', 'abc'], { cwd: result.cwd, encoding: 'utf8' });
    expect(invalidKeep.status).toBe(2);
    expect(invalidKeep.stderr).toContain('Validation error: --keep must be a non-negative integer.');
  });

  it('outputs audit progress milestones by default and streams tool logs when --verbose or -v is enabled', async () => {
    const result = await runInTemp();
    await mkdir(join(result.cwd, 'sites'));
    await writeFile(join(result.cwd, 'sites', 'sample.yaml'), stringify({
      version: 1,
      site: { id: 'sample', name: 'Sample', domain: 'https://sample.test/' },
      discovery: { sitemap: { enabled: false, urls: [] }, maxPages: 2 },
      storage: { type: 'local', path: '.seo-data' },
      audits: { technical: true, performance: true, searchPerformance: false },
      integrations: { siteone: { enabled: true }, unlighthouse: { enabled: true, strategy: ['mobile'] }, linkGraph: { enabled: false }, structuredData: { enabled: false } },
    }));
    const urlList = join(result.cwd, 'urls.txt');
    await writeFile(urlList, 'https://sample.test/\n');

    const fakeSiteone = join(result.cwd, 'fake-siteone');
    await writeFile(fakeSiteone, `#!/usr/bin/env node\nif (process.argv.includes('--version')) { console.log('SiteOne 9.1'); } else { console.log('crawling sample.test'); const out = process.argv.find((arg) => arg.startsWith('--output-json-file=')).split('=')[1]; require('fs').writeFileSync(out, JSON.stringify({ crawler: { version: '9.1' }, results: [{ url: 'https://sample.test/', status: '200' }], summary: { items: [] }, tables: {} })); }\n`);
    await chmod(fakeSiteone, 0o700);

    const fakeUnlighthouse = join(result.cwd, 'fake-unlighthouse-ci.mjs');
    await writeFile(fakeUnlighthouse, `#!/usr/bin/env node\nimport fs from 'node:fs'; import path from 'node:path'; console.log('auditing performance route'); const a=process.argv.slice(2); const out=a[a.indexOf('--output-path')+1]; const site=a[a.indexOf('--site')+1]; const route=a[a.indexOf('--urls')+1].split(',')[0]; const dir=path.join(out,new URL(site).host,'run','reports'); fs.mkdirSync(dir,{recursive:true}); fs.writeFileSync(path.join(out,'ci-result.json'),JSON.stringify([{path:route,performance:0.9}])); fs.writeFileSync(path.join(dir,'lighthouse.json'),JSON.stringify({requestedUrl:new URL(route,site).href,lighthouseVersion:'13.6.0',categories:{performance:{score:0.9}},audits:{'largest-contentful-paint':{numericValue:1200}}}));\n`);
    await chmod(fakeUnlighthouse, 0o700);

    const env = { ...process.env, SITEONE_CRAWLER_BIN: fakeSiteone, UNLIGHTHOUSE_CI_BIN: fakeUnlighthouse };

    // 1. Default run (no --verbose)
    const defaultRun = spawnSync(process.execPath, [tsxPath, cliPath, 'audit', 'sample', '--url-list', urlList], { cwd: result.cwd, encoding: 'utf8', env });
    expect(defaultRun.status).toBe(0);
    expect(defaultRun.stdout).toContain('[1/4] Discovering in-scope URLs for sample...');
    expect(defaultRun.stdout).toContain('[2/4] Running SiteOne technical crawl...');
    expect(defaultRun.stdout).toContain('[3/4] Running Unlighthouse performance audit (mobile)...');
    expect(defaultRun.stdout).toContain('Audit complete.');
    // Should NOT contain tool streaming prefixes or lines
    expect(defaultRun.stdout).not.toContain('[siteone]');
    expect(defaultRun.stdout).not.toContain('crawling sample.test');
    expect(defaultRun.stdout).not.toContain('[unlighthouse]');
    expect(defaultRun.stdout).not.toContain('auditing performance route');

    // 2. Verbose run with --verbose
    const verboseRun = spawnSync(process.execPath, [tsxPath, cliPath, 'audit', 'sample', '--url-list', urlList, '--verbose'], { cwd: result.cwd, encoding: 'utf8', env });
    expect(verboseRun.status).toBe(0);
    expect(verboseRun.stdout).toContain('[1/4] Discovering in-scope URLs for sample...');
    expect(verboseRun.stdout).toContain('[2/4] Running SiteOne technical crawl...');
    expect(verboseRun.stdout).toContain('[siteone] crawling sample.test');
    expect(verboseRun.stdout).toContain('[3/4] Running Unlighthouse performance audit (mobile)...');
    expect(verboseRun.stdout).toContain('[unlighthouse] auditing performance route');
    expect(verboseRun.stdout).toContain('Audit complete.');

    // 3. Verbose run with -v
    const shortVerboseRun = spawnSync(process.execPath, [tsxPath, cliPath, 'audit', 'sample', '--url-list', urlList, '-v'], { cwd: result.cwd, encoding: 'utf8', env });
    expect(shortVerboseRun.status).toBe(0);
    expect(shortVerboseRun.stdout).toContain('[siteone] crawling sample.test');
    expect(shortVerboseRun.stdout).toContain('[unlighthouse] auditing performance route');

    // 4. Verbose run for specific typed audits (--type technical -v and --type performance -v)
    const techVerbose = spawnSync(process.execPath, [tsxPath, cliPath, 'audit', 'sample', '--type', 'technical', '--url-list', urlList, '-v'], { cwd: result.cwd, encoding: 'utf8', env });
    expect(techVerbose.status).toBe(0);
    expect(techVerbose.stdout).toContain('[1/4] Discovering in-scope URLs for sample...');
    expect(techVerbose.stdout).toContain('[2/4] Running SiteOne technical crawl...');
    expect(techVerbose.stdout).toContain('[siteone] crawling sample.test');
    expect(techVerbose.stdout).toContain('Audit complete.');

    const perfVerbose = spawnSync(process.execPath, [tsxPath, cliPath, 'audit', 'sample', '--type', 'performance', '--url-list', urlList, '-v'], { cwd: result.cwd, encoding: 'utf8', env });
    expect(perfVerbose.status).toBe(0);
    expect(perfVerbose.stdout).toContain('[1/2] Discovering in-scope URLs for sample...');
    expect(perfVerbose.stdout).toContain('[2/2] Running Unlighthouse performance audit (mobile)...');
    expect(perfVerbose.stdout).toContain('[unlighthouse] auditing performance route');
    expect(perfVerbose.stdout).toContain('Performance audit complete.');
  });

  describe('createStreamLineBuffer', () => {
    it('buffers partial chunks and emits on complete lines', () => {
      const lines: string[] = [];
      const buffer = createStreamLineBuffer((line) => lines.push(line));

      buffer.feed('hel');
      expect(lines).toEqual([]);

      buffer.feed('lo ');
      expect(lines).toEqual([]);

      buffer.feed('world\n');
      expect(lines).toEqual(['hello world']);

      buffer.feed('second line\nthird line\n');
      expect(lines).toEqual(['hello world', 'second line', 'third line']);
    });

    it('cleanly handles standalone carriage returns (progress spinners) without leaving \\r in lines', () => {
      const lines: string[] = [];
      const buffer = createStreamLineBuffer((line) => lines.push(line));

      buffer.feed('Scanning route 1\rScanning route 2\rScanning route 3\n');
      expect(lines).toEqual(['Scanning route 1', 'Scanning route 2', 'Scanning route 3']);
      for (const line of lines) {
        expect(line).not.toContain('\r');
      }
    });

    it('handles CRLF without emitting extra empty lines', () => {
      const lines: string[] = [];
      const buffer = createStreamLineBuffer((line) => lines.push(line));

      buffer.feed('line 1\r\nline 2\r\n');
      expect(lines).toEqual(['line 1', 'line 2']);
    });

    it('handles CRLF split across chunk boundary', () => {
      const lines: string[] = [];
      const buffer = createStreamLineBuffer((line) => lines.push(line));

      buffer.feed('first\r');
      expect(lines).toEqual(['first']);

      buffer.feed('\nsecond\n');
      expect(lines).toEqual(['first', 'second']);
    });

    it('flushes trailing partial content on flush()', () => {
      const lines: string[] = [];
      const buffer = createStreamLineBuffer((line) => lines.push(line));

      buffer.feed('in-progress work...');
      expect(lines).toEqual([]);

      buffer.flush();
      expect(lines).toEqual(['in-progress work...']);

      // Subsequent flush does not duplicate
      buffer.flush();
      expect(lines).toEqual(['in-progress work...']);
    });
  });
});
