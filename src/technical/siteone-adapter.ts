import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { ToolAdapter } from './tool-adapter.js';

const OUTPUT_LIMIT = 25 * 1024 * 1024;
const LOG_LIMIT = 2 * 1024 * 1024;
export type SiteOneReport = Record<string, unknown> & { crawler: Record<string, unknown>; results: unknown[]; summary: Record<string, unknown>; tables: Record<string, unknown> };
export interface SiteOneRunOptions {
  binary?: string;
  origin: string;
  urls: string[];
  outputDir: string;
  maxVisitedUrls?: number;
  timeoutMs?: number;
  requestTimeoutSeconds?: number;
  onLog?: (chunk: string) => void;
}
export interface SiteOneRunResult { version: string; report: SiteOneReport; rawReportPath: string }

export class SiteOneAdapter implements ToolAdapter<SiteOneRunOptions, SiteOneRunResult> {
  constructor(private readonly configuredBinary?: string) {}

  run(options: SiteOneRunOptions): Promise<SiteOneRunResult> {
    return runSiteOne({ ...options, ...(this.configuredBinary ? { binary: this.configuredBinary } : {}) });
  }
}

export function redactToolOutput(value: string): string {
  return value
    .replace(/--(http-auth|ai-api-key|token|password)(?:=|\s+)\S+/gi, '--$1=[REDACTED]')
    .replace(/((?:api[_-]?key|access[_-]?token|password)\s*[=:]\s*)[^\s,;"']+/gi, '$1[REDACTED]');
}

async function runProcess(command: string, args: string[], timeoutMs: number, cap: number, onLog?: (chunk: string) => void): Promise<{ stdout: string; stderr: string; code: number; timedOut: boolean; outputExceeded: boolean }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let bytes = 0;
    let settled = false;
    let timedOut = false;
    let outputExceeded = false;
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeoutMs);
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    };
    child.stdout.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      onLog?.(redactToolOutput(text));
      bytes += chunk.length;
      if (bytes > cap) { outputExceeded = true; child.kill('SIGKILL'); return; }
      stdout += text;
    });
    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      onLog?.(redactToolOutput(text));
      bytes += chunk.length;
      if (bytes > cap) { outputExceeded = true; child.kill('SIGKILL'); return; }
      stderr += text;
    });
    child.once('error', (error) => fail(error));
    child.once('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ stdout, stderr, code: code ?? 1, timedOut, outputExceeded });
    });
  });
}

function validateTargets(originValue: string, urls: string[], cap: number): string[] {
  const origin = new URL(originValue);
  if (origin.protocol !== 'https:') throw new Error('SiteOne origin must use HTTPS');
  if (!Number.isInteger(cap) || cap < 1 || cap > 1000) throw new Error('SiteOne maxVisitedUrls must be an integer between 1 and 1000');
  if (urls.length < 1 || urls.length > cap) throw new Error(`SiteOne requires between 1 and ${cap} bounded URLs`);
  const unique = new Set<string>();
  for (const value of urls) {
    let url: URL;
    try { url = new URL(value); } catch { throw new Error('Invalid SiteOne URL in the bounded input list'); }
    if (url.protocol !== 'https:' || url.origin !== origin.origin || url.username || url.password) throw new Error('SiteOne URLs must use the configured same HTTPS origin and contain no embedded credentials');
    url.hash = '';
    unique.add(url.toString());
  }
  return [...unique].slice(0, cap);
}

export function resolveSiteOneBinary(override?: string): string {
  if (override) return override;
  if (process.env.SITEONE_CRAWLER_BIN?.trim()) return process.env.SITEONE_CRAWLER_BIN.trim();
  const localBin = resolve(process.cwd(), 'bin', process.platform === 'win32' ? 'siteone-crawler.exe' : 'siteone-crawler');
  if (existsSync(localBin)) return localBin;
  return 'siteone-crawler';
}

