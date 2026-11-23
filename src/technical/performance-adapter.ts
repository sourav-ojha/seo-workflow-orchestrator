import { createHash, randomUUID } from 'node:crypto';
import { access, mkdir, readdir, writeFile, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { redactToolOutput } from './siteone-adapter.js';

export interface PerformanceRunOptions {
  origin: string;
  urls: string[];
  outputDir: string;
  strategy: 'mobile' | 'desktop';
  binary?: string;
  cacheDir?: string;
  maxRoutes?: number;
  concurrency?: number;
  timeoutMs?: number;
  onLog?: (chunk: string) => void;
}

export interface PerformanceRunResult {
  strategy: 'mobile' | 'desktop';
  requestedUrls: string[];
  sampleCount: number;
  selectedSample: 'median' | 'single';
  toolVersion: string;
  configFingerprint: string;
  rawDir: string;
  artifacts: string[];
}

async function listFiles(dir: string, prefix = ''): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => entry.isDirectory()
    ? listFiles(join(dir, entry.name), join(prefix, entry.name))
    : [join(prefix, entry.name)]));
  return nested.flat();
}

function run(command: string, args: string[], cwd: string, timeoutMs: number, cacheDir: string, onLog?: (chunk: string) => void): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, { cwd, shell: false, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, UNLIGHTHOUSE_RUNTIME_CACHE: cacheDir } });
    let stdout = ''; let stderr = ''; let byteCount = 0; let timedOut = false; let outputExceeded = false;
    const onData = (target: 'stdout' | 'stderr') => (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      onLog?.(redactToolOutput(text));
      byteCount += chunk.length;
      if (byteCount > 25 * 1024 * 1024) { outputExceeded = true; child.kill('SIGKILL'); return; }
      if (target === 'stdout') stdout += text; else stderr += text;
    };
    child.stdout.on('data', onData('stdout')); child.stderr.on('data', onData('stderr'));
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeoutMs);
    child.once('error', (error) => { clearTimeout(timer); reject(error); });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      if (timedOut) reject(new Error(`Unlighthouse timed out after ${timeoutMs}ms`));
      else if (outputExceeded) reject(new Error('Unlighthouse output exceeded the 25 MiB capture limit'));
      else if (code === 0) resolveRun({ stdout, stderr });
      else reject(new Error(`Unlighthouse ${signal ? `was killed by ${signal}` : `exited with code ${code ?? 'unknown'}`}`));
    });
  });
}

export async function runPerformanceAudit(options: PerformanceRunOptions): Promise<PerformanceRunResult> {
  const origin = new URL(options.origin);
  if (origin.protocol !== 'https:') throw new Error('Performance origin must use HTTPS');
  const maxRoutes = options.maxRoutes ?? 50;
  const concurrency = options.concurrency ?? 2;
  if (!Number.isInteger(maxRoutes) || maxRoutes < 1 || maxRoutes > 500) throw new Error('maxRoutes must be between 1 and 500');
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 4) throw new Error('concurrency must be between 1 and 4');
  const urls = [...new Set(options.urls.map((value) => {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.origin !== origin.origin || url.username || url.password) throw new Error('Performance URLs must use the configured HTTPS origin');
    url.hash = '';
    return url.toString();
  }))].slice(0, maxRoutes);
  if (!urls.length) throw new Error('Performance audit requires at least one in-scope URL');

  const cacheDir = resolve(options.cacheDir ?? '.cache/unlighthouse');
  await mkdir(cacheDir, { recursive: true, mode: 0o700 });
  await access(cacheDir);
  if (process.platform !== 'win32') {
    const mode = (await stat(cacheDir)).mode & 0o777;
    if ((mode & 0o077) !== 0) throw new Error(`Unlighthouse runtime cache must be private (0700): ${cacheDir}`);
  }
  const rawDir = join(options.outputDir, 'raw', 'unlighthouse');
  await mkdir(rawDir, { recursive: true, mode: 0o700 });
  const configFile = join(options.outputDir, `.unlighthouse-${randomUUID()}.config.ts`);
  const config = {
    site: origin.origin,
    scanner: { samples: 3, maxRoutes, perfConcurrency: concurrency === 1 ? 'serial' : concurrency },
  };
  const sampleCount = 3;
  const toolVersion = '0.20.0';
  const fingerprint = createHash('sha256').update(JSON.stringify({ config, strategy: options.strategy, urls, sampleCount, concurrency, toolVersion })).digest('hex');
  await writeFile(configFile, `export default ${JSON.stringify(config)};\n`, { mode: 0o600, flag: 'wx' });
  let output: { stdout: string; stderr: string };
  try {
    const binary = options.binary ?? process.env.UNLIGHTHOUSE_CI_BIN ?? 'unlighthouse-ci';
    const paths = urls.map((value) => new URL(value).pathname + new URL(value).search).join(',');
    output = await run(binary, ['--config-file', configFile, '--site', origin.origin, '--urls', paths, '--output-path', rawDir, '--samples', String(sampleCount), `--${options.strategy}`, '--disable-sitemap', '--reporter', 'json'], options.outputDir, options.timeoutMs ?? 900_000, cacheDir, options.onLog);
    const ciResult = join(rawDir, 'ci-result.json');
    await access(ciResult).catch(() => { throw new Error('Unlighthouse CI reporter completed without writing ci-result.json'); });
    await writeFile(join(rawDir, 'stdout.log'), output.stdout.slice(0, 2 * 1024 * 1024), { mode: 0o600 });
    await writeFile(join(rawDir, 'stderr.log'), output.stderr.slice(0, 2 * 1024 * 1024), { mode: 0o600 });
  } finally {
    await rm(configFile, { force: true });
  }
  const artifacts = (await listFiles(rawDir)).sort();
  if (!artifacts.length) throw new Error(`Unlighthouse produced no raw artifacts in ${rawDir}`);
  return { strategy: options.strategy, requestedUrls: urls, sampleCount, selectedSample: sampleCount > 1 ? 'median' : 'single', toolVersion, configFingerprint: fingerprint, rawDir, artifacts };
}
