import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  CruxQueryRequest,
  CruxQueryResult,
  CruxRawResponse,
  CruxNormalizedMetrics,
  CwvRating,
} from './crux-types.js';

export * from './crux-types.js';

export interface CruxAdapterOptions {
  fetchFn?: typeof fetch;
  initialRetryDelayMs?: number;
  maxRetries?: number;
}

export class CruxAdapter {
  private readonly fetchFn: typeof fetch;
  private readonly initialRetryDelayMs: number;
  private readonly maxRetries: number;

  constructor(options: CruxAdapterOptions = {}) {
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
    this.initialRetryDelayMs = options.initialRetryDelayMs ?? 1000;
    this.maxRetries = options.maxRetries ?? 2;
  }

  async query(request: CruxQueryRequest): Promise<CruxQueryResult> {
    const targetUrl = request.url;
    const targetOrigin = request.origin ?? (targetUrl ? new URL(targetUrl).origin : undefined);
    const formFactor = request.formFactor ?? 'ALL_FORM_FACTORS';

    if (!targetUrl && !targetOrigin) {
      throw new Error('Must provide either url or origin for CrUX query');
    }

    // Try URL-level query first if provided
    if (targetUrl) {
      const urlResponse = await this.executeCruxApiRequest({
        target: { url: targetUrl },
        formFactor,
        apiKey: request.apiKey,
        accessToken: request.accessToken,
      });

      if (urlResponse.ok && urlResponse.data.record) {
        if (request.outputDir) {
          await this.saveRawArtifact(request.outputDir, urlResponse.data);
        }
        return {
          target: targetUrl,
          status: 'complete',
          isOriginFallback: false,
          formFactor,
          metrics: this.normalizeCruxMetrics(urlResponse.data),
          raw: urlResponse.data,
        };
      }

      // If URL returns 404 and fallbackToOrigin is enabled, try Origin query
      if (urlResponse.status === 404 && request.fallbackToOrigin !== false && targetOrigin) {
        const originResponse = await this.executeCruxApiRequest({
          target: { origin: targetOrigin },
          formFactor,
          apiKey: request.apiKey,
          accessToken: request.accessToken,
        });

        if (originResponse.ok && originResponse.data.record) {
          if (request.outputDir) {
            await this.saveRawArtifact(request.outputDir, originResponse.data);
          }
          return {
            target: targetOrigin,
            status: 'complete',
            isOriginFallback: true,
            formFactor,
            metrics: this.normalizeCruxMetrics(originResponse.data),
            raw: originResponse.data,
          };
        }

        if (originResponse.status === 404) {
          return {
            target: targetUrl,
            status: 'insufficient_data',
            isOriginFallback: true,
            formFactor,
          };
        }
      }

      if (urlResponse.status === 404) {
        return {
          target: targetUrl,
          status: 'insufficient_data',
          isOriginFallback: false,
          formFactor,
        };
      }
    }

    // Query directly by origin if no URL specified
    if (targetOrigin) {
      const originResponse = await this.executeCruxApiRequest({
        target: { origin: targetOrigin },
        formFactor,
        apiKey: request.apiKey,
        accessToken: request.accessToken,
      });

      if (originResponse.ok && originResponse.data.record) {
        if (request.outputDir) {
          await this.saveRawArtifact(request.outputDir, originResponse.data);
        }
        return {
          target: targetOrigin,
          status: 'complete',
          isOriginFallback: false,
          formFactor,
          metrics: this.normalizeCruxMetrics(originResponse.data),
          raw: originResponse.data,
        };
      }

      if (originResponse.status === 404) {
        return {
          target: targetOrigin,
          status: 'insufficient_data',
          isOriginFallback: false,
          formFactor,
        };
      }
    }

    return {
      target: targetUrl ?? targetOrigin ?? '',
      status: 'insufficient_data',
      isOriginFallback: false,
      formFactor,
    };
  }

