import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { LocalRunStore } from '../src/storage/local-run-store.js';

const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))); });

describe('LocalRunStore', () => {
  it('writes a running manifest and atomically finalizes it as complete', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seo-store-'));
    dirs.push(root);
    const store = new LocalRunStore(root);
    const run = await store.start('sizetune');
    expect(run.manifest.status).toBe('running');
    await store.finish(run, 'complete', [{ name: 'discover', status: 'complete', itemCount: 2 }]);
    const manifest = JSON.parse(await readFile(join(run.path, 'manifest.json'), 'utf8'));
    expect(manifest.status).toBe('complete');
    expect(manifest.steps[0].itemCount).toBe(2);
  });
});
