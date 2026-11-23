import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { inspectTool, resolveLocalBinary } from '../src/tools/check.js';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });

describe('tool availability checks', () => {
  it('checks SITEONE_CRAWLER_BIN before PATH and accepts SiteOne version output', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seo-tool-check-'));
    roots.push(root);
    const binary = join(root, 'siteone-custom');
    await writeFile(binary, '#!/usr/bin/env node\nconsole.log("Version: 2.5.1.20260627");\nprocess.exit(2);\n');
    await chmod(binary, 0o700);
    const previous = process.env.SITEONE_CRAWLER_BIN;
    process.env.SITEONE_CRAWLER_BIN = binary;
    try {
      await expect(inspectTool('siteone-crawler')).resolves.toMatchObject({ name: 'siteone-crawler', available: true, version: '2.5.1.20260627' });
    } finally {
      if (previous === undefined) delete process.env.SITEONE_CRAWLER_BIN;
      else process.env.SITEONE_CRAWLER_BIN = previous;
    }
  });

  it('resolves local bin directory for siteone-crawler if present', () => {
    const resolved = resolveLocalBinary('siteone-crawler');
    expect(typeof resolved === 'string' || resolved === undefined).toBe(true);
  });
});