  private async executeCruxApiRequest(options: {
    target: { url?: string; origin?: string };
    formFactor: string;
    apiKey?: string;
    accessToken?: string;
  }): Promise<{ ok: boolean; status: number; data: CruxRawResponse }> {
    const endpoint = options.apiKey
      ? `https://chromeuxreport.googleapis.com/v1/records:queryRecord?key=${encodeURIComponent(options.apiKey)}`
      : 'https://chromeuxreport.googleapis.com/v1/records:queryRecord';

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (options.accessToken) {
      headers['Authorization'] = `Bearer ${options.accessToken}`;
    }

    const body: Record<string, unknown> = {
      ...options.target,
    };
    if (options.formFactor && options.formFactor !== 'ALL_FORM_FACTORS') {
      body.formFactor = options.formFactor;
    }

    let lastError: unknown;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        const response = await this.fetchFn(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
        });

        const data = (await response.json()) as CruxRawResponse;

        if (response.status === 404) {
          return { ok: false, status: 404, data };
        }

        if (response.status === 403) {
          throw new Error(`CrUX API error (403): ${data.error?.message ?? response.statusText}`);
        }

        if (!response.ok) {
          if (response.status >= 500 && attempt < this.maxRetries) {
            await this.sleep(this.initialRetryDelayMs * Math.pow(2, attempt));
            continue;
          }
          throw new Error(`CrUX API error (${response.status}): ${data.error?.message ?? response.statusText}`);
        }

        return { ok: true, status: response.status, data };
      } catch (err) {
        lastError = err;
        if (attempt < this.maxRetries && !(err instanceof Error && err.message.includes('403'))) {
          await this.sleep(this.initialRetryDelayMs * Math.pow(2, attempt));
          continue;
        }
        break;
      }
    }

    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  private normalizeCruxMetrics(raw: CruxRawResponse): CruxNormalizedMetrics {
    const metrics = raw.record?.metrics ?? {};
    const result: CruxNormalizedMetrics = {};

    // LCP
    if (metrics.largest_contentful_paint?.percentiles?.p75 !== undefined) {
      const val = Number(metrics.largest_contentful_paint.percentiles.p75);
      result.lcpMs = val;
      result.lcpRating = this.getRating(val, 2500, 4000);
    }

    // INP
    if (metrics.interaction_to_next_paint?.percentiles?.p75 !== undefined) {
      const val = Number(metrics.interaction_to_next_paint.percentiles.p75);
      result.inpMs = val;
      result.inpRating = this.getRating(val, 200, 500);
    }

    // CLS
    if (metrics.cumulative_layout_shift?.percentiles?.p75 !== undefined) {
      const val = Number(metrics.cumulative_layout_shift.percentiles.p75);
      result.cls = val;
      result.clsRating = this.getRating(val, 0.1, 0.25);
    }

    // FCP
    if (metrics.first_contentful_paint?.percentiles?.p75 !== undefined) {
      const val = Number(metrics.first_contentful_paint.percentiles.p75);
      result.fcpMs = val;
      result.fcpRating = this.getRating(val, 1800, 3000);
    }

    // TTFB
    if (metrics.experimental_time_to_first_byte?.percentiles?.p75 !== undefined) {
      const val = Number(metrics.experimental_time_to_first_byte.percentiles.p75);
      result.ttfbMs = val;
      result.ttfbRating = this.getRating(val, 800, 1800);
    }

    // Collection period
    const cp = raw.record?.collectionPeriod;
    if (cp?.firstDate && cp?.lastDate) {
      result.collectionPeriod = {
        startDate: `${cp.firstDate.year}-${String(cp.firstDate.month).padStart(2, '0')}-${String(cp.firstDate.day).padStart(2, '0')}`,
        endDate: `${cp.lastDate.year}-${String(cp.lastDate.month).padStart(2, '0')}-${String(cp.lastDate.day).padStart(2, '0')}`,
      };
    }

    return result;
  }

  private getRating(value: number, goodMax: number, poorMin: number): CwvRating {
    if (value <= goodMax) return 'good';
    if (value <= poorMin) return 'needs_improvement';
    return 'poor';
  }

  private async saveRawArtifact(dir: string, data: CruxRawResponse): Promise<void> {
    await writeFile(join(dir, 'crux-raw.json'), JSON.stringify(data, null, 2), 'utf8');
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
