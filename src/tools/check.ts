import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
export interface ToolStatus { name: string; available: boolean; version?: string; error?: string }

export function versionFromNonzeroOutput(output: string): string | undefined {
  const clean = output.replace(/\u001b\[[0-9;]*m/g, '');
  return clean.match(/version\s*:\s*([\w.+-]+)/i)?.[1];
}

export function resolveLocalBinary(name: string): string | undefined {
  if (name === 'siteone-crawler') {
    const localBin = resolve(process.cwd(), 'bin', process.platform === 'win32' ? 'siteone-crawler.exe' : 'siteone-crawler');
    if (existsSync(localBin)) return localBin;
  }
  return undefined;
}

export async function inspectTool(name: string): Promise<ToolStatus> {
  try {
    const configured = name === 'siteone-crawler'
      ? process.env.SITEONE_CRAWLER_BIN?.trim() || resolveLocalBinary(name)
      : undefined;
    const lookup = process.platform === 'win32' ? 'where.exe' : 'which';
    const { stdout } = configured ? { stdout: configured } : await execFileAsync(lookup, [name], { timeout: 2_000, windowsHide: true });
    const executable = stdout.trim().split(/\r?\n/)[0];
    if (!executable) return { name, available: false, error: 'Executable was not found on PATH' };
    try {
      const result = await execFileAsync(executable, ['--version'], { timeout: 3_000, windowsHide: true });
      return { name, available: true, version: (result.stdout || result.stderr).trim().split(/\r?\n/)[0] };
    } catch (error) {
      const commandError = error as NodeJS.ErrnoException & { stdout?: string; stderr?: string };
      if (commandError.code === 'ENOENT' && configured) return { name, available: false, error: 'Configured executable was not found' };
      const version = versionFromNonzeroOutput(`${commandError.stdout ?? ''}\n${commandError.stderr ?? ''}`);
      if (version) return { name, available: true, version };
      return { name, available: true, error: error instanceof Error ? error.message : String(error) };
    }
  } catch {
    return { name, available: false, error: 'Executable was not found on PATH' };
  }
}

export async function inspectTools(): Promise<ToolStatus[]> {
  return Promise.all(['siteone-crawler', 'unlighthouse'].map(inspectTool));
}
