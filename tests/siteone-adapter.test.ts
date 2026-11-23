import { chmod, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { redactToolOutput, runSiteOne } from '../src/technical/siteone-adapter.js';
import { versionFromNonzeroOutput } from '../src/tools/check.js';

const roots: string[] = [];
async function setup(body: string) {
  const root = await mkdtemp(join(tmpdir(), 'seo-siteone-'));
  roots.push(root);
  const bin = join(root, 'fake-siteone');
  await writeFile(bin, `#!/usr/bin/env node\n${body}\n`);
  await chmod(bin, 0o700);
  return { root, bin };
}
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });

describe('SiteOne adapter', () => {
  it('preflights version and runs only bounded same-origin seed URLs', async () => {
    const { root, bin } = await setup(`
      if (process.argv.includes('--version')) { console.log('SiteOne 9.1'); process.exit(0); }
      const output = process.argv.find((arg) => arg.startsWith('--output-json-file=')).split('=')[1];
      const list = process.argv.find((arg) => arg.startsWith('--url-list=')).split('=')[1];
      require('fs').writeFileSync(process.env.FAKE_SITEONE_ARGS_FILE, process.argv.join(' '));
      const urls = require('fs').readFileSync(list, 'utf8').trim().split('\\n');
      require('fs').writeFileSync(output, JSON.stringify({ crawler: { version: '9.1' }, results: urls.map((url) => ({ url, status: '200' })), summary: { items: [] }, tables: {} }));
      console.log('done');
    `);
    const previousArgsFile = process.env.FAKE_SITEONE_ARGS_FILE;
    process.env.FAKE_SITEONE_ARGS_FILE = join(root, 'args.txt');
    let result: Awaited<ReturnType<typeof runSiteOne>>;
    try {
      result = await runSiteOne({ binary: bin, origin: 'https://example.test/', urls: ['https://example.test/', 'https://example.test/second'], outputDir: join(root, 'run'), maxVisitedUrls: 3, timeoutMs: 2_000, requestTimeoutSeconds: 7 });
    } finally {
      if (previousArgsFile === undefined) delete process.env.FAKE_SITEONE_ARGS_FILE;
      else process.env.FAKE_SITEONE_ARGS_FILE = previousArgsFile;
    }
    expect(result.version).toContain('9.1');
    expect(result.report.results).toHaveLength(2);
    expect(await readFile(join(root, 'run', 'siteone.stdout.log'), 'utf8')).toContain('done');
    expect(await readFile(join(root, 'run', 'raw', 'siteone.json'), 'utf8')).toContain('https://example.test/');
    expect(await readFile(join(root, 'args.txt'), 'utf8')).toContain('--timeout=7');
    expect(await readFile(join(root, 'args.txt'), 'utf8')).toContain('--max-visited-urls=3');
    expect((await readdir(join(root, 'run'))).some((name) => name.startsWith('.siteone-urls-'))).toBe(false);
  });

  it('accepts SiteOne versions that print a version and use its observed nonzero version exit code', async () => {
    const { root, bin } = await setup(`
      if (process.argv.includes('--version')) { console.log('Version: 9.1.0'); process.exit(2); }
      const output = process.argv.find((arg) => arg.startsWith('--output-json-file=')).split('=')[1];
      require('fs').writeFileSync(output, JSON.stringify({ crawler: { version: '9.1.0' }, results: [], summary: { items: [] }, tables: {} }));
    `);
    const result = await runSiteOne({ binary: bin, origin: 'https://example.test', urls: ['https://example.test/'], outputDir: join(root, 'run') });
    expect(result.version).toContain('9.1.0');
  });

  it('lets tools check report SiteOne version text even when --version exits nonzero', () => {
    expect(versionFromNonzeroOutput('\u001b[0;34mVersion: 2.5.1.20260627\u001b[0m')).toBe('2.5.1.20260627');
  });

  it('rejects off-origin targets instead of silently passing them to the tool', async () => {
    const { root, bin } = await setup(`if (process.argv.includes('--version')) console.log('SiteOne 9.1');`);
    const error = await runSiteOne({ binary: bin, origin: 'https://example.test', urls: ['https://evil.test/?token=do-not-leak'], outputDir: join(root, 'run') }).catch((value: unknown) => value);
    expect(String(error)).toMatch(/same HTTPS origin/);
    expect(String(error)).not.toContain('do-not-leak');
  });

  it('reports a missing executable as a preflight failure', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seo-siteone-missing-'));
    roots.push(root);
    await expect(runSiteOne({ binary: join(root, 'missing-siteone'), origin: 'https://example.test', urls: ['https://example.test/'], outputDir: join(root, 'run') })).rejects.toThrow(/preflight failed/);
  });

  it('redacts credential-shaped arguments without retaining their values', () => {
    expect(redactToolOutput('siteone --http-auth=user:secret --ai-api-key=abc123')).toBe('siteone --http-auth=[REDACTED] --ai-api-key=[REDACTED]');
  });

  it('retains output on nonzero exit, times out, and reports malformed JSON distinctly', async () => {
    const failed = await setup(`if (process.argv.includes('--version')) console.log('SiteOne 9.1'); else { console.log('failed-output'); process.exit(7); }`);
    await expect(runSiteOne({ binary: failed.bin, origin: 'https://example.test', urls: ['https://example.test/'], outputDir: join(failed.root, 'run') })).rejects.toThrow(/exited 7/);
    expect(await readFile(join(failed.root, 'run', 'siteone.stdout.log'), 'utf8')).toContain('failed-output');

    const slow = await setup(`if (process.argv.includes('--version')) console.log('SiteOne 9.1'); else setTimeout(() => {}, 5000);`);
    await expect(runSiteOne({ binary: slow.bin, origin: 'https://example.test', urls: ['https://example.test/'], outputDir: join(slow.root, 'run'), timeoutMs: 100 })).rejects.toThrow(/timed out/);
    expect(await readFile(join(slow.root, 'run', 'siteone.stdout.log'), 'utf8')).toBe('');

    const malformed = await setup(`if (process.argv.includes('--version')) console.log('SiteOne 9.1'); else { const out = process.argv.find((x) => x.startsWith('--output-json-file=')).split('=')[1]; require('fs').writeFileSync(out, '{bad'); }`);
    await expect(runSiteOne({ binary: malformed.bin, origin: 'https://example.test', urls: ['https://example.test/'], outputDir: join(malformed.root, 'run') })).rejects.toThrow(/malformed JSON/);
  });

  it('streams stdout and stderr output chunks to onLog with sensitive tokens redacted', async () => {
    const { root, bin } = await setup(`
      if (process.argv.includes('--version')) { console.log('SiteOne 9.1'); process.exit(0); }
      const output = process.argv.find((arg) => arg.startsWith('--output-json-file=')).split('=')[1];
      const list = process.argv.find((arg) => arg.startsWith('--url-list=')).split('=')[1];
      const urls = require('fs').readFileSync(list, 'utf8').trim().split('\\n');
      require('fs').writeFileSync(output, JSON.stringify({ crawler: { version: '9.1' }, results: urls.map((url) => ({ url, status: '200' })), summary: { items: [] }, tables: {} }));
      console.log('crawling: page 1 with --token=secret-token-123');
      console.error('warning: api_key=secret-key-456 on stderr');
    `);
    const logs: string[] = [];
    const result = await runSiteOne({
      binary: bin,
      origin: 'https://example.test',
      urls: ['https://example.test/'],
      outputDir: join(root, 'run'),
      onLog: (chunk) => logs.push(chunk),
    });
    expect(result.version).toContain('9.1');
    const combinedLogs = logs.join('');
    expect(combinedLogs).toContain('crawling: page 1 with --token=[REDACTED]');
    expect(combinedLogs).not.toContain('secret-token-123');
    expect(combinedLogs).toContain('warning: api_key=[REDACTED] on stderr');
    expect(combinedLogs).not.toContain('secret-key-456');
  });
});
