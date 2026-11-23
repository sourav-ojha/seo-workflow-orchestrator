import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runPerformanceAudit } from '../src/technical/performance-adapter.js';

async function fakeCli(root: string, body: string) {
  const path = join(root, 'unlighthouse-ci.mjs');
  await writeFile(path, `#!/usr/bin/env node\n${body}\n`, { mode: 0o700 });
  return path;
}

describe('Unlighthouse adapter', () => {
  it('caps explicit same-origin URLs, selects strategy, and preserves the CI JSON artifact', async () => {
    const root = await mkdtemp(join(tmpdir(), 'unlighthouse-adapter-'));
    const cacheDir = join(root, 'cache'); await mkdir(cacheDir, { mode: 0o700 });
    const argsPath = join(root, 'args.json');
    const binary = await fakeCli(root, `import fs from 'node:fs'; import path from 'node:path'; const args=process.argv.slice(2); fs.writeFileSync(process.env.PERFORMANCE_ARGS, JSON.stringify(args)); const out=args[args.indexOf('--output-path')+1]; fs.mkdirSync(out,{recursive:true}); fs.writeFileSync(path.join(out,'ci-result.json'),'[]');`);
    process.env.PERFORMANCE_ARGS = argsPath;
    try {
      const result = await runPerformanceAudit({ origin: 'https://example.test', urls: ['https://example.test/a', 'https://example.test/b'], outputDir: root, strategy: 'desktop', binary, cacheDir, maxRoutes: 1 });
      const args = JSON.parse(await readFile(argsPath, 'utf8')) as string[];
      expect(result.requestedUrls).toEqual(['https://example.test/a']);
      expect(args).toContain('--desktop');
      expect(args[args.indexOf('--urls') + 1]).toBe('/a');
      expect(await readFile(join(result.rawDir, 'ci-result.json'), 'utf8')).toBe('[]');
    } finally { delete process.env.PERFORMANCE_ARGS; }
  });

  it('rejects off-origin URLs and non-private cache directories before spawning', async () => {
    const root = await mkdtemp(join(tmpdir(), 'unlighthouse-adapter-'));
    const cacheDir = join(root, 'cache'); await mkdir(cacheDir, { mode: 0o755 });
    await expect(runPerformanceAudit({ origin: 'https://example.test', urls: ['https://evil.test/'], outputDir: root, strategy: 'mobile', binary: '/missing', cacheDir })).rejects.toThrow(/configured HTTPS origin/);
    await expect(runPerformanceAudit({ origin: 'https://example.test', urls: ['https://example.test/'], outputDir: root, strategy: 'mobile', binary: '/missing', cacheDir })).rejects.toThrow(/must be private/);
  });

  it('reports timeout and nonzero exits distinctly', async () => {
    const root = await mkdtemp(join(tmpdir(), 'unlighthouse-adapter-'));
    const cacheDir = join(root, 'cache'); await mkdir(cacheDir, { mode: 0o700 });
    const sleeping = await fakeCli(root, 'setInterval(()=>{},1000);');
    await expect(runPerformanceAudit({ origin: 'https://example.test', urls: ['https://example.test/'], outputDir: root, strategy: 'mobile', binary: sleeping, cacheDir, timeoutMs: 100 })).rejects.toThrow(/timed out/);
    const failing = await fakeCli(root, 'process.exit(7);');
    await expect(runPerformanceAudit({ origin: 'https://example.test', urls: ['https://example.test/'], outputDir: root, strategy: 'mobile', binary: failing, cacheDir })).rejects.toThrow(/exited with code 7/);
  });

  it('streams stdout and stderr output chunks to onLog with sensitive tokens redacted', async () => {
    const root = await mkdtemp(join(tmpdir(), 'unlighthouse-adapter-'));
    const cacheDir = join(root, 'cache'); await mkdir(cacheDir, { mode: 0o700 });
    const binary = await fakeCli(root, `
      import fs from 'node:fs';
      import path from 'node:path';
      const args = process.argv.slice(2);
      const out = args[args.indexOf('--output-path') + 1];
      fs.mkdirSync(out, { recursive: true });
      fs.writeFileSync(path.join(out, 'ci-result.json'), '[]');
      console.log('scanning route /a with --password=my-secret-pw');
      console.error('diagnostic: access_token=tok-789 on stderr');
    `);
    const logs: string[] = [];
    await runPerformanceAudit({
      origin: 'https://example.test',
      urls: ['https://example.test/a'],
      outputDir: root,
      strategy: 'desktop',
      binary,
      cacheDir,
      onLog: (chunk) => logs.push(chunk),
    });
    const combinedLogs = logs.join('');
    expect(combinedLogs).toContain('scanning route /a with --password=[REDACTED]');
    expect(combinedLogs).not.toContain('my-secret-pw');
    expect(combinedLogs).toContain('diagnostic: access_token=[REDACTED] on stderr');
    expect(combinedLogs).not.toContain('tok-789');
  });
});
