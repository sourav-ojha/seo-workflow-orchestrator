import { describe, expect, it } from 'vitest';
import { applyUrlFilters } from '../src/discovery/filters.js';
import { inspectTool } from '../src/tools/check.js';

describe('applyUrlFilters', () => {
  it('applies include and exclude glob rules to URL paths', () => {
    const urls = ['https://example.com/tools/a/', 'https://example.com/admin/a/', 'https://example.com/about/'];
    expect(applyUrlFilters(urls, ['/tools/**'], ['/tools/private/**'])).toEqual(['https://example.com/tools/a/']);
  });
});

describe('inspectTool', () => {
  it('returns an unavailable result when the executable cannot be resolved', async () => {
    await expect(inspectTool('missing-seo-tool-executable')).resolves.toMatchObject({ available: false });
  });
});
