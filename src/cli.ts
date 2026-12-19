#!/usr/bin/env node
try {
  process.loadEnvFile?.();
} catch {
  // safe fallback: ignore if .env is missing or not supported
}
import { Command } from 'commander';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { stringify, parse } from 'yaml';
import { siteConfigSchema, type SiteConfig } from './config/schema.js';
import { discoverFromSitemaps } from './discovery/sitemap.js';
import { parseUrlList } from './discovery/url-list.js';
import { LocalRunStore } from './storage/local-run-store.js';
import { applyUrlFilters } from './discovery/filters.js';
import { inspectTools } from './tools/check.js';
import { loadSiteConfig, sitesDirectory } from './config/sites.js';
import { loadHandoffInput, renderHandoff } from './reporting/handoff.js';
import { readFindings } from './technical/audit.js';
import { renderCsvReport, renderJsonReport, renderMarkdownReport } from './technical/reports.js';
import { compareLatestPerformance, runPerformanceAuditForSite } from './technical/performance-audit.js';
import { runAuditWorkflow, type WorkflowReporter } from './workflow/runner.js';
import { renderOpportunitiesCsvReport } from './reporting/consolidated-reports.js';
import type { Opportunity } from './search/opportunities/types.js';
import { FileOAuthCredentialStore } from './search/credentials/file-store.js';
import { checkSearchAccess } from './search/credentials/access-check.js';
import { createOAuthAuthorizationUrl, handleOAuthCallbackServer, getRevocationInstructions, exchangeAuthCode } from './search/credentials/oauth-flow.js';
import { validatePropertyFormat, verifyPropertyAccess } from './search/credentials/property-validator.js';
import { redactTokens } from './search/credentials/redact.js';
import { handlePruneCommand } from './commands/prune.js';

const cli = new Command().name('seo').description('Local SEO workflow orchestrator').version('0.1.0')
  .option('--sites-dir <path>', 'directory with site YAML files (env SEO_SITES_DIR, default ./sites)')
  .option('--data-dir <path>', 'directory for run output, overrides storage.path (env SEO_DATA_DIR)')
  .hook('preAction', (command) => {
    const opts = command.optsWithGlobals<{ sitesDir?: string; dataDir?: string }>();
    if (opts.sitesDir) process.env.SEO_SITES_DIR = opts.sitesDir;
    if (opts.dataDir) process.env.SEO_DATA_DIR = opts.dataDir;
  });
cli.command('init').description('Create a starter site configuration').action(async () => {
  const path = resolve('sites/sizetune.yaml');
  await mkdir('sites', { recursive: true });
  try { await readFile(path); console.error(`Configuration already exists: ${path}`); process.exitCode = 1; return; } catch {}
  await writeFile(path, stringify({ version: 1, site: { id: 'sizetune', name: 'SizeTune Staging', domain: 'https://sizetune-staging.subhamojha9.workers.dev/' }, discovery: { sitemap: { enabled: true, urls: ['https://sizetune-staging.subhamojha9.workers.dev/sitemap-index.xml'] }, maxPages: 50 }, storage: { type: 'local', path: '.seo-data' } }), { flag: 'wx' });
  console.log(`Created ${path}`);
});
const config = cli.command('config');
config.command('validate <file>').action(async (file: string) => {
  const result = siteConfigSchema.safeParse(parse(await readFile(file, 'utf8')));
  if (!result.success) { console.error(result.error.message); process.exitCode = 2; return; }
  console.log(`Configuration valid: ${result.data.site.id}`);
});
const sites = cli.command('sites');
sites.command('list').description('List configured sites').action(async () => {
  const directory = sitesDirectory();
  try {
    const files = (await readdir(directory)).filter((file) => /\.ya?ml$/i.test(file));
    for (const file of files) {
      const site = siteConfigSchema.parse(parse(await readFile(resolve(directory, file), 'utf8')));
      console.log(`${site.site.id}\t${site.site.name}\t${site.site.domain}`);
    }
    if (!files.length) console.log('No sites configured. Run `seo init`.');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') { console.log('No sites configured. Run `seo init`.'); return; }
    throw error;
  }
});
sites.command('show <id>').description('Show a configured site').action(async (id: string) => {
  const directory = sitesDirectory();
  let files: string[];
  try { files = (await readdir(directory)).filter((file) => /\.ya?ml$/i.test(file)); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      console.error('No sites configured. Run `seo init` first.');
      process.exitCode = 2;
      return;
    }
    throw error;
  }
  for (const file of files) {
    const site = siteConfigSchema.parse(parse(await readFile(resolve(directory, file), 'utf8')));
    if (site.site.id === id) { console.log(JSON.stringify(site, null, 2)); return; }
  }
  console.error(`Unknown site: ${id}`);
  process.exitCode = 2;
});
const tools = cli.command('tools');
tools.command('list').description('List supported integrations').action(() => {
  console.log('siteone-crawler\tTechnical SEO crawler');
  console.log('unlighthouse\tBulk Lighthouse performance runner');
  console.log('search-console\tGoogle Search Console API');
});
tools.command('check').description('Check integration availability and versions').action(async () => {
  const statuses = await inspectTools();
  for (const item of statuses) console.log(`${item.name}\t${item.available ? item.version ?? 'available; version unknown' : item.error}`);
  if (statuses.some((item) => !item.available)) process.exitCode = 1;
});

