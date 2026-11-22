import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { GscDimension, GscQueryMetadata, GscQueryRequest, GscQueryResult, GscRawRow } from './types.js';

export interface SearchConsoleAdapterOptions {
  fetchFn?: typeof fetch;
  pageSize?: number;
  maxRows?: number;
  initialRetryDelayMs?: number;
  maxRetries?: number;
}

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const GSC_TIMEZONE = 'America/Los_Angeles';
const COVERAGE_LIMITATION_NOTICE =
  'Search Console data reflects top-row aggregated samples; queries and pages below privacy thresholds or long-tail impressions are omitted by Google.';

class NonRetryableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NonRetryableError';
  }
}

export class SearchConsoleAdapter {
  private readonly fetchFn: typeof fetch;
  private readonly pageSize: number;
  private readonly maxRows: number;
  private readonly initialRetryDelayMs: number;
  private readonly maxRetries: number;

  constructor(options: SearchConsoleAdapterOptions = {}) {
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
    this.pageSize = options.pageSize ?? 25000;
    this.maxRows = options.maxRows ?? 100000;
    this.initialRetryDelayMs = options.initialRetryDelayMs ?? 1000;
    this.maxRetries = options.maxRetries ?? 3;
  }

  async query(request: GscQueryRequest): Promise<GscQueryResult> {
    this.validateDate(request.startDate, 'startDate');
    this.validateDate(request.endDate, 'endDate');
    if (request.startDate > request.endDate) {
      throw new Error(`startDate must not be after endDate: ${request.startDate} > ${request.endDate}`);
    }

    const encodedProperty = encodeURIComponent(request.property);
    const endpoint = `https://www.googleapis.com/webmasters/v3/sites/${encodedProperty}/searchAnalytics/query`;
    const dataState = request.dataState ?? 'final';

    const allRows: GscRawRow[] = [];
    let startRow = 0;

    while (startRow < this.maxRows) {
      const rowLimit = Math.min(this.pageSize, this.maxRows - startRow);
      const requestBody = {
        startDate: request.startDate,
        endDate: request.endDate,
        dimensions: request.dimensions,
        startRow,
        rowLimit,
        dataState,
      };

      const responseData = await this.fetchWithRetry(endpoint, request.accessToken, requestBody);
      const pageRows = responseData.rows ?? [];
      allRows.push(...pageRows);

      if (pageRows.length < rowLimit) {
        break;
      }
      startRow += pageRows.length;
    }

    const rawArtifacts = await this.preserveRawResponse(request, allRows);

    const metadata: GscQueryMetadata = {
      property: request.property,
      timezone: GSC_TIMEZONE,
      dataState,
      freshness: new Date().toISOString(),
      coverageLimitation: COVERAGE_LIMITATION_NOTICE,
      totalRows: allRows.length,
    };

    return {
      rows: allRows,
      metadata,
      rawArtifacts,
    };
  }

  private validateDate(date: string, fieldName: string): void {
    if (!DATE_REGEX.test(date)) {
      throw new Error(`${fieldName} must match YYYY-MM-DD: ${date}`);
    }
  }

  private async fetchWithRetry(
    endpoint: string,
    accessToken: string,
    body: Record<string, unknown>
  ): Promise<{ rows?: GscRawRow[]; responseAggregationType?: string }> {
    let attempt = 0;
    let delay = this.initialRetryDelayMs;

    while (attempt <= this.maxRetries) {
      attempt++;
      try {
        const response = await this.fetchFn(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
        });

        if (response.ok) {
          return (await response.json()) as { rows?: GscRawRow[]; responseAggregationType?: string };
        }

        const status = response.status;
        const isRateLimit = status === 429;
        const isTransient = status === 503 || status === 500;

        let errorBody: unknown;
        try {
          errorBody = await response.json();
        } catch {
          errorBody = null;
        }

        const isRateLimitReason =
          typeof errorBody === 'object' &&
          errorBody !== null &&
          JSON.stringify(errorBody).includes('rateLimitExceeded');

        if ((isRateLimit || isTransient || isRateLimitReason) && attempt <= this.maxRetries) {
          await new Promise((resolve) => setTimeout(resolve, delay));
          delay *= 2;
          continue;
        }

        const errMessage = typeof errorBody === 'object' && errorBody !== null
          ? JSON.stringify(errorBody)
          : response.statusText;
        throw new NonRetryableError(`Google Search Console API error (${status}): ${errMessage}`);
      } catch (error) {
        if (error instanceof NonRetryableError || attempt > this.maxRetries) {
          throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, delay));
        delay *= 2;
      }
    }

    throw new Error('Search Console request failed after maximum retries');
  }

  private async preserveRawResponse(request: GscQueryRequest, rows: GscRawRow[]): Promise<string[]> {
    const dataState = request.dataState ?? 'final';
    const dimKey = request.dimensions.join('-') || 'all';
    const relativePath = join('raw', `gsc-${dimKey}-${dataState}-${request.startDate}-${request.endDate}.json`);
    const fullPath = join(request.outputDir, relativePath);

    await mkdir(dirname(fullPath), { recursive: true });
    const tempFile = `${fullPath}.${randomUUID()}.tmp`;
    await writeFile(tempFile, JSON.stringify(rows, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    const { rename } = await import('node:fs/promises');
    await rename(tempFile, fullPath);

    return [relativePath];
  }
}
export { GscDimension, GscQueryMetadata, GscQueryRequest, GscQueryResult, GscRawRow };
