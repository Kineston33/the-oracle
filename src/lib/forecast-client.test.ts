import { afterEach, describe, expect, it, vi } from 'vitest';
import { requestForecast } from './forecast-client';
import { parseForecastResult } from './forecast-contract';

const probability = (p: number) => ({
  probability: p,
  complementProbability: 1 - p,
  logProbability: Math.log(p),
  logComplementProbability: Math.log1p(-p),
  status: p === 0 ? 'exact-zero' : p === 1 ? 'exact-one' : 'interior-normal',
});
const wire = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

function fixture(kind: 'empirical-forecast' | 'structural-baseline-forecast' | 'partial-empirical' | 'partial-baseline' | 'pipeline-abstention') {
  const abstain = kind === 'pipeline-abstention';
  const partial = kind.startsWith('partial-');
  const empirical = kind === 'empirical-forecast' || kind === 'partial-empirical';
  const baseline = kind === 'structural-baseline-forecast' || kind === 'partial-baseline';
  const outcomeKind = abstain ? 'honest-abstention' : partial ? 'partial-execution' : kind;
  const distribution = abstain ? null : baseline ? [probability(0.5), probability(0.5)] : [probability(0.3), probability(0.7)];
  return wire({
    outcomeKind,
    forecastKind: abstain ? 'abstained' : empirical ? 'empirical-forecast' : 'structural-baseline-only',
    isEmpiricalForecast: empirical,
    pipelineStatus: abstain ? 'honest-abstention' : partial ? 'partial-execution' : baseline ? 'structural-baseline-forecast' : 'successful-empirical-forecast',
    partialExecution: partial,
    pipelineInvoked: true,
    pipelineVersion: '2B-1.0.0',
    footingTier: abstain ? 'insufficient-basis-abstain' : baseline ? 'structural-symmetry-baseline-only' : 'defensible-low-confidence-exploratory',
    calibrationStatus: 'unverified-no-out-of-sample-evaluation',
    probabilityDistribution: distribution,
    ...(abstain ? { abstentionReason: 'no-defensible-theoretical-or-empirical-basis' } : {}),
    missingComponents: [], clarifyingQuestions: [],
    aiInterpretation: { invoked: true }, canonicalResolution: { identityComplete: false },
    pipeline: {
      outcomeSpace: { kind: 'binary', outcomeLabels: ['Yes', 'No'], horizonStartsAt: '2026-01-01T00:00:00Z', horizonEndsAt: '2030-12-31T23:59:59Z', eventDefinitionHash: 'sha256:abc' },
      probabilityDistribution: distribution,
      executedAt: '2026-11-27T00:00:00Z', referenceTime: '2026-11-27T00:00:00Z',
      evidenceCollection: { status: empirical ? 'succeeded-with-evidence' : 'succeeded-empty', retrievedEvidenceCount: empirical ? 2 : 0, validatedQuantitativeEvidenceCount: empirical ? 2 : 0, providerReports: [], evidenceReferences: [], assessmentNotes: [] },
      methods: { executedMethodIds: ['structural-uniform-baseline'], skippedMethods: [] },
      uncertaintyDecomposition: null, limitations: ['A limitation'], missingRequirements: [], missingRequirementsByMethod: {},
    },
  });
}

const prePipelineAbstention = {
  outcomeKind: 'honest-abstention', forecastKind: 'abstained', isEmpiricalForecast: false,
  pipelineInvoked: false, pipelineVersion: '2B-1.0.0', footingTier: 'insufficient-basis-abstain',
  probabilityDistribution: null, abstentionReason: 'expired-horizon', missingComponents: ['horizon'],
  clarifyingQuestions: ['When?'], abstentionReasons: ['expired'],
};

