import { randomUUID } from 'node:crypto';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

export type RunStatus = 'running' | 'complete' | 'partial' | 'failed';
export interface RunStep { name: string; status: 'complete' | 'partial' | 'failed' | 'skipped'; itemCount?: number; error?: string }
export interface RunManifest { runId: string; siteId: string; status: RunStatus; startedAt: string; completedAt?: string; steps: RunStep[] }
export interface ActiveRun { path: string; manifest: RunManifest }

export class LocalRunStore {
  constructor(private readonly root: string) {}

  async start(siteId: string): Promise<ActiveRun> {
    const runId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;
    const path = resolve(this.root, siteId, 'runs', runId);
    const manifest: RunManifest = { runId, siteId, status: 'running', startedAt: new Date().toISOString(), steps: [] };
    await mkdir(path, { recursive: true });
    await this.writeAtomic(join(path, 'manifest.json'), manifest);
    return { path, manifest };
  }

  async finish(run: ActiveRun, status: Exclude<RunStatus, 'running'>, steps: RunStep[]): Promise<void> {
    run.manifest.status = status;
    run.manifest.completedAt = new Date().toISOString();
    run.manifest.steps = steps;
    await this.writeAtomic(join(run.path, 'manifest.json'), run.manifest);
  }

  async writeInventory(run: ActiveRun, inventory: unknown): Promise<void> {
    await this.writeArtifact(run, 'inventory.json', inventory);
  }

  async writeArtifact(run: ActiveRun, name: string, value: unknown): Promise<void> {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name)) throw new Error('Artifact name must be a simple file name');
    const contents = typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`;
    await this.writeAtomic(join(run.path, name), contents);
  }

  async writeFindings(siteId: string, findings: unknown): Promise<void> {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(siteId)) throw new Error('Invalid site ID');
    const path = resolve(this.root, siteId, 'findings.json');
    await this.writeAtomic(path, `${JSON.stringify(findings, null, 2)}\n`);
  }

  private async writeAtomic(path: string, value: unknown): Promise<void> {
    await mkdir(dirname(path), { recursive: true });
    const temporary = `${path}.${randomUUID()}.tmp`;
    const contents = typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`;
    await writeFile(temporary, contents, { flag: 'wx', mode: 0o600 });
    await rename(temporary, path);
  }
}
