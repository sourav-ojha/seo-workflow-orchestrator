import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { stringify } from 'yaml';

const workdirs: string[] = [];
const cliPath = resolve('src/cli.ts');
const tsxPath = resolve('node_modules/tsx/dist/cli.mjs');

async function runCliInDir(cwd: string, ...args: string[]) {
  return spawnSync(process.execPath, [tsxPath, cliPath, ...args], { cwd, encoding: 'utf8' });
}

afterEach(async () => {
  await Promise.all(workdirs.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

describe('CLI seo opportunities command', () => {
  it('displays detected opportunities in table format when opportunities artifact exists', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'seo-opps-cli-'));
    workdirs.push(cwd);

    // Write site config
    await mkdir(join(cwd, 'sites'), { recursive: true });
    await writeFile(
      join(cwd, 'sites/sizetune.yaml'),
      stringify({
        version: 1,
        site: { id: 'sizetune', name: 'SizeTune', domain: 'https://sizetune.com' },
        discovery: { sitemap: { enabled: false, urls: [] }, maxPages: 10 },
        storage: { type: 'local', path: '.seo-data' },
      })
    );

    // Write mock run with opportunities.json
    const runId = '2026-11-22T10-00-00-000Z-12345678';
    const runDir = join(cwd, '.seo-data/sizetune/runs', runId);
    await mkdir(runDir, { recursive: true });

    const mockOpps = [
      {
        id: 'opp_striking_1',
        ruleId: 'striking-distance',
        category: 'search',
        title: "Striking distance query: 'image compressor'",
        target: { query: 'image compressor' },
        inputs: { position: 5.2, impressions: 300, clicks: 15 },
        thresholds: { minPosition: 4.0, maxPosition: 20.0, minImpressions: 50 },
        confidence: 'high',
        isCandidate: false,
        explanation: "Query 'image compressor' ranks at position 5.2 with 300 impressions.",
        suggestedAction: 'Enhance target page content depth.',
      },
    ];

    await writeFile(join(runDir, 'manifest.json'), JSON.stringify({ runId, siteId: 'sizetune', status: 'complete', steps: [] }));
    await writeFile(join(runDir, 'opportunities.json'), JSON.stringify(mockOpps, null, 2));

    const result = await runCliInDir(cwd, 'opportunities', 'sizetune');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Striking distance query');
    expect(result.stdout).toContain('image compressor');
    expect(result.stdout).toContain('opp_striking_1');
  });

  it('outputs JSON or CSV format when --format option is specified', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'seo-opps-cli-'));
    workdirs.push(cwd);

    await mkdir(join(cwd, 'sites'), { recursive: true });
    await writeFile(
      join(cwd, 'sites/sizetune.yaml'),
      stringify({
        version: 1,
        site: { id: 'sizetune', name: 'SizeTune', domain: 'https://sizetune.com' },
        discovery: { sitemap: { enabled: false, urls: [] }, maxPages: 10 },
        storage: { type: 'local', path: '.seo-data' },
      })
    );

    const runId = '2026-11-22T10-00-00-000Z-12345678';
    const runDir = join(cwd, '.seo-data/sizetune/runs', runId);
    await mkdir(runDir, { recursive: true });

    const mockOpps = [
      {
        id: 'opp_striking_1',
        ruleId: 'striking-distance',
        category: 'search',
        title: "Striking distance query: 'image compressor'",
        target: { query: 'image compressor' },
        inputs: { position: 5.2, impressions: 300, clicks: 15 },
        thresholds: { minPosition: 4.0, maxPosition: 20.0, minImpressions: 50 },
        confidence: 'high',
        isCandidate: false,
        explanation: "Query 'image compressor' ranks at position 5.2.",
        suggestedAction: 'Enhance target page content.',
      },
    ];

    await writeFile(join(runDir, 'manifest.json'), JSON.stringify({ runId, siteId: 'sizetune', status: 'complete', steps: [] }));
    await writeFile(join(runDir, 'opportunities.json'), JSON.stringify(mockOpps, null, 2));

    // JSON format
    const jsonRes = await runCliInDir(cwd, 'opportunities', 'sizetune', '--format', 'json');
    expect(jsonRes.status).toBe(0);
    const parsed = JSON.parse(jsonRes.stdout);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].id).toBe('opp_striking_1');

    // CSV format
    const csvRes = await runCliInDir(cwd, 'opportunities', 'sizetune', '--format', 'csv');
    expect(csvRes.status).toBe(0);
    expect(csvRes.stdout).toContain('id,ruleId,category,title,target,confidence,isCandidate,explanation,suggestedAction');
    expect(csvRes.stdout).toContain('opp_striking_1');
  });

  it('reports cleanly when no opportunity artifacts exist', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'seo-opps-cli-'));
    workdirs.push(cwd);

    await mkdir(join(cwd, 'sites'), { recursive: true });
    await writeFile(
      join(cwd, 'sites/sizetune.yaml'),
      stringify({
        version: 1,
        site: { id: 'sizetune', name: 'SizeTune', domain: 'https://sizetune.com' },
        discovery: { sitemap: { enabled: false, urls: [] }, maxPages: 10 },
        storage: { type: 'local', path: '.seo-data' },
      })
    );

    const result = await runCliInDir(cwd, 'opportunities', 'sizetune');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('No search opportunities found for site sizetune');
  });

  it('exits with code 2 and reports error when unsupported format is requested', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'seo-opps-cli-'));
    workdirs.push(cwd);

    await mkdir(join(cwd, 'sites'), { recursive: true });
    await writeFile(
      join(cwd, 'sites/sizetune.yaml'),
      stringify({
        version: 1,
        site: { id: 'sizetune', name: 'SizeTune', domain: 'https://sizetune.com' },
        discovery: { sitemap: { enabled: false, urls: [] }, maxPages: 10 },
        storage: { type: 'local', path: '.seo-data' },
      })
    );

    const runId = '2026-11-22T10-00-00-000Z-12345678';
    const runDir = join(cwd, '.seo-data/sizetune/runs', runId);
    await mkdir(runDir, { recursive: true });
    await writeFile(join(runDir, 'manifest.json'), JSON.stringify({ runId, siteId: 'sizetune', status: 'complete', steps: [] }));
    await writeFile(join(runDir, 'opportunities.json'), JSON.stringify([{ id: 'opp_1', title: 'Opp', confidence: 'medium', target: {}, suggestedAction: 'act', explanation: 'exp' }]));

    const result = await runCliInDir(cwd, 'opportunities', 'sizetune', '--format', 'xml');
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Unsupported report format: xml');
  });
});
