import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { stringify } from 'yaml';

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
});