export async function runSiteOne(options: SiteOneRunOptions): Promise<SiteOneRunResult> {
  const binary = resolveSiteOneBinary(options.binary);
  const timeoutMs = options.timeoutMs ?? 120_000;
  const maxVisitedUrls = options.maxVisitedUrls ?? 100;
  const requestTimeoutSeconds = options.requestTimeoutSeconds ?? 10;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 600_000) throw new Error('SiteOne timeoutMs must be between 100 and 600000');
  if (!Number.isInteger(requestTimeoutSeconds) || requestTimeoutSeconds < 1 || requestTimeoutSeconds > 60) throw new Error('SiteOne requestTimeoutSeconds must be between 1 and 60');
  const urls = validateTargets(options.origin, options.urls, maxVisitedUrls);
  const outputDir = options.outputDir;
  const rawDir = join(outputDir, 'raw');
  const urlListPath = join(outputDir, `.siteone-urls-${randomUUID()}.txt`);
  const rawReportPath = join(rawDir, 'siteone.json');
  await mkdir(rawDir, { recursive: true, mode: 0o700 });
  const stdoutPath = join(outputDir, 'siteone.stdout.log');
  const stderrPath = join(outputDir, 'siteone.stderr.log');
  let versionResult: { stdout: string; stderr: string; code: number; timedOut: boolean; outputExceeded: boolean };
  try {
    versionResult = await runProcess(binary, ['--version'], 10_000, LOG_LIMIT);
  } catch (error) {
    throw new Error(`SiteOne preflight failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (versionResult.timedOut) throw new Error('SiteOne version check timed out after 10000ms');
  const versionOutput = redactToolOutput(`${versionResult.stdout}\n${versionResult.stderr}`).replace(/\u001b\[[0-9;]*m/g, '').trim();
  const explicitVersion = versionOutput.match(/version\s*:\s*([\w.+-]+)/i)?.[1];
  if (versionResult.outputExceeded || (versionResult.code !== 0 && !explicitVersion)) throw new Error(`SiteOne version check failed: ${versionOutput}`);
  const version = explicitVersion ?? versionOutput.split(/\r?\n/)[0] ?? 'unknown';
  await writeFile(urlListPath, `${urls.join('\n')}\n`, { mode: 0o600, flag: 'wx' });
  const args = [
    `--url-list=${urlListPath}`,
    '--single-page',
    `--max-visited-urls=${maxVisitedUrls}`,
    `--timeout=${requestTimeoutSeconds}`,
    '--output=json',
    `--output-json-file=${rawReportPath}`,
  ];
  try {
    const result = await runProcess(binary, args, timeoutMs, OUTPUT_LIMIT, options.onLog);
    await writeFile(stdoutPath, redactToolOutput(result.stdout.slice(0, LOG_LIMIT)), { mode: 0o600 });
    await writeFile(stderrPath, redactToolOutput(result.stderr.slice(0, LOG_LIMIT)), { mode: 0o600 });
    if (result.timedOut) throw new Error(`SiteOne timed out after ${timeoutMs}ms`);
    if (result.outputExceeded) throw new Error('SiteOne output exceeded the configured capture limit');
    if (result.code !== 0) throw new Error(`SiteOne exited ${result.code}; raw output retained at ${rawReportPath}`);
    let parsed: unknown;
    try { parsed = JSON.parse(await readFile(rawReportPath, 'utf8')); }
    catch { throw new Error(`SiteOne produced malformed JSON; raw output retained at ${rawReportPath}`); }
    const report = parsed as SiteOneReport;
    if (!report || typeof report !== 'object' || !report.crawler || !Array.isArray(report.results) || !report.summary || !report.tables) {
      throw new Error(`SiteOne JSON did not match the supported report contract; raw output retained at ${rawReportPath}`);
    }
    return { version, report, rawReportPath };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!await readFile(stdoutPath, 'utf8').then(() => true).catch(() => false)) await writeFile(stdoutPath, '', { mode: 0o600 });
    if (!await readFile(stderrPath, 'utf8').then(() => true).catch(() => false)) await writeFile(stderrPath, '', { mode: 0o600 });
    throw new Error(redactToolOutput(message));
  } finally {
    await rm(urlListPath, { force: true });
  }
}
