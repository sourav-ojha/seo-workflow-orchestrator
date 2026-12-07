import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CruxAdapter, type CruxQueryRequest } from '../src/performance/crux-adapter.js';

const tempDirs: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('CruxAdapter', () => {
  const sampleUrlRecord = {
    record: {
      key: {
        url: 'https://sizetune.com/',
        formFactor: 'PHONE',
      },
      metrics: {
        largest_contentful_paint: {
          histogram: [
            { start: 0, end: 2500, density: 0.88 },
            { start: 2500, end: 4000, density: 0.08 },
            { start: 4000, density: 0.04 },
          ],
          percentiles: { p75: 1650 },
        },
        interaction_to_next_paint: {
          histogram: [
            { start: 0, end: 200, density: 0.95 },
            { start: 200, end: 500, density: 0.04 },
            { start: 500, density: 0.01 },
          ],
          percentiles: { p75: 80 },
        },
        cumulative_layout_shift: {
          histogram: [
            { start: 0, end: 0.1, density: 0.98 },
            { start: 0.1, end: 0.25, density: 0.01 },
            { start: 0.25, density: 0.01 },
          ],
          percentiles: { p75: '0.002' },
        },
        first_contentful_paint: {
          percentiles: { p75: 1200 },
        },
        experimental_time_to_first_byte: {
          percentiles: { p75: 350 },
        },
      },
      collectionPeriod: {
        firstDate: { year: 2026, month: 10, day: 29 },
        lastDate: { year: 2026, month: 11, day: 25 },
      },
    },
  };

  it('queries URL-level CrUX metrics using API key and parses normalized CWV ratings', async () => {
    const mockFetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => sampleUrlRecord,
    });

    const adapter = new CruxAdapter({ fetchFn: mockFetch as unknown as typeof fetch });
    const result = await adapter.query({
      url: 'https://sizetune.com/',
      apiKey: 'test-api-key',
      formFactor: 'PHONE',
    });

    expect(result.status).toBe('complete');
    expect(result.isOriginFallback).toBe(false);
    expect(result.metrics?.lcpMs).toBe(1650);
    expect(result.metrics?.lcpRating).toBe('good');
    expect(result.metrics?.inpMs).toBe(80);
    expect(result.metrics?.inpRating).toBe('good');
    expect(result.metrics?.cls).toBeCloseTo(0.002);
    expect(result.metrics?.clsRating).toBe('good');
    expect(result.metrics?.fcpMs).toBe(1200);
    expect(result.metrics?.ttfbMs).toBe(350);

    // Verify correct URL and params sent to CrUX API
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [requestUrl, requestInit] = mockFetch.mock.calls[0]!;
    expect(requestUrl).toContain('chromeuxreport.googleapis.com');
    expect(requestUrl).toContain('key=test-api-key');
    const body = JSON.parse(requestInit.body);
    expect(body.url).toBe('https://sizetune.com/');
    expect(body.formFactor).toBe('PHONE');
  });

  it('falls back to origin-level CrUX when URL returns 404 (insufficient traffic)', async () => {
    const sampleOriginRecord = {
      record: {
        key: {
          origin: 'https://vulncon.in',
          formFactor: 'ALL_FORM_FACTORS',
        },
        metrics: {
          largest_contentful_paint: { percentiles: { p75: 2200 } },
          cumulative_layout_shift: { percentiles: { p75: 0.05 } },
          interaction_to_next_paint: { percentiles: { p75: 120 } },
        },
      },
    };

    const mockFetch = vi.fn()
      // First attempt (URL-level) -> 404 not found
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        json: async () => ({ error: { code: 404, message: 'record not found' } }),
      })
      // Second attempt (Origin-level fallback) -> 200 OK
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => sampleOriginRecord,
      });

    const adapter = new CruxAdapter({ fetchFn: mockFetch as unknown as typeof fetch });
    const result = await adapter.query({
      url: 'https://vulncon.in/events/vulncon2027',
      apiKey: 'test-api-key',
      fallbackToOrigin: true,
    });

    expect(result.status).toBe('complete');
    expect(result.isOriginFallback).toBe(true);
    expect(result.metrics?.lcpMs).toBe(2200);
    expect(result.metrics?.cls).toBe(0.05);
    expect(mockFetch).toHaveBeenCalledTimes(2);
    const secondCallBody = JSON.parse(mockFetch.mock.calls[1]![1].body);
    expect(secondCallBody.origin).toBe('https://vulncon.in');
    expect(secondCallBody.url).toBeUndefined();
  });

  it('returns status insufficient_data when both URL and Origin return 404', async () => {
    const mockFetch = vi.fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        json: async () => ({ error: { code: 404, message: 'record not found' } }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        json: async () => ({ error: { code: 404, message: 'record not found' } }),
      });

    const adapter = new CruxAdapter({ fetchFn: mockFetch as unknown as typeof fetch });
    const result = await adapter.query({
      url: 'https://small-site.example/page',
      apiKey: 'test-api-key',
      fallbackToOrigin: true,
    });

    expect(result.status).toBe('insufficient_data');
    expect(result.metrics).toBeUndefined();
  });

  it('supports OAuth Bearer token in Authorization header when API key is not supplied', async () => {
    const mockFetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => sampleUrlRecord,
    });

    const adapter = new CruxAdapter({ fetchFn: mockFetch as unknown as typeof fetch });
    await adapter.query({
      url: 'https://sizetune.com/',
      accessToken: 'oauth-access-token-123',
    });

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [requestUrl, requestInit] = mockFetch.mock.calls[0]!;
    expect(requestUrl).not.toContain('key=');
    expect(requestInit.headers.Authorization).toBe('Bearer oauth-access-token-123');
  });

  it('preserves raw JSON artifact to outputDir when provided', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seo-crux-test-'));
    tempDirs.push(root);

    const mockFetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => sampleUrlRecord,
    });

    const adapter = new CruxAdapter({ fetchFn: mockFetch as unknown as typeof fetch });
    await adapter.query({
      url: 'https://sizetune.com/',
      apiKey: 'test-key',
      outputDir: root,
    });

    const rawFile = await readFile(join(root, 'crux-raw.json'), 'utf8');
    const parsed = JSON.parse(rawFile);
    expect(parsed.record.key.url).toBe('https://sizetune.com/');
  });

  it('handles 403 quota or permission errors cleanly', async () => {
    const mockFetch = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 403,
      statusText: 'Forbidden',
      json: async () => ({
        error: { code: 403, message: 'Chrome UX Report API has not been used in project' },
      }),
    });

    const adapter = new CruxAdapter({ fetchFn: mockFetch as unknown as typeof fetch });
    await expect(
      adapter.query({
        url: 'https://sizetune.com/',
        apiKey: 'invalid-or-disabled-key',
      })
    ).rejects.toThrow(/CrUX API error \(403\)/);
  });
});
