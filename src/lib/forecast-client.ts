import { getOracleApiBaseUrl } from './api-client';
import { parseForecastResult, type ForecastResult } from './forecast-contract';

export type ForecastClientResponse =
  | { readonly kind: 'result'; readonly status: number; readonly result: ForecastResult }
  | { readonly kind: 'http-error'; readonly status: number; readonly outcomeKind?: string;
      readonly error?: string; readonly message?: string; readonly retryable?: boolean;
      readonly pipelineInvoked?: boolean; readonly retryAfterMs?: number;
      readonly forecastKind?: string; readonly isEmpiricalForecast?: boolean; readonly partialExecution?: boolean;
      readonly footingTier?: string; readonly calibrationStatus?: string; readonly probabilityDistribution?: null;
      readonly abstentionReason?: string; readonly missingComponents?: readonly string[];
      readonly clarifyingQuestions?: readonly string[]; readonly evidenceCollection?: Readonly<Record<string, unknown>> }
  | { readonly kind: 'non-json'; readonly status: number; readonly retryAfterMs?: number }
  | { readonly kind: 'invalid-response'; readonly status: number }
  | { readonly kind: 'network-error' | 'timeout' | 'cancelled' };

export interface ForecastRequestOptions {
  /** Deadline for both fetch and response-body parsing; omitted means no client deadline. */
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function retryAfterHeaderMs(value: string | null, now: number): number | undefined {
  if (value === null) return undefined; // The header may not be exposed by CORS.
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) {
    const ms = Number(trimmed) * 1000;
    return Number.isFinite(ms) ? ms : undefined;
  }
  const timestamp = Date.parse(trimmed);
  return Number.isFinite(timestamp) ? Math.max(0, timestamp - now) : undefined;
}

/** Never retries or publishes; an aborted request may already have incurred upstream cost. */
export async function requestForecast(
  question: string,
  options: ForecastRequestOptions = {},
): Promise<ForecastClientResponse> {
  if (options.timeoutMs !== undefined && (!Number.isFinite(options.timeoutMs) || options.timeoutMs < 0)) {
    throw new RangeError('timeoutMs must be a finite, non-negative number');
  }
  if (options.signal?.aborted) return { kind: 'cancelled' };

  const controller = new AbortController();
  let reason: 'timeout' | 'cancelled' | undefined;
  let rejectAbort: ((error: Error) => void) | undefined;
  const aborted = new Promise<never>((_, reject) => { rejectAbort = reject; });
  const abort = (why: 'timeout' | 'cancelled') => {
    if (reason) return;
    reason = why;
    controller.abort();
    rejectAbort?.(new Error(why));
  };
  const onCancel = () => abort('cancelled');
  options.signal?.addEventListener('abort', onCancel, { once: true });
  const timer = options.timeoutMs === undefined ? undefined : setTimeout(() => abort('timeout'), options.timeoutMs);

  try {
    const operation = async (): Promise<ForecastClientResponse> => {
      const response = await fetch(`${getOracleApiBaseUrl()}/v1/forecasts`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ question }),
        signal: controller.signal,
      });
      const headerDelay = retryAfterHeaderMs(response.headers.get('Retry-After'), Date.now());
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        return { kind: 'non-json', status: response.status, ...(headerDelay !== undefined ? { retryAfterMs: headerDelay } : {}) };
      }
      if (!response.ok) {
        const info = record(body) ? body : {};
        const bodyDelay = typeof info.retryAfterMs === 'number' && Number.isFinite(info.retryAfterMs) && info.retryAfterMs >= 0
          ? info.retryAfterMs : undefined;
        const retryAfterMs = headerDelay === undefined ? bodyDelay : bodyDelay === undefined ? headerDelay : Math.max(headerDelay, bodyDelay);
        const pipeline = record(info.pipeline) ? info.pipeline : undefined;
        return {
          kind: 'http-error', status: response.status,
          ...(typeof info.outcomeKind === 'string' ? { outcomeKind: info.outcomeKind } : {}),
          ...(typeof info.error === 'string' ? { error: info.error } : {}),
          ...(typeof info.message === 'string' ? { message: info.message } : {}),
          ...(typeof info.retryable === 'boolean' ? { retryable: info.retryable } : {}),
          ...(typeof info.pipelineInvoked === 'boolean' ? { pipelineInvoked: info.pipelineInvoked } : {}),
          ...(typeof info.forecastKind === 'string' ? { forecastKind: info.forecastKind } : {}),
          ...(typeof info.isEmpiricalForecast === 'boolean' ? { isEmpiricalForecast: info.isEmpiricalForecast } : {}),
          ...(typeof info.partialExecution === 'boolean' ? { partialExecution: info.partialExecution } : {}),
          ...(typeof info.footingTier === 'string' ? { footingTier: info.footingTier } : {}),
          ...(typeof info.calibrationStatus === 'string' ? { calibrationStatus: info.calibrationStatus } : {}),
          ...(info.probabilityDistribution === null ? { probabilityDistribution: null } : {}),
          ...(typeof info.abstentionReason === 'string' ? { abstentionReason: info.abstentionReason } : {}),
          ...(Array.isArray(info.missingComponents) && info.missingComponents.every((x: unknown) => typeof x === 'string') ? { missingComponents: info.missingComponents } : {}),
          ...(Array.isArray(info.clarifyingQuestions) && info.clarifyingQuestions.every((x: unknown) => typeof x === 'string') ? { clarifyingQuestions: info.clarifyingQuestions } : {}),
          ...(pipeline && record(pipeline.evidenceCollection) ? { evidenceCollection: pipeline.evidenceCollection } : {}),
          ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
        };
      }
      const result = parseForecastResult(body);
      return result ? { kind: 'result', status: response.status, result } : { kind: 'invalid-response', status: response.status };
    };
    return await Promise.race([operation(), aborted]);
  } catch {
    return { kind: reason ?? 'network-error' };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    options.signal?.removeEventListener('abort', onCancel);
  }
}