const auth = cli.command('auth').description('Manage search and integration credentials');
auth
  .command('gsc <siteId>')
  .description('Authenticate or manage Google Search Console OAuth credentials')
  .option('--client-id <id>', 'Google OAuth Client ID (or GOOGLE_CLIENT_ID env)')
  .option('--client-secret <secret>', 'Google OAuth Client Secret (or GOOGLE_CLIENT_SECRET env)')
  .option('--port <port>', 'Local callback port', '8989')
  .option('--revoke', 'Revoke and delete stored local credentials')
  .option('--status', 'Check stored credential status')
  .action(async (siteId: string, options: { clientId?: string; clientSecret?: string; port?: string; revoke?: boolean; status?: boolean }) => {
    try {
      const site = await loadSiteConfig(siteId);
      const store = new FileOAuthCredentialStore(site.storage.path);

      if (options.revoke) {
        await store.deleteCredentials(site.site.id);
        console.log(`Deleted local Google Search Console credentials for site '${site.site.id}'.`);
        console.log('\nRevocation instructions:');
        console.log(getRevocationInstructions());
        return;
      }

      if (options.status) {
        const tokens = await store.loadCredentials(site.site.id);
        if (!tokens) {
          console.log(`No credentials found for site '${site.site.id}'.`);
          process.exitCode = 1;
          return;
        }
        const expired = tokens.expiresAt ? Date.now() >= tokens.expiresAt : false;
        console.log(`Credentials present for '${site.site.id}'. Status: ${expired ? 'expired (refresh required)' : 'active'}.`);
        console.log(`Scope: ${tokens.scope ?? 'unknown'}`);
        return;
      }

      const clientId = options.clientId || process.env.GOOGLE_CLIENT_ID;
      const clientSecret = options.clientSecret || process.env.GOOGLE_CLIENT_SECRET;

      if (!clientId || !clientSecret) {
        console.error('Missing Google OAuth client credentials. Pass --client-id and --client-secret or set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET environment variables.');
        process.exitCode = 2;
        return;
      }

      const port = Number.parseInt(options.port ?? '8989', 10);
      const redirectUri = `http://127.0.0.1:${port}/oauth/callback`;
      const { url, state } = createOAuthAuthorizationUrl({ clientId, redirectUri });

      console.log('To complete Google Search Console authorization, open the following URL in your browser:');
      console.log(`\n  ${url}\n`);
      console.log(`Waiting for authorization callback on ${redirectUri}...`);

      const serverHandle = handleOAuthCallbackServer({
        expectedState: state,
        port,
        exchangeCode: (code) => exchangeAuthCode(code, clientId, clientSecret, redirectUri),
      });

      const tokens = await serverHandle.result;
      await store.saveCredentials(site.site.id, tokens);
      console.log(`Successfully stored Google Search Console credentials for '${site.site.id}'.`);

      const targetProperty = site.integrations?.searchConsole?.property ?? `sc-domain:${new URL(site.site.domain).hostname}`;
      const verification = await verifyPropertyAccess(targetProperty, tokens.accessToken);
      if (verification.accessible) {
        console.log(`Verified access to Search Console property '${targetProperty}' (permission: ${verification.permissionLevel ?? 'authorized'}).`);
      } else {
        console.warn(`Warning: Property '${targetProperty}' could not be verified automatically: ${verification.error}`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(redactTokens(`Authentication failed: ${message}`));
      process.exitCode = 1;
    }
  });
auth
  .command('check <siteId>')
  .description('Verify Search Console access (service account or OAuth) without running an audit')
  .action(async (siteId: string) => {
    try {
      const site = await loadSiteConfig(siteId);
      const property = site.integrations?.searchConsole?.property ?? `sc-domain:${new URL(site.site.domain).hostname}`;
      const report = await checkSearchAccess(site.storage.path, site.site.id, property);
      if (report.ok) {
        console.log(`✔ ${report.message}`);
      } else {
        console.error(`✖ [${report.failedAt}] ${report.message}`);
        process.exitCode = 1;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(redactTokens(`Access check failed: ${message}`));
      process.exitCode = 1;
    }
  });
cli.command('discover <file>').description('Discover pages from configured sitemaps and an optional URL list').option('--url-list <path>', 'newline-delimited URL list').action(async (file: string, options: { urlList?: string }) => {
  const site = siteConfigSchema.parse(parse(await readFile(file, 'utf8')));
  const store = new LocalRunStore(site.storage.path);
  const run = await store.start(site.site.id);
  const steps: { name: string; status: 'complete' | 'failed'; itemCount?: number; error?: string }[] = [];
  const now = new Date().toISOString();
  try {
    const sitemapUrls = site.discovery.sitemap.enabled
      ? await discoverFromSitemaps(site.discovery.sitemap.urls, site.site.domain, site.discovery.maxPages, site.discovery.include, site.discovery.exclude)
      : [];
    const inventory = new Map(sitemapUrls.map((item) => [item.url, { ...item, firstDiscoveredAt: now, lastSeenAt: now, status: 'discovered' }]));
    if (options.urlList) {
      const listItems = parseUrlList(await readFile(options.urlList, 'utf8'), site.site.domain, site.discovery.maxPages);
      for (const item of listItems) {
        const existing = inventory.get(item.url);
        if (existing) existing.sources = [...new Set([...existing.sources, ...item.sources])];
        else inventory.set(item.url, { ...item, firstDiscoveredAt: now, lastSeenAt: now, status: 'discovered' });
      }
    }
    const values = applyUrlFilters([...inventory.keys()], site.discovery.include, site.discovery.exclude)
      .slice(0, site.discovery.maxPages).map((url) => inventory.get(url)!);
    steps.push({ name: 'discover', status: 'complete', itemCount: values.length });
    await store.writeInventory(run, values);
    await store.finish(run, 'complete', steps);
    console.log(`Discovered ${values.length} URLs. Run: ${run.manifest.runId}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    steps.push({ name: 'discover', status: 'failed', error: message });
    await store.finish(run, 'failed', steps);
    throw error;
  }
});
export function createStreamLineBuffer(onLine: (line: string) => void): {
  feed: (chunk: string) => void;
  flush: () => void;
} {
  let buffer = '';
  let lastWasCR = false;

  return {
    feed(chunk: string) {
      for (let i = 0; i < chunk.length; i++) {
        const char = chunk[i];
        if (char === '\r') {
          lastWasCR = true;
          if (buffer.length > 0) {
            onLine(buffer);
            buffer = '';
          }
        } else if (char === '\n') {
          if (lastWasCR) {
            lastWasCR = false;
          } else {
            if (buffer.length > 0) {
              onLine(buffer);
              buffer = '';
            }
          }
        } else {
          lastWasCR = false;
          buffer += char;
        }
      }
    },
    flush() {
      if (buffer.length > 0) {
        onLine(buffer);
        buffer = '';
      }
      lastWasCR = false;
    },
  };
}

cli.command('audit <siteId>')
  .description('Run an SEO audit (full end-to-end workflow or specific domain)')
  .option('-v, --verbose', 'enable verbose real-time streaming logs from tools')
  .option('--type <type>', 'audit domain (technical, performance, or search)')
  .option('--url-list <path>', 'optional newline-delimited, same-origin URL list')
  .option('--strategy <strategy>', 'lab strategy (mobile or desktop)', 'mobile')
  .action(async (siteId: string, options: { type?: string; urlList?: string; strategy: string; verbose?: boolean }) => {
    try {
      const site = await loadSiteConfig(siteId);

      const lineBuffers = new Map<string, ReturnType<typeof createStreamLineBuffer>>();

      const reporter: WorkflowReporter = {
        onProgress: (_step, message) => {
          console.log(message);
        },
        onLog: (source, chunk) => {
          if (!options.verbose) return;
          try {
            let lineBuf = lineBuffers.get(source);
            if (!lineBuf) {
              lineBuf = createStreamLineBuffer((line) => {
                process.stdout.write(`[${source}] ${line}\n`);
              });
              lineBuffers.set(source, lineBuf);
            }
            lineBuf.feed(chunk);
          } catch {
            // safe error isolation: ignore stream write errors
          }
        },
      };

      try {
        // If no type specified, run full orchestrated workflow
        if (!options.type) {
          const result = await runAuditWorkflow(site, undefined, options.urlList, reporter);
          console.log(`Audit ${result.status}. Run: ${result.runId}. Path: ${result.runPath}`);
          if (result.status !== 'complete') {
            console.error(`Incomplete domains: ${result.incompleteDomains.join(', ')}`);
            for (const [domain, err] of Object.entries(result.errors)) {
              console.error(`  - ${domain}: ${err}`);
            }
            process.exitCode = 1;
          }
          return;
        }

        if (!['technical', 'performance', 'search'].includes(options.type)) {
          console.error(`Unsupported audit type: ${options.type}`);
          process.exitCode = 2;
          return;
        }

        if (options.type === 'performance') {
          if (options.strategy !== 'mobile' && options.strategy !== 'desktop') throw new Error('--strategy must be mobile or desktop');
          const result = await runPerformanceAuditForSite(site, options.strategy, options.urlList, reporter);
          console.log(`Performance audit ${result.status}. Run: ${result.runId}. URLs: ${result.metrics.length}`);
          if (result.status !== 'complete') { console.error('Performance audit is incomplete; this run cannot be used for comparison.'); process.exitCode = 1; }
          return;
        }

        if (options.type === 'technical') {
          // Same pipeline as the full audit minus lab performance and Search Console, so the
          // on-page rules, redirect checks, link graph and schema validation run, not only SiteOne.
          const technicalConfig: SiteConfig = {
            ...site,
            audits: { technical: true, performance: false, searchPerformance: false },
          };
          const result = await runAuditWorkflow(technicalConfig, undefined, options.urlList, reporter);
          console.log(`Audit ${result.status}. Run: ${result.runId}. Findings: ${result.technicalFindings.length}`);
          if (result.status !== 'complete') {
            console.error(`Incomplete domains: ${result.incompleteDomains.join(', ')}`);
            for (const [domain, err] of Object.entries(result.errors)) console.error(`  - ${domain}: ${err}`);
            process.exitCode = 1;
          }
          return;
        }

        if (options.type === 'search') {
          const searchConfig: SiteConfig = {
            ...site,
            audits: { technical: false, performance: false, searchPerformance: true },
          };
          const result = await runAuditWorkflow(searchConfig, undefined, options.urlList, reporter);
          console.log(`Search audit ${result.status}. Run: ${result.runId}. Opportunities: ${result.opportunities.length}`);
          if (result.status !== 'complete') {
            console.error(`Incomplete domains: ${result.incompleteDomains.join(', ')}`);
            process.exitCode = 1;
          }
          return;
        }
      } finally {
        for (const buf of lineBuffers.values()) {
          buf.flush();
        }
      }
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
  });
export async function readLatestOpportunities(site: SiteConfig): Promise<Opportunity[]> {
  const root = resolve(site.storage.path, site.site.id, 'runs');
  const dirs = (await readdir(root, { withFileTypes: true }).catch(() => [])).filter((d) => d.isDirectory()).map((d) => d.name).sort().reverse();
  for (const dir of dirs) {
    try {
      const content = await readFile(join(root, dir, 'opportunities.json'), 'utf8');
      const parsed = JSON.parse(content);
      if (Array.isArray(parsed)) return parsed as Opportunity[];
    } catch {}
  }
  return [];
}

cli.command('opportunities <siteId>')
  .description('Display detected SEO search opportunities')
  .option('--format <format>', 'text, json, or csv', 'text')
  .action(async (siteId: string, options: { format: string }) => {
    try {
      const site = await loadSiteConfig(siteId);
      const opps = await readLatestOpportunities(site);
      if (!opps.length) {
        console.log(`No search opportunities found for site ${siteId}.`);
        return;
      }
      const fmt = options.format.toLowerCase();
      if (fmt === 'json') {
        console.log(JSON.stringify(opps, null, 2));
      } else if (fmt === 'csv') {
        process.stdout.write(renderOpportunitiesCsvReport(opps));
      } else if (fmt === 'table' || fmt === 'text') {
        console.log(`Search Opportunities for ${site.site.name} (${opps.length} found):\n`);
        for (const opp of opps) {
          const target = opp.target.query ? `Query: '${opp.target.query}'` : opp.target.page ? `Page: ${opp.target.page}` : opp.target.pages ? `Pages: ${opp.target.pages.join(', ')}` : 'Site';
          console.log(`[${opp.confidence.toUpperCase()}] ${opp.title} (${opp.id})`);
          console.log(`  Target: ${target}`);
          console.log(`  Explanation: ${opp.explanation}`);
          console.log(`  Action: ${opp.suggestedAction}\n`);
        }
      } else {
        console.error(`Unsupported report format: ${options.format}`);
        process.exitCode = 2;
        return;
      }
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
  });

cli.command('compare <siteId>').description('Compare the two latest complete performance runs').action(async (siteId: string) => {
  try { console.log(JSON.stringify(await compareLatestPerformance(await loadSiteConfig(siteId)), null, 2)); }
  catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
});
cli.command('findings <siteId>').description('List the latest technical findings').action(async (siteId: string) => {
  try { console.log(JSON.stringify(await readFindings(await loadSiteConfig(siteId)), null, 2)); }
  catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
});
cli.command('report <siteId>').description('Render the latest technical findings report')
  .option('--format <format>', 'json, markdown, or csv', 'markdown')
  .action(async (siteId: string, options: { format: string }) => {
    try {
      const findings = await readFindings(await loadSiteConfig(siteId));
      const format = options.format.toLowerCase();
      if (format === 'json') console.log(renderJsonReport(findings));
      else if (format === 'markdown' || format === 'md') console.log(renderMarkdownReport(findings));
      else if (format === 'csv') process.stdout.write(renderCsvReport(findings));
      else { console.error(`Unsupported report format: ${options.format}`); process.exitCode = 2; }
    } catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
  });
cli.command('handoff <siteId>').description('Write a developer handoff (markdown work list) from the latest audit artifacts')
  .option('--out <path>', 'write to a file instead of stdout')
  .action(async (siteId: string, options: { out?: string }) => {
    try {
      const site = await loadSiteConfig(siteId);
      const input = await loadHandoffInput(site, await readFindings(site));
      const markdown = renderHandoff(input);
      if (options.out) { await writeFile(resolve(options.out), markdown); console.log(`Handoff written to ${resolve(options.out)}`); }
      else process.stdout.write(markdown);
    } catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
  });
cli.command('prune <site>')
  .description('Prune historical audit runs older than retention threshold')
  .option('--older-than <days>', 'retention threshold in days (default: 90)')
  .option('--keep <count>', 'minimum number of recent runs to keep (default: 5)')
  .option('--preview', 'preview candidate runs and reclaimable bytes without deleting')
  .option('--dry-run', 'alias for --preview')
  .action(async (site: string, options: { olderThan?: string; keep?: string; preview?: boolean; dryRun?: boolean }) => {
    try {
      await handlePruneCommand(site, options);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
  });

cli.parseAsync().catch((error: unknown) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
