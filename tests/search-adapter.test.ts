import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SearchConsoleAdapter, type GscQueryRequest } from '../src/search/adapter/gsc-adapter.js';

const tempDirs: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('SearchConsoleAdapter', () => {
  it('executes query plan with bounded pagination across multiple pages', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seo-gsc-adapter-'));
    tempDirs.push(root);

    const firstPageRows = Array.from({ length: 25 }, (_, i) => ({
      keys: [`query-${i}`],
      clicks: 10,
      impressions: 100,
      ctr: 0.1,
      position: 5,
    }));
    const secondPageRows = Array.from({ length: 10 }, (_, i) => ({
      keys: [`query-${25 + i}`],
      clicks: 5,
      impressions: 50,
      ctr: 0.1,
      position: 7,
    }));

    const mockFetch = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ rows: firstPageRows, responseAggregationType: 'byPage' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ rows: secondPageRows, responseAggregationType: 'byPage' }),
      });

    const adapter = new SearchConsoleAdapter({
      fetchFn: mockFetch as unknown as typeof fetch,
      pageSize: 25,
      maxRows: 50,
    });

    const result = await adapter.query({
      property: 'sc-domain:sizetune.com',
      accessToken: 'mock-valid-token',
      startDate: '2026-10-25',
      endDate: '2026-11-21',
      dimensions: ['query'],
      outputDir: root,
    });

    expect(result.rows).toHaveLength(35);
    expect(mockFetch).toHaveBeenCalledTimes(2);

    // Verify first request startRow=0, second request startRow=25
    const firstCall = mockFetch.mock.calls[0];
    const secondCall = mockFetch.mock.calls[1];
    expect(firstCall).toBeDefined();
    expect(secondCall).toBeDefined();
    const firstBody = JSON.parse(firstCall![1].body);
    const secondBody = JSON.parse(secondCall![1].body);
    expect(firstBody.startRow).toBe(0);
    expect(firstBody.rowLimit).toBe(25);
    expect(secondBody.startRow).toBe(25);

    // Verify raw artifact preservation
    expect(result.rawArtifacts.length).toBeGreaterThanOrEqual(1);
    const rawPath = result.rawArtifacts[0]!;
    const rawContent = await readFile(join(root, rawPath), 'utf8');
    const parsedRaw = JSON.parse(rawContent);
    expect(parsedRaw.length).toBe(35);
  });

  it('retries with exponential backoff on 429 and rateLimitExceeded errors', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seo-gsc-adapter-'));
    tempDirs.push(root);

    const mockFetch = vi.fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        statusText: 'Too Many Requests',
        json: async () => ({ error: { message: 'Quota exceeded', code: 429, errors: [{ reason: 'rateLimitExceeded' }] } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          rows: [{ keys: ['keyword'], clicks: 20, impressions: 200, ctr: 0.1, position: 3 }],
        }),
      });

    const adapter = new SearchConsoleAdapter({
      fetchFn: mockFetch as unknown as typeof fetch,
      initialRetryDelayMs: 10, // Fast delay for tests
      maxRetries: 3,
    });

    const result = await adapter.query({
      property: 'sc-domain:sizetune.com',
      accessToken: 'mock-valid-token',
      startDate: '2026-10-25',
      endDate: '2026-11-21',
      dimensions: ['query'],
      outputDir: root,
    });

    expect(result.rows).toHaveLength(1);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('fails immediately without retrying on non-retryable 4xx client errors like 403 Forbidden', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seo-gsc-adapter-'));
    tempDirs.push(root);

    const mockFetch = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 403,
      statusText: 'Forbidden',
      json: async () => ({ error: { message: 'User does not have access to property', code: 403 } }),
    });

    const adapter = new SearchConsoleAdapter({
      fetchFn: mockFetch as unknown as typeof fetch,
      initialRetryDelayMs: 10,
      maxRetries: 3,
    });

    await expect(
      adapter.query({
        property: 'sc-domain:sizetune.com',
        accessToken: 'mock-valid-token',
        startDate: '2026-10-25',
        endDate: '2026-11-21',
        dimensions: ['query'],
        outputDir: root,
      })
    ).rejects.toThrow(/Google Search Console API error \(403\)/);

    // Must NOT have retried
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('handles empty responses and omitted date rows gracefully', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seo-gsc-adapter-'));
    tempDirs.push(root);

    const mockFetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({}), // Empty response without 'rows' key
    });

    const adapter = new SearchConsoleAdapter({
      fetchFn: mockFetch as unknown as typeof fetch,
    });

    const result = await adapter.query({
      property: 'sc-domain:sizetune.com',
      accessToken: 'mock-valid-token',
      startDate: '2026-10-25',
      endDate: '2026-11-21',
      dimensions: ['date'],
      outputDir: root,
    });

    expect(result.rows).toEqual([]);
    expect(result.metadata.totalRows).toBe(0);
  });

  it('includes timezone metadata, dataState, and top-row coverage limitation notice', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seo-gsc-adapter-'));
    tempDirs.push(root);

    const mockFetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        rows: [{ keys: ['compress images'], clicks: 50, impressions: 500, ctr: 0.1, position: 4.2 }],
      }),
    });

    const adapter = new SearchConsoleAdapter({
      fetchFn: mockFetch as unknown as typeof fetch,
    });

    const result = await adapter.query({
      property: 'sc-domain:sizetune.com',
      accessToken: 'mock-valid-token',
      startDate: '2026-10-25',
      endDate: '2026-11-21',
      dimensions: ['query'],
      dataState: 'final',
      outputDir: root,
    });

    expect(result.metadata.property).toBe('sc-domain:sizetune.com');
    expect(result.metadata.timezone).toBe('America/Los_Angeles');
    expect(result.metadata.dataState).toBe('final');
    expect(result.metadata.coverageLimitation).toMatch(/top-row aggregated sample/i);
    expect(result.metadata.freshness).toBeDefined();
  });

  it('validates date boundaries and rejects invalid date formats', async () => {
    const adapter = new SearchConsoleAdapter();

    await expect(
      adapter.query({
        property: 'sc-domain:sizetune.com',
        accessToken: 'mock-token',
        startDate: 'invalid-date',
        endDate: '2026-11-21',
        dimensions: ['query'],
        outputDir: tmpdir(),
      })
    ).rejects.toThrow(/YYYY-MM-DD/);

    await expect(
      adapter.query({
        property: 'sc-domain:sizetune.com',
        accessToken: 'mock-token',
        startDate: '2026-11-25',
        endDate: '2026-11-21',
        dimensions: ['query'],
        outputDir: tmpdir(),
      })
    ).rejects.toThrow(/startDate must not be after endDate/);
  });
});