function mockJson(body: unknown, status = 200, headers?: Record<string, string>) {
  const mock = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status, headers }));
  vi.stubGlobal('fetch', mock);
  return mock;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('POST forecast client', () => {
  it.each([
    ['empirical-forecast', 'empirical-forecast', true],
    ['structural-baseline-forecast', 'structural-baseline-only', false],
    ['partial-empirical', 'empirical-forecast', true],
    ['partial-baseline', 'structural-baseline-only', false],
    ['pipeline-abstention', 'abstained', false],
  ] as const)('preserves %s and its subtype', async (kind, expectedKind, empirical) => {
    const fetchMock = mockJson(fixture(kind));
    const response = await requestForecast('Will this happen by 2030?');
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][0]).toBe('/v1/forecasts');
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'POST', body: JSON.stringify({ question: 'Will this happen by 2030?' }) });
    expect(response.kind).toBe('result');
    if (response.kind !== 'result') throw new Error('expected result');
    expect(response.result.forecastKind).toBe(expectedKind);
    expect(response.result.isEmpiricalForecast).toBe(empirical);
    expect(response.result.pipeline?.evidenceCollection).toMatchObject({ status: empirical ? 'succeeded-with-evidence' : 'succeeded-empty', evidenceReferences: [] });
    expect(response.result.pipeline?.limitations).toEqual(['A limitation']);
    expect(response.result.calibrationStatus).toBe('unverified-no-out-of-sample-evaluation');
    expect(response.result.partialExecution).toBe(kind.startsWith('partial-'));
    expect(response.result.probabilityDistribution === null).toBe(kind === 'pipeline-abstention');
  });

  it('accepts pre-pipeline abstention without fabricating optional fields', async () => {
    mockJson(prePipelineAbstention);
    const response = await requestForecast('Question');
    expect(response.kind).toBe('result');
    if (response.kind !== 'result') throw new Error('expected result');
    expect(response.result).toMatchObject(prePipelineAbstention);
    expect(response.result.pipeline).toBeUndefined();
    expect(response.result.partialExecution).toBeUndefined();
    expect(response.result.calibrationStatus).toBeUndefined();
  });

  it.each([400, 429, 502, 503, 504])('preserves incomplete HTTP %i errors', async (status) => {
    mockJson({ error: 'upstream', outcomeKind: 'provider-failure', pipelineInvoked: false, retryable: status === 429 }, status);
    expect(await requestForecast('Question')).toMatchObject({ kind: 'http-error', status, error: 'upstream', outcomeKind: 'provider-failure', pipelineInvoked: false });
  });

  it('handles generic HTTP errors without assuming forecast fields', async () => {
    mockJson({ error: 'internal_error' }, 500);
    expect(await requestForecast('Question')).toEqual({ kind: 'http-error', status: 500, error: 'internal_error' });
  });

  it('preserves available failure context without exposing an invalid distribution', async () => {
    mockJson({ outcomeKind: 'pipeline-failure', error: 'scientific_pipeline_execution_failed',
      forecastKind: 'failed', isEmpiricalForecast: false, partialExecution: false, pipelineInvoked: true,
      footingTier: 'insufficient-basis-abstain', calibrationStatus: 'unverified-no-out-of-sample-evaluation',
      probabilityDistribution: null, missingComponents: ['subject'], clarifyingQuestions: [],
      pipeline: { evidenceCollection: { status: 'failed-all-providers', evidenceReferences: [] } },
    }, 500);
    expect(await requestForecast('Question')).toMatchObject({ kind: 'http-error', forecastKind: 'failed',
      probabilityDistribution: null, missingComponents: ['subject'], evidenceCollection: { status: 'failed-all-providers' } });
    mockJson({ probabilityDistribution: [0.5] }, 500);
    expect(await requestForecast('Question')).toEqual({ kind: 'http-error', status: 500 });
  });

  it('uses the longer delay from Retry-After and body, and handles inaccessible headers', async () => {
    mockJson({ retryAfterMs: 8000 }, 429, { 'Retry-After': '5' });
    expect(await requestForecast('Question')).toMatchObject({ kind: 'http-error', retryAfterMs: 8000 });
    mockJson({ retryAfterMs: 9000 }, 429);
    expect(await requestForecast('Question')).toMatchObject({ kind: 'http-error', retryAfterMs: 9000 });
    mockJson({}, 429, { 'Retry-After': '5' });
    expect(await requestForecast('Question')).toMatchObject({ kind: 'http-error', retryAfterMs: 5000 });
  });

  it('handles Retry-After as an HTTP date', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-27T00:00:00Z'));
    mockJson({}, 429, { 'Retry-After': 'Fri, 27 Nov 2026 00:00:10 GMT' });
    expect(await requestForecast('Question')).toMatchObject({ kind: 'http-error', retryAfterMs: 10000 });
  });

  it('distinguishes non-JSON HTTP responses and network failures', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>unavailable</html>', { status: 503 })));
    expect(await requestForecast('Question')).toEqual({ kind: 'non-json', status: 503 });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
    expect(await requestForecast('Question')).toEqual({ kind: 'network-error' });
  });

  it('times out even if fetch ignores abort, without retrying', async () => {
    vi.useFakeTimers();
    const mock = vi.fn().mockImplementation(() => new Promise(() => {}));
    vi.stubGlobal('fetch', mock);
    const pending = requestForecast('Question', { timeoutMs: 1000 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(await pending).toEqual({ kind: 'timeout' });
    expect(mock).toHaveBeenCalledOnce();
    expect(mock.mock.calls[0][1].signal.aborted).toBe(true);
  });

  it('applies the timeout to stalled response-body parsing too', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ status: 200, ok: true, headers: new Headers(), json: () => new Promise(() => {}) }));
    const pending = requestForecast('Question', { timeoutMs: 100 });
    await vi.advanceTimersByTimeAsync(100);
    expect(await pending).toEqual({ kind: 'timeout' });
  });

  it('supports cancellation before and during a request', async () => {
    const mock = vi.fn().mockImplementation(() => new Promise(() => {}));
    vi.stubGlobal('fetch', mock);
    const first = new AbortController();
    first.abort();
    expect(await requestForecast('Question', { signal: first.signal })).toEqual({ kind: 'cancelled' });
    expect(mock).not.toHaveBeenCalled();
    const second = new AbortController();
    const pending = requestForecast('Question', { signal: second.signal });
    second.abort();
    expect(await pending).toEqual({ kind: 'cancelled' });
    expect(mock).toHaveBeenCalledOnce();
  });
});

