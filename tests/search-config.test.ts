import { describe, expect, it } from 'vitest';
import { siteConfigSchema } from '../src/config/schema.js';

const base = { version: 1, site: { id: 's', name: 'S', domain: 'https://s.example' } };

describe('search config', () => {
  it('is optional and leaves other config untouched', () => {
    expect(siteConfigSchema.parse(base).search).toBeUndefined();
  });
  it('applies defaults', () => {
    const c = siteConfigSchema.parse({ ...base, search: {} });
    expect(c.search?.windowDays).toBe(28);
    expect(c.search?.brandTerms).toEqual([]);
  });
  it('rejects out-of-range windows and unknown threshold keys', () => {
    expect(() => siteConfigSchema.parse({ ...base, search: { windowDays: 3 } })).toThrow();
    expect(() => siteConfigSchema.parse({ ...base, search: { windowDays: 400 } })).toThrow();
    expect(() => siteConfigSchema.parse({ ...base, search: { opportunities: { strikingDistance: { minImpresions: 5 } } } })).toThrow();
    expect(() => siteConfigSchema.parse({ ...base, search: { opportunities: { bogusRule: {} } } })).toThrow();
  });
  it('accepts partial thresholds', () => {
    const c = siteConfigSchema.parse({ ...base, search: { opportunities: { strikingDistance: { minImpressions: 10 } } } });
    expect(c.search?.opportunities?.strikingDistance?.minImpressions).toBe(10);
  });
});
