#!/usr/bin/env node
import { Command } from 'commander';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { stringify, parse } from 'yaml';
import { siteConfigSchema } from './config/schema.js';
import { discoverFromSitemaps } from './discovery/sitemap.js';
import { parseUrlList } from './discovery/url-list.js';
import { LocalRunStore } from './storage/local-run-store.js';
import { applyUrlFilters } from './discovery/filters.js';
import { inspectTools } from './tools/check.js';

const cli = new Command().name('seo').description('Local SEO workflow orchestrator').version('0.1.0');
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
  const directory = resolve('sites');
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
  const directory = resolve('sites');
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
});
tools.command('check').description('Check integration availability and versions').action(async () => {
  const statuses = await inspectTools();
  for (const item of statuses) console.log(`${item.name}\t${item.available ? item.version ?? 'available; version unknown' : item.error}`);
  if (statuses.some((item) => !item.available)) process.exitCode = 1;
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
cli.parseAsync().catch((error: unknown) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
