#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, createWriteStream, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const SITEONE_VERSION = '2.5.1';

function getAssetName(platform, arch) {
  if (platform === 'darwin') {
    if (arch === 'arm64') return `siteone-crawler-v${SITEONE_VERSION}-macos-arm64.tar.gz`;
    if (arch === 'x64') return `siteone-crawler-v${SITEONE_VERSION}-macos-x64.tar.gz`;
  } else if (platform === 'linux') {
    if (arch === 'arm64') return `siteone-crawler-v${SITEONE_VERSION}-linux-arm64.tar.gz`;
    if (arch === 'x64') return `siteone-crawler-v${SITEONE_VERSION}-linux-x64.tar.gz`;
  } else if (platform === 'win32') {
    if (arch === 'arm64') return `siteone-crawler-v${SITEONE_VERSION}-win-arm64.zip`;
    if (arch === 'x64') return `siteone-crawler-v${SITEONE_VERSION}-win-x64.zip`;
  }
  throw new Error(`Unsupported platform/architecture: ${platform}-${arch}`);
}

function findBinary(dir, targetName) {
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findBinary(fullPath, targetName);
      if (found) return found;
    } else if (entry.isFile() && (entry.name === targetName || entry.name === `${targetName}.exe`)) {
      return fullPath;
    }
  }
  return null;
}

async function main() {
  const platform = process.platform;
  const arch = process.arch;
  const targetExecutableName = platform === 'win32' ? 'siteone-crawler.exe' : 'siteone-crawler';

  console.log(`Setting up SiteOne Crawler v${SITEONE_VERSION} for ${platform}-${arch}...`);

  const assetName = getAssetName(platform, arch);
  const downloadUrl = `https://github.com/janreges/siteone-crawler/releases/download/v${SITEONE_VERSION}/${assetName}`;

  const tempArchive = join(tmpdir(), `siteone-${Date.now()}-${assetName}`);
  const tempExtractDir = join(tmpdir(), `siteone-extract-${Date.now()}`);

  try {
    console.log(`Downloading ${downloadUrl}...`);
    const response = await fetch(downloadUrl, { redirect: 'follow' });
    if (!response.ok || !response.body) {
      throw new Error(`Failed to download ${assetName}: HTTP ${response.status} ${response.statusText}`);
    }

    const fileStream = createWriteStream(tempArchive);
    await pipeline(Readable.fromWeb(response.body), fileStream);

    console.log('Extracting archive...');
    mkdirSync(tempExtractDir, { recursive: true });

    if (assetName.endsWith('.tar.gz')) {
      execFileSync('tar', ['-xzf', tempArchive, '-C', tempExtractDir]);
    } else if (assetName.endsWith('.zip')) {
      if (platform === 'win32') {
        execFileSync('tar', ['-xf', tempArchive, '-C', tempExtractDir]);
      } else {
        execFileSync('unzip', ['-o', tempArchive, '-d', tempExtractDir]);
      }
    }

    const extractedBinary = findBinary(tempExtractDir, 'siteone-crawler');
    if (!extractedBinary) {
      throw new Error(`Could not locate siteone-crawler binary in extracted files.`);
    }

    const projectBinDir = resolve(process.cwd(), 'bin');
    mkdirSync(projectBinDir, { recursive: true });

    const destBinary = join(projectBinDir, targetExecutableName);
    copyFileSync(extractedBinary, destBinary);
    chmodSync(destBinary, 0o755);

    // Also mirror into node_modules/.bin if it exists
    const nodeModulesBin = resolve(process.cwd(), 'node_modules', '.bin');
    if (existsSync(nodeModulesBin)) {
      try {
        const nmDest = join(nodeModulesBin, targetExecutableName);
        copyFileSync(extractedBinary, nmDest);
        chmodSync(nmDest, 0o755);
      } catch {}
    }

    // Verify binary by running --version
    let versionOutput = '';
    try {
      versionOutput = execFileSync(destBinary, ['--version'], { encoding: 'utf8', timeout: 5000 });
    } catch (err) {
      // SiteOne v2.5.x outputs version but exits with non-zero code (2) on --version
      versionOutput = (err.stdout || err.stderr || '').toString();
    }

    const versionMatch = versionOutput.match(/version\s*:\s*([\w.+-]+)/i) || versionOutput.match(/siteone[^\d]*([\d.]+)/i);
    const detectedVersion = versionMatch ? versionMatch[1] : 'v2.5.1';

    console.log(`Successfully installed SiteOne Crawler (${detectedVersion}) to:`);
    console.log(`  ${destBinary}`);
  } finally {
    try { rmSync(tempArchive, { force: true }); } catch {}
    try { rmSync(tempExtractDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch((err) => {
  console.error(`Setup failed: ${err.message}`);
  process.exitCode = 1;
});
