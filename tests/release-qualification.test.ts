import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { redactTokens } from '../src/search/credentials/redact.js';

const workdirs: string[] = [];
const cliPath = resolve('src/cli.ts');
const tsxPath = resolve('node_modules/tsx/dist/cli.mjs');

async function runCli(...args: string[]) {
  const cwd = await mkdtemp(join(tmpdir(), 'seo-rel-qual-'));
  workdirs.push(cwd);
  const result = spawnSync(process.execPath, [tsxPath, cliPath, ...args], { cwd, encoding: 'utf8' });
  return { cwd, ...result };
}

afterEach(async () => {
  await Promise.all(workdirs.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

describe('Release Qualification Suite', () => {
  it('AC-4: verifies GitHub Actions sample workflow configuration', async () => {
    const workflowPath = resolve('.github/workflows/seo-audit.yml');
    const content = await readFile(workflowPath, 'utf8');
    const parsed = parseYaml(content) as Record<string, unknown>;

    // Triggers: push and workflow_dispatch
    const on = parsed.on as Record<string, unknown>;
    expect(on).toBeDefined();
    expect(on.push || (Array.isArray(on) && on.includes('push'))).toBeTruthy();
    expect(on.workflow_dispatch || (Array.isArray(on) && on.includes('workflow_dispatch'))).toBeTruthy();

    // Node.js 24 and artifact upload
    expect(content).toContain('node-version: 24');
    expect(content).toContain('actions/upload-artifact@v4');
    expect(content).toContain('if: always()');
    expect(content).toContain('.seo-data');

    // Failure manifest publication
    expect(content).toContain('if: failure()');
    expect(content).toContain('manifest.json');
  });

  it('AC-5: verifies Lighthouse CI smoke configuration and warning-only assertions', async () => {
    const lighthousercPath = resolve('lighthouserc.json');
    const content = await readFile(lighthousercPath, 'utf8');
    const parsed = JSON.parse(content) as {
      ci: {
        collect?: { url?: string[] };
        assert?: { assertions?: Record<string, unknown[]> };
      };
    };

    expect(parsed.ci).toBeDefined();
    expect(parsed.ci.collect?.url).toBeDefined();
    expect(parsed.ci.collect?.url?.length).toBeGreaterThan(0);

    // Assertions must use warning-only level ('warn') so that failures emit warnings and exit with code 0
    const assertions = parsed.ci.assert?.assertions;
    expect(assertions).toBeDefined();
    for (const [key, rule] of Object.entries(assertions!)) {
      expect(Array.isArray(rule)).toBe(true);
      const level = rule[0];
      expect(level, `Assertion ${key} should use level 'warn'`).toBe('warn');
    }
  });

  it('verifies operational documentation files exist and cover required commands', async () => {
    const requiredDocs = [
      'docs/cli-reference.md',
      'docs/configuration-guide.md',
      'docs/troubleshooting.md',
      'docs/retention.md',
    ];

    for (const doc of requiredDocs) {
      const content = await readFile(resolve(doc), 'utf8');
      expect(content.length).toBeGreaterThan(100);
    }

    const cliRef = await readFile(resolve('docs/cli-reference.md'), 'utf8');
    expect(cliRef).toContain('seo prune');
    expect(cliRef).toContain('--older-than');
    expect(cliRef).toContain('--keep');
    expect(cliRef).toContain('--preview');

    const retentionDoc = await readFile(resolve('docs/retention.md'), 'utf8');
    expect(retentionDoc).toContain('findings.json');
    expect(retentionDoc).toContain('prune');
  });

  it('AC-7 & TR-2: verifies CLI commands, error exits, and clean environment', async () => {
    // Version and help
    const ver = await runCli('--version');
    expect(ver.status).toBe(0);
    expect(ver.stdout).toMatch(/\d+\.\d+\.\d+/);

    const help = await runCli('--help');
    expect(help.status).toBe(0);
    expect(help.stdout).toContain('seo');
    expect(help.stdout).toContain('prune');

    // Tools list
    const tools = await runCli('tools', 'list');
    expect(tools.status).toBe(0);
    expect(tools.stdout).toContain('siteone-crawler');

    // Error code 2 on missing site
    const unknownShow = await runCli('sites', 'show', 'missing-site');
    expect(unknownShow.status).toBe(2);

    const unknownPrune = await runCli('prune', 'missing-site');
    expect(unknownPrune.status).toBe(2);

    // Validation error on negative / non-integer options
    const invalidOlder = await runCli('prune', 'missing-site', '--older-than', '-1');
    expect(invalidOlder.status).toBe(2);

    const invalidKeep = await runCli('prune', 'missing-site', '--keep', 'foo');
    expect(invalidKeep.status).toBe(2);
  });

  it('AC-7 & TR-2: verifies secret and token redaction in logs and error outputs', async () => {
    const mockAccessToken = 'ya29.a0AfH6SM_test_token_sample_1234567890abcdef';
    const mockRefreshToken = '1//0g_test_refresh_token_abcdef123456789';
    const mockClientSecret = 'GOCSPX-sample_client_secret_xyz123';
    const mockApiKey = 'AIzaSySampleApiKey_1234567890abcdefg';

    const testMessage = `Authentication failed: token ${mockAccessToken} with secret ${mockClientSecret} and key ${mockApiKey} (refresh: ${mockRefreshToken})`;
    const redacted = redactTokens(testMessage);

    expect(redacted).not.toContain(mockAccessToken);
    expect(redacted).not.toContain(mockRefreshToken);
    expect(redacted).not.toContain(mockClientSecret);
    expect(redacted).not.toContain(mockApiKey);
    expect(redacted).toContain('[REDACTED]');

    // Verify CLI auth error redaction
    const result = await runCli('auth', 'gsc', 'sizetune', '--client-id', 'test.apps.googleusercontent.com', '--client-secret', mockClientSecret);
    expect(result.stdout).not.toContain(mockClientSecret);
    expect(result.stderr).not.toContain(mockClientSecret);
  });
});