describe('forecast transport validation', () => {
  function mutableFixture(): Record<string, any> {
    return fixture('empirical-forecast') as Record<string, any>;
  }

  it('rejects invalid probabilities, missing values, and mismatched labels', async () => {
    const variants: Record<string, any>[] = [];
    let data = mutableFixture(); data.probabilityDistribution[0].probability = null; variants.push(data);
    data = mutableFixture(); data.probabilityDistribution[0].probability = 1.2; variants.push(data);
    data = mutableFixture(); delete data.probabilityDistribution[0].probability; variants.push(data);
    data = mutableFixture(); data.pipeline.outcomeSpace.outcomeLabels = ['Yes']; variants.push(data);
    data = mutableFixture(); data.pipeline.outcomeSpace.outcomeLabels = ['Yes', 'No', 'Other']; variants.push(data);
    data = mutableFixture(); data.pipeline.outcomeSpace.outcomeLabels = ['Yes', 'Yes']; variants.push(data);
    data = mutableFixture(); data.probabilityDistribution = null; variants.push(data);
    data = mutableFixture(); data.pipeline.probabilityDistribution[0].probability = 0.4; variants.push(data);
    data = mutableFixture(); data.probabilityDistribution[0].logProbability = null; variants.push(data);
    data = mutableFixture(); data.probabilityDistribution[0].status = 'underflow-to-zero'; variants.push(data);
    data = mutableFixture(); data.footingTier = 'empirically-calibrated-high-evidence'; variants.push(data);
    for (const variant of variants) {
      mockJson(variant);
      expect(await requestForecast('Question')).toEqual({ kind: 'invalid-response', status: 200 });
    }
  });

  it('rejects inconsistent classifications and unknown outcomes', () => {
    const data = mutableFixture();
    data.outcomeKind = 'partial-execution';
    expect(parseForecastResult(data)).toBeNull();
    data.outcomeKind = 'future-unknown-kind';
    expect(parseForecastResult(data)).toBeNull();
    expect(parseForecastResult({ ...prePipelineAbstention, probabilityDistribution: [probability(1)] })).toBeNull();
  });

  it('accepts an aligned non-binary outcome space without assuming Yes/No', () => {
    const data = mutableFixture();
    data.pipeline.outcomeSpace.kind = 'categorical-exhaustive';
    data.pipeline.outcomeSpace.outcomeLabels = ['A', 'B', 'C'];
    data.probabilityDistribution = [probability(0.2), probability(0.3), probability(0.5)];
    data.pipeline.probabilityDistribution = data.probabilityDistribution;
    const result = parseForecastResult(data);
    expect(result?.pipeline?.outcomeSpace.outcomeLabels).toEqual(['A', 'B', 'C']);
    expect(result?.probabilityDistribution).toHaveLength(3);
  });

  it('accepts exact extremes after JSON serialization without fabricating log values', () => {
    const data = mutableFixture();
    data.probabilityDistribution = wire([probability(0), probability(1)]);
    data.pipeline.probabilityDistribution = data.probabilityDistribution;
    const result = parseForecastResult(data);
    expect(result?.probabilityDistribution?.[0].logProbability).toBeNull();
    expect(result?.probabilityDistribution?.[1].logComplementProbability).toBeNull();
    expect(result?.probabilityDistribution?.map((p) => p.probability)).toEqual([0, 1]);
  });

  it('preserves underflow and saturation statuses without treating them as exact certainty', () => {
    const data = mutableFixture();
    data.probabilityDistribution = [
      { probability: 0, complementProbability: 1, logProbability: -800, logComplementProbability: 0, status: 'underflow-to-zero' },
      { probability: 1, complementProbability: 0, logProbability: 0, logComplementProbability: -800, status: 'saturated-to-one' },
    ];
    data.pipeline.probabilityDistribution = data.probabilityDistribution;
    expect(parseForecastResult(data)?.probabilityDistribution?.map((p) => p.status)).toEqual(['underflow-to-zero', 'saturated-to-one']);
  });
});
