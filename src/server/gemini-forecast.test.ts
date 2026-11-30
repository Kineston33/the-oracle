/**
 * Automated Unit & HTTP Integration Tests for Stage 2B-2A:
 * Server-Side Gemini Provider (`@google/genai`) + Canonical Resolution +
 * Real `runScientificForecastPipeline` Backend Wiring.
 *
 * All Gemini calls are deterministically mocked in-process — zero real API
 * keys are stored or transmitted and zero external Gemini API calls occur.
 */

import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { ApiError } from '@google/genai';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveCanonicalQuestion } from '../data/question-resolver.ts';
import { predictionRecords } from '../data/records.ts';
import type { PredictionRecord } from '../data/types.ts';
import type { EvidenceHarvestResult } from './evidence-harvester.ts';
import type { OutcomeSpaceDescriptor } from './forecast-types.ts';
import {
  DEFAULT_GEMINI_ATTEMPT_TIMEOUT_MS,
  DEFAULT_GEMINI_COOLDOWN_FALLBACK_MS,
  DEFAULT_GEMINI_MAX_ATTEMPTS,
  DEFAULT_GEMINI_MAX_OUTPUT_TOKENS,
  DEFAULT_GEMINI_MAX_RPM,
  DEFAULT_GEMINI_MIN_INTERVAL_MS,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_GEMINI_RATE_LIMIT_WINDOW_MS,
  DEFAULT_GEMINI_RETRY_INITIAL_DELAY_MS,
  DEFAULT_GEMINI_RETRY_MAX_DELAY_MS,
  DEFAULT_GEMINI_THINKING_LEVEL,
  DEFAULT_GEMINI_TIMEOUT_MS,
  GeminiQuestionInterpreter,
  InMemoryGeminiRateLimiter,
  MAX_GEMINI_MAX_ATTEMPTS,
  MAX_GEMINI_MAX_OUTPUT_TOKENS,
  MAX_GEMINI_TIMEOUT_MS,
  MIN_GEMINI_MAX_OUTPUT_TOKENS,
  MIN_GEMINI_TIMEOUT_MS,
  QuestionInterpretationError,
  createGeminiQuestionInterpreterFromEnv,
  createOracleApiServer,
  createPassthroughGeminiRateLimiter,
  createTrustedEvidenceVerifier,
  createTrustedStructuralSymmetryVerifier,
  executeScientificMethod,
  isGemini38FlashModel,
  isGeminiDeprecatedSamplingModel,
  normalizeConditionNumber,
  normalizeConditionUnit,
  normalizeGeminiThinkingLevel,
  readGeminiConfigFromEnv,
  readGeminiRateLimitConfigFromEnv,
  redactProviderSecrets,
  redactSecrets,
  resolveCanonicalWithInterpretation,
  supportsGeminiThinkingLevel,
  validateAndCanonicalizeCondition,
  validateQuestionInterpretationPayload,
  type ForecastPipelineRequest,
  type GeminiClientLike,
  type PostgresPublicationRegistry,
  type QuestionInterpretation,
  type QuestionInterpreterProvider,
  type StructuralSymmetryContract,
} from './index.ts';

const FIXED_NOW = '2026-11-27T12:00:00Z';

function buildValidGeminiJsonPayload(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    isForecastableProposition: true,
    canonicalQuestionDraft:
      'Will global stationary battery storage exceed 1000 GW before 2031 according to the International Energy Agency?',
    category: 'technology',
    categoryRationale: 'Grid-scale battery storage deployment falls under technology.',
    subject: {
      id: 'battery-storage',
      label: 'Global stationary battery storage',
      namespace: 'subject',
      resolved: true,
      ambiguityNote: null,
    },
    event: {
      id: 'installed-capacity-threshold',
      label: 'Installed capacity threshold',
      namespace: 'event',
      resolved: true,
      ambiguityNote: null,
    },
    condition: {
      id: 'gt-1000-gw',
      label: 'Exceeds 1000 GW',
      operator: 'gt',
      thresholdValue: '1000',
      unit: 'gw',
      resolved: true,
      ambiguityNote: null,
    },
    geographicScope: {
      id: 'global',
      label: 'Global',
      namespace: 'scope',
      resolved: true,
      ambiguityNote: null,
    },
    timeHorizon: {
      label: 'Through 2030',
      startsAt: '2026-01-01T00:00:00Z',
      endsAt: '2030-12-31T23:59:59Z',
      year: 2030,
      resolved: true,
      ambiguityNote: null,
    },
    resolutionDate: {
      isoDateTime: '2030-12-31T23:59:59Z',
      resolved: true,
      ambiguityNote: null,
    },
    decidingAuthority: {
      id: 'iea',
      label: 'International Energy Agency (IEA)',
      namespace: 'authority',
      resolved: true,
      ambiguityNote: null,
    },
    missingComponents: [],
    ambiguousComponents: [],
    clarifyingQuestions: [],
    normalizedSearchQuery: 'global stationary battery storage 1000 GW IEA 2030',
    interpretationLimitations: [
      'Linguistic interpretation parses user intent only and asserts no statistical claim.',
    ],
    ...overrides,
  };
}

function createMockGeminiClient(
  handler: Parameters<GeminiClientLike['models']['generateContent']>[0] extends never
    ? never
    : (
        params: Parameters<GeminiClientLike['models']['generateContent']>[0],
      ) => Promise<Awaited<ReturnType<GeminiClientLike['models']['generateContent']>>>,
): GeminiClientLike {
  return {
    models: {
      generateContent: handler,
    },
  };
}

function createStubRegistry(options?: {
  officialRecords?: readonly PredictionRecord[];
  byIdentity?: ReadonlyMap<string, PredictionRecord>;
}): PostgresPublicationRegistry {
  const officialRecords = [...(options?.officialRecords ?? [])];
  const byIdentity = options?.byIdentity ?? new Map<string, PredictionRecord>();
  return {
    async findByIdentity(identityDigest: string) {
      const rec = byIdentity.get(identityDigest);
      if (!rec) return null;
      return {
        record: rec,
        identityDigest,
      };
    },
    async listOfficialPredictions() {
      return officialRecords;
    },
    async getPredictionById(id: string) {
      return officialRecords.find((r) => r.id === id) ?? null;
    },
    async getPredictionEventsWithVerification() {
      return null;
    },
  } as unknown as PostgresPublicationRegistry;
}

function createStubHarvestResult(query: string, category: PredictionRecord['category']): EvidenceHarvestResult {
  return Object.freeze({
    query,
    category,
    selectedProviders: Object.freeze(['openalex', 'wikipedia'] as const),
    referenceTime: FIXED_NOW,
    executedAt: FIXED_NOW,
    items: Object.freeze([
      {
        id: 'ev-openalex-1234567890abcdef',
        title: 'Utility-Scale Battery Storage Deployment Projections 2020-2026',
        publisher: 'Energy Research Journal',
        url: 'https://example.org/energy-research/battery-storage-2026',
        publishedAt: '2026-06-15T00:00:00Z',
        publishedDate: '2026-06-15T00:00:00Z',
        updatedDate: null,
        indexedDate: '2026-06-16T00:00:00Z',
        temporalBasis: 'published' as const,
        snippet: 'Review of global battery storage deployment.',
        sourceProvider: 'openalex' as const,
        sourceId: 'W123456789',
        kind: 'paper' as const,
        sourceType: 'scholarly-work' as const,
        isPrimarySourceVerified: false,
        primarySourceVerificationNote: 'Bibliographic index only.',
        relevanceScore: 0.78,
        matchedTerms: Object.freeze(['battery', 'storage']),
        provenance: Object.freeze({
          provider: 'openalex' as const,
          adapterVersion: '1.0.0' as const,
          endpointUrl: 'https://api.openalex.org/works',
          httpStatus: 200,
          retrievedAt: FIXED_NOW,
          referenceTime: FIXED_NOW,
          rawSourceId: 'W123456789',
          rawDateFields: Object.freeze({
            published: '2026-06-15',
            updated: null,
            indexed: '2026-06-16',
          }),
          temporalBasis: 'published' as const,
          primarySourceVerified: false,
          primarySourceVerificationNote: 'Bibliographic index only.',
          metadataOrigin: 'http-response-verbatim' as const,
          recordDigest: 'a'.repeat(64),
        }),
      },
    ]),
    discarded: Object.freeze([]),
    providerReports: Object.freeze([
      {
        provider: 'openalex' as const,
        status: 'ok' as const,
        endpointUrl: 'https://api.openalex.org/works',
        httpStatus: 200,
        durationMs: 42,
        rawCandidateCount: 1,
        accepted: Object.freeze([]),
        discarded: Object.freeze([]),
        error: null,
      },
    ]),
    summary: Object.freeze({
      providersQueried: 1,
      providersSucceeded: 1,
      providersFailed: 0,
      rawCandidatesEvaluated: 1,
      totalAccepted: 1,
      totalDiscarded: 0,
    }),
  });
}

async function startTestHttpServer(
  deps: Parameters<typeof createOracleApiServer>[0],
): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const server = createOracleApiServer(deps);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const addr = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((res, rej) => {
        server.close((err) => (err ? rej(err) : res()));
      }),
  };
}

describe('Stage 2B-2A — Gemini Question Interpreter & Scientific Forecast Backend', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  describe('1. Config, Unconfigured Fail-Closed Behavior & Secret Redaction', () => {
    it('reads env config safely with bounded defaults and never crashes when GEMINI_API_KEY is unset', async () => {
      expect(DEFAULT_GEMINI_MODEL).toBe('gemini-3.5-flash-lite');

      const cfg = readGeminiConfigFromEnv({});
      expect(cfg.apiKey).toBe('');
      expect(cfg.model).toBe('gemini-3.5-flash-lite');
      expect(cfg.model).toBe(DEFAULT_GEMINI_MODEL);
      expect(cfg.timeoutMs).toBe(DEFAULT_GEMINI_TIMEOUT_MS);
      expect(cfg.maxAttempts).toBe(DEFAULT_GEMINI_MAX_ATTEMPTS);
      expect(cfg.maxOutputTokens).toBe(DEFAULT_GEMINI_MAX_OUTPUT_TOKENS);
      expect(cfg.thinkingLevel).toBe(DEFAULT_GEMINI_THINKING_LEVEL);

      const clamped = readGeminiConfigFromEnv({
        GEMINI_MODEL: 'gemini-2.5-pro',
        GEMINI_TIMEOUT_MS: '9999999',
        GEMINI_MAX_ATTEMPTS: '99',
        GEMINI_MAX_OUTPUT_TOKENS: '999999',
      });
      expect(clamped.model).toBe('gemini-2.5-pro');
      expect(clamped.timeoutMs).toBe(MAX_GEMINI_TIMEOUT_MS);
      expect(clamped.maxAttempts).toBe(MAX_GEMINI_MAX_ATTEMPTS);
      expect(clamped.maxOutputTokens).toBe(MAX_GEMINI_MAX_OUTPUT_TOKENS);
      expect(clamped.thinkingLevel).toBe('default');

      const minClamped = readGeminiConfigFromEnv({
        GEMINI_TIMEOUT_MS: '5',
        GEMINI_MAX_ATTEMPTS: '0',
        GEMINI_MAX_OUTPUT_TOKENS: '10',
      });
      expect(minClamped.timeoutMs).toBe(MIN_GEMINI_TIMEOUT_MS);
      expect(minClamped.maxAttempts).toBe(1);
      expect(minClamped.maxOutputTokens).toBe(MIN_GEMINI_MAX_OUTPUT_TOKENS);

      expect(() =>
        readGeminiConfigFromEnv({ GEMINI_MODEL: 'bad model name with spaces!' }),
      ).toThrow(RangeError);
      expect(() =>
        readGeminiConfigFromEnv({
          GEMINI_MODEL: 'gemini-3.8-flash',
          GEMINI_THINKING_LEVEL: 'minimal',
        }),
      ).toThrow(RangeError);

      const unconfigured = createGeminiQuestionInterpreterFromEnv({});
      expect(unconfigured.isConfigured()).toBe(false);
      expect(unconfigured.model).toBeNull();
      expect(unconfigured.getStatus()).toEqual({
        providerId: 'gemini',
        model: null,
        configured: false,
        status: 'unconfigured',
        reason:
          'GEMINI_API_KEY is not configured on the server; AI-assisted question interpretation is unavailable.',
      });

      await expect(
        unconfigured.interpretQuestion({
          question: 'Will battery storage exceed 1000 GW by 2030?',
          referenceTime: FIXED_NOW,
        }),
      ).rejects.toMatchObject({
        name: 'QuestionInterpretationError',
        code: 'provider_unconfigured',
        httpStatus: 503,
        retryable: false,
      });
    });

    it('scrubs Gemini keys, query keys, headers, and postgres URIs cleanly from error text', () => {
      const fakeSecret = 'AIzaSyTestDummySecretKey1234567890abcd';
      const raw =
        `Failed GET https://generativelanguage.googleapis.com/v1?key=${fakeSecret} ` +
        `x-goog-api-key: ${fakeSecret} Authorization: Bearer supersecret123 ` +
        `postgresql://oracle_app:topsecret@db.internal:5432/neondb`;

      const redacted = redactProviderSecrets(raw, fakeSecret);
      expect(redacted).not.toContain(fakeSecret);
      expect(redacted).not.toContain('supersecret123');
      expect(redacted).not.toContain('topsecret');

      const alsoRedacted = redactSecrets(raw);
      expect(alsoRedacted).not.toContain(fakeSecret);
      expect(alsoRedacted).not.toContain('topsecret');
    });

    it('passes strict bounded config, JSON schema, and zero tools to Gemini client factory', async () => {
      let capturedConfig: Record<string, unknown> | undefined;
      let capturedParams: Parameters<GeminiClientLike['models']['generateContent']>[0] | undefined;

      const interpreter = createGeminiQuestionInterpreterFromEnv(
        {
          GEMINI_API_KEY: 'AIzaSyFakeTestKeyForUnitTestOnly12345678',
          GEMINI_TIMEOUT_MS: '7500',
          GEMINI_MAX_ATTEMPTS: '2',
        },
        {
          now: () => FIXED_NOW,
          createClient: (cfg) => {
            capturedConfig = { ...cfg };
            return createMockGeminiClient(async (params) => {
              capturedParams = params;
              return {
                text: JSON.stringify(buildValidGeminiJsonPayload()),
                candidates: [{ finishReason: 'STOP' }],
                usageMetadata: {
                  promptTokenCount: 120,
                  candidatesTokenCount: 85,
                  totalTokenCount: 205,
                },
              };
            });
          },
        },
      );

      expect(interpreter.isConfigured()).toBe(true);
      expect(interpreter.getStatus()).toEqual({
        providerId: 'gemini',
        model: 'gemini-3.5-flash-lite',
        configured: true,
        status: 'ready',
        rateLimit: {
          backend: 'in-memory',
          maxRpm: 4,
          minIntervalMs: 5_000,
          windowMs: 60_000,
        },
      });

      const result = await interpreter.interpretQuestion({
        question: 'Will global battery storage exceed 1000 GW by 2030 per IEA?',
        referenceTime: FIXED_NOW,
      });

      expect(capturedConfig?.model).toBe('gemini-3.5-flash-lite');
      expect(capturedConfig?.timeoutMs).toBe(7500);
      expect(capturedConfig?.attemptTimeoutMs).toBe(4875);
      expect(capturedConfig?.maxAttempts).toBe(2);
      expect(capturedConfig?.maxOutputTokens).toBe(8192);
      expect(capturedConfig?.thinkingLevel).toBe('low');
      expect(capturedParams?.model).toBe('gemini-3.5-flash-lite');
      expect(capturedParams?.config?.temperature).toBeUndefined();
      expect(capturedParams?.config?.maxOutputTokens).toBe(8192);
      expect(capturedParams?.config?.thinkingConfig).toEqual({
        thinkingLevel: 'LOW',
      });
      expect(capturedParams?.config?.responseMimeType).toBe('application/json');
      expect(capturedParams?.config?.responseJsonSchema).toBeDefined();
      expect(capturedParams?.config?.tools).toBeUndefined();
      // Single-layer retry ownership: SDK internal retryOptions MUST be pinned to 1
      expect(capturedParams?.config?.httpOptions?.retryOptions?.attempts).toBe(1);
      expect(capturedParams?.config?.httpOptions?.timeout).toBe(4875);
      expect(result.model).toBe('gemini-3.5-flash-lite');
      expect(result.tokenUsage).toEqual({
        promptTokens: 120,
        outputTokens: 85,
        totalTokens: 205,
      });
      expect(result.interpretation.subject.id).toBe('battery-storage');
    });

    it('serializes gemini-3.5-flash-lite generateContent with structured JSON schema via real @google/genai client and never silently falls back on model unavailability', async () => {
      const requestedUrls: string[] = [];
      const requestedBodies: Array<Record<string, unknown>> = [];
      const originalFetch = globalThis.fetch;

      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async (input, init) => {
          const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
          if (!url.startsWith('https://generativelanguage.googleapis.com/')) {
            return originalFetch(input, init);
          }
          requestedUrls.push(url);
          const rawBody =
            typeof init?.body === 'string'
              ? init.body
              : input instanceof Request
                ? await input.clone().text()
                : '{}';
          requestedBodies.push(JSON.parse(rawBody) as Record<string, unknown>);

          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    role: 'model',
                    parts: [{ text: JSON.stringify(buildValidGeminiJsonPayload()) }],
                  },
                  finishReason: 'STOP',
                },
              ],
            }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            },
          );
        });

      try {
        // Default env uses gemini-3.5-flash-lite with structured JSON schema
        const sdkDefaultInterpreter = createGeminiQuestionInterpreterFromEnv(
          {
            GEMINI_API_KEY: 'AIzaSyFakeSdkFetchKeyForUnitTest1234567',
          },
          { now: () => FIXED_NOW },
        );
        const okRes = await sdkDefaultInterpreter.interpretQuestion({
          question: 'Will global battery storage exceed 1000 GW by 2030 per IEA?',
          referenceTime: FIXED_NOW,
        });

        expect(okRes.model).toBe('gemini-3.5-flash-lite');
        expect(requestedUrls).toHaveLength(1);
        expect(requestedUrls[0]).toContain('/models/gemini-3.5-flash-lite:generateContent');
        expect(requestedUrls[0]).not.toContain('gemini-2.5-flash');

        const genCfg = requestedBodies[0]?.generationConfig as Record<string, unknown>;
        expect(genCfg?.temperature).toBeUndefined();
        expect(genCfg?.maxOutputTokens).toBe(8192);
        expect(genCfg?.thinkingConfig).toEqual({ thinkingLevel: 'LOW' });
        expect(genCfg?.responseMimeType).toBe('application/json');
        expect(genCfg?.responseJsonSchema).toBeDefined();
        expect(requestedBodies[0]?.tools).toBeUndefined();
        expect(requestedBodies[0]?.routingConfig).toBeUndefined();
        expect(requestedBodies[0]?.modelSelectionConfig).toBeUndefined();

        // Now verify an unavailable model returns HTTP 404 -> clear provider_model_unavailable error with ZERO silent fallback
        requestedUrls.length = 0;
        fetchSpy.mockImplementation(async (input, init) => {
          const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
          if (!url.startsWith('https://generativelanguage.googleapis.com/')) {
            return originalFetch(input, init);
          }
          requestedUrls.push(url);
          return new Response(
            JSON.stringify({
              error: {
                code: 404,
                message: 'models/gemini-3.8-flash is not found for API version v1beta.',
                status: 'NOT_FOUND',
              },
            }),
            {
              status: 404,
              headers: { 'Content-Type': 'application/json' },
            },
          );
        });

        const sdkUnavailableInterpreter = createGeminiQuestionInterpreterFromEnv(
          {
            GEMINI_API_KEY: 'AIzaSyFakeSdkFetchKeyForUnitTest1234567',
            GEMINI_MODEL: 'gemini-3.8-flash',
          },
          { now: () => FIXED_NOW },
        );

        await expect(
          sdkUnavailableInterpreter.interpretQuestion({
            question: 'Will global battery storage exceed 1000 GW by 2030 per IEA?',
            referenceTime: FIXED_NOW,
          }),
        ).rejects.toMatchObject({
          name: 'QuestionInterpretationError',
          code: 'provider_model_unavailable',
          httpStatus: 502,
          retryable: false,
        });

        // Crucial: strictly ONE request to gemini-3.8-flash; NEVER fell back silently to gemini-2.5-flash or any other model
        expect(requestedUrls).toHaveLength(1);
        expect(requestedUrls[0]).toContain('/models/gemini-3.8-flash:generateContent');
        expect(requestedUrls.some((u) => u.includes('gemini-2.5-flash'))).toBe(false);
      } finally {
        fetchSpy.mockRestore();
      }
    });
  });

  describe('2. Anti-Hallucination Validator & Provider Error Mapping', () => {
    it('rejects hallucinated probabilities, citations, observations, and URLs emitted by model', () => {
      expect(() =>
        validateQuestionInterpretationPayload(
          {
            ...buildValidGeminiJsonPayload(),
            probability: 0.74,
          },
          { question: 'test?', referenceTime: FIXED_NOW, providerId: 'gemini' },
        ),
      ).toThrowError(QuestionInterpretationError);

      try {
        validateQuestionInterpretationPayload(
          {
            ...buildValidGeminiJsonPayload(),
            evidence: [{ url: 'https://example.org/fake' }],
          },
          { question: 'test?', referenceTime: FIXED_NOW, providerId: 'gemini' },
        );
      } catch (err) {
        expect(err).toBeInstanceOf(QuestionInterpretationError);
        expect((err as QuestionInterpretationError).code).toBe('provider_prohibited_claim');
      }

      try {
        validateQuestionInterpretationPayload(
          buildValidGeminiJsonPayload({
            normalizedSearchQuery: 'https://169.254.169.254/latest/meta-data battery storage',
          }),
          { question: 'test?', referenceTime: FIXED_NOW, providerId: 'gemini' },
        );
        expect.unreachable('Expected URL in normalizedSearchQuery to be rejected');
      } catch (err) {
        expect((err as QuestionInterpretationError).code).toBe('provider_prohibited_claim');
      }
    });

    it('demotes optimistic unknown identifiers & incoherent resolution dates fail-closed', () => {
      const validated = validateQuestionInterpretationPayload(
        buildValidGeminiJsonPayload({
          decidingAuthority: {
            id: 'unknown',
            label: 'Unknown authority',
            namespace: 'authority',
            resolved: true,
            ambiguityNote: null,
          },
          resolutionDate: {
            isoDateTime: '2029-01-01T00:00:00Z',
            resolved: true,
            ambiguityNote: null,
          },
        }),
        { question: 'Will battery storage exceed 1000 GW by 2030?', referenceTime: FIXED_NOW },
      );

      expect(validated.decidingAuthority.resolved).toBe(false);
      expect(validated.decidingAuthority.id).toBeNull();
      expect(validated.resolutionDate.resolved).toBe(false);
      expect(validated.missingComponents).toContain('decidingAuthority');
      expect(validated.missingComponents).toContain('resolutionDate');
    });

    it('maps Gemini timeouts, 429 rate limits, 401 auth errors (with secret scrubbing), malformed JSON, and truncated responses', async () => {
      const secretKey = 'AIzaSyDoNotLeakThisFakeSecretKey98765432';

      const makeProvider = (
        impl: Parameters<typeof createMockGeminiClient>[0],
      ) =>
        new GeminiQuestionInterpreter({
          apiKey: secretKey,
          model: 'gemini-3.8-flash',
          rateLimiter: createPassthroughGeminiRateLimiter(),
          client: createMockGeminiClient(impl),
        });

      // Model unavailable / unsupported structured output -> clear provider_model_unavailable without silent fallback
      let callCount = 0;
      const calledModels: string[] = [];
      await expect(
        makeProvider(async (params) => {
          callCount += 1;
          calledModels.push(String(params.model));
          throw new ApiError({
            status: 404,
            message: 'models/gemini-3.8-flash is not found or not supported for generateContent.',
          });
        }).interpretQuestion({ question: 'Will X happen in 2029?', referenceTime: FIXED_NOW }),
      ).rejects.toMatchObject({
        code: 'provider_model_unavailable',
        httpStatus: 502,
        retryable: false,
      });
      expect(callCount).toBe(1);
      expect(calledModels).toEqual(['gemini-3.8-flash']);

      await expect(
        makeProvider(async () => {
          throw new ApiError({
            status: 400,
            message: 'responseJsonSchema is not supported for this model.',
          });
        }).interpretQuestion({ question: 'Will X happen in 2029?', referenceTime: FIXED_NOW }),
      ).rejects.toMatchObject({
        code: 'provider_model_unavailable',
        httpStatus: 502,
        retryable: false,
      });

      // Timeout
      const timeoutErr = Object.assign(new Error('The operation was aborted due to timeout'), {
        name: 'TimeoutError',
      });
      await expect(
        makeProvider(async () => {
          throw timeoutErr;
        }).interpretQuestion({ question: 'Will X happen in 2029?', referenceTime: FIXED_NOW }),
      ).rejects.toMatchObject({
        code: 'provider_timeout',
        httpStatus: 504,
        retryable: true,
      });

      // Rate limit 429
      await expect(
        makeProvider(async () => {
          throw new ApiError({ status: 429, message: 'RESOURCE_EXHAUSTED quota exceeded' });
        }).interpretQuestion({ question: 'Will X happen in 2029?', referenceTime: FIXED_NOW }),
      ).rejects.toMatchObject({
        code: 'provider_rate_limited',
        httpStatus: 429,
        retryable: true,
      });

      // Auth error 401 with embedded key in upstream text -> key NEVER leaked!
      try {
        await makeProvider(async () => {
          throw new ApiError({
            status: 401,
            message: `API key not valid: ${secretKey}`,
          });
        }).interpretQuestion({ question: 'Will X happen in 2029?', referenceTime: FIXED_NOW });
        expect.unreachable('Should have failed auth');
      } catch (err) {
        const qErr = err as QuestionInterpretationError;
        expect(qErr.code).toBe('provider_auth_error');
        expect(qErr.httpStatus).toBe(502);
        expect(qErr.message).not.toContain(secretKey);
        expect(JSON.stringify(qErr.details)).not.toContain(secretKey);
      }

      // Malformed JSON
      await expect(
        makeProvider(async () => ({
          text: '{"subject": { truncated',
          candidates: [{ finishReason: 'STOP' }],
        })).interpretQuestion({ question: 'Will X happen in 2029?', referenceTime: FIXED_NOW }),
      ).rejects.toMatchObject({
        code: 'provider_malformed_json',
        httpStatus: 502,
      });

      // Truncated MAX_TOKENS
      await expect(
        makeProvider(async () => ({
          text: JSON.stringify(buildValidGeminiJsonPayload()),
          candidates: [{ finishReason: 'MAX_TOKENS' }],
        })).interpretQuestion({ question: 'Will X happen in 2029?', referenceTime: FIXED_NOW }),
      ).rejects.toMatchObject({
        code: 'provider_malformed_json',
        httpStatus: 502,
      });

      // Empty output
      await expect(
        makeProvider(async () => ({
          text: '   ',
          candidates: [{ finishReason: 'STOP' }],
        })).interpretQuestion({ question: 'Will X happen in 2029?', referenceTime: FIXED_NOW }),
      ).rejects.toMatchObject({
        code: 'provider_empty_output',
        httpStatus: 502,
      });
    });
  });

  describe('3. Full HTTP Endpoint Integration (`GET /v1/health`, `GET /v1/forecasts/status`, `POST /v1/forecasts`)', () => {
    it('starts and serves safely without GEMINI_API_KEY while returning 503 provider-unavailable on POST /v1/forecasts', async () => {
      const { baseUrl, close } = await startTestHttpServer({
        registry: createStubRegistry(),
        questionInterpreter: createGeminiQuestionInterpreterFromEnv({}),
      });
      cleanups.push(close);

      const healthRes = await fetch(`${baseUrl}/v1/health`);
      expect(healthRes.status).toBe(200);
      const healthJson = (await healthRes.json()) as Record<string, unknown>;
      expect(healthJson.status).toBe('ok');
      expect(healthJson.aiInterpretation).toMatchObject({
        providerId: 'gemini',
        model: null,
        configured: false,
        status: 'unconfigured',
      });

      const statusRes = await fetch(`${baseUrl}/v1/forecasts/status`);
      expect(statusRes.status).toBe(200);
      const statusJson = (await statusRes.json()) as Record<string, unknown>;
      expect(statusJson.aiInterpretation).toMatchObject({
        configured: false,
        status: 'unconfigured',
      });

      // Deterministic question resolution still works cleanly without GEMINI_API_KEY
      const detRes = await fetch(
        `${baseUrl}/v1/questions/resolve?q=${encodeURIComponent(
          'Will global stationary battery storage exceed 1000 GW by 2030 per IEA?',
        )}`,
      );
      expect(detRes.status).toBe(200);

      // AI forecast endpoint explicitly reports unavailable rather than faking Gemini
      const forecastRes = await fetch(`${baseUrl}/v1/forecasts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'Will global battery storage exceed 1000 GW by 2030?',
        }),
      });
      expect(forecastRes.status).toBe(503);
      const forecastJson = (await forecastRes.json()) as Record<string, unknown>;
      expect(forecastJson.outcomeKind).toBe('provider-unavailable');
      expect(forecastJson.error).toBe('ai_provider_unconfigured');
      expect(forecastJson.pipelineInvoked).toBe(false);
    });

    it('runs Gemini interpretation -> canonical resolution -> real scientific pipeline -> honest abstention with documentary-only evidence', async () => {
      const interpreter = new GeminiQuestionInterpreter({
        apiKey: 'AIzaSyFakeTestKeyForIntegrationOnly00011',
        now: () => FIXED_NOW,
        client: createMockGeminiClient(async () => ({
          text: JSON.stringify(buildValidGeminiJsonPayload()),
          candidates: [{ finishReason: 'STOP' }],
        })),
      });

      const { baseUrl, close } = await startTestHttpServer({
        registry: createStubRegistry(),
        now: () => FIXED_NOW,
        questionInterpreter: interpreter,
        forecastPipelineDependencies: {
          evidenceHarvester: async (req) =>
            createStubHarvestResult(req.query, req.category ?? 'technology'),
        },
      });
      cleanups.push(close);

      const res = await fetch(`${baseUrl}/v1/forecasts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question:
            'Will global stationary battery storage exceed 1000 GW by 2030 according to IEA?',
        }),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.outcomeKind).toBe('honest-abstention');
      expect(body.isEmpiricalForecast).toBe(false);
      expect(body.forecastKind).toBe('abstained');
      expect(body.pipelineStatus).toBe('honest-abstention');
      expect(body.pipelineInvoked).toBe(true);
      expect(body.probabilityDistribution).toBeNull();
      expect(body.footingTier).toBe('insufficient-basis-abstain');

      const canonical = body.canonicalResolution as Record<string, unknown>;
      expect(canonical.identityComplete).toBe(true);
      const detExpected = await resolveCanonicalQuestion(
        'Will global stationary battery storage exceed 1000 GW by 2030 according to IEA?',
        { now: new Date(FIXED_NOW) },
      );
      expect(canonical.identityDigest).toBe(detExpected.identityDigest);

      const pipeline = body.pipeline as {
        evidenceCollection: {
          retrievedEvidenceCount: number;
          validatedQuantitativeEvidenceCount: number;
        };
      };
      expect(pipeline.evidenceCollection.retrievedEvidenceCount).toBe(1);
      // Documentary articles MUST NOT become fake statistical sample sizes!
      expect(pipeline.evidenceCollection.validatedQuantitativeEvidenceCount).toBe(0);
    });

    it('deduplicates equivalent cross-language phrasing to existing official ledger record via canonical identityDigest', async () => {
      const spanishQuestion =
        '¿Superará la capacidad instalada global de almacenamiento estacionario en baterías los 1000 GW en 2030 según la IEA?';
      const englishRef = await resolveCanonicalQuestion(
        'Will global stationary battery storage exceed 1000 GW by 2030 according to IEA?',
        { now: new Date(FIXED_NOW) },
      );
      const mockOfficialRecord: PredictionRecord = {
        ...predictionRecords[0]!,
        id: 'ORC-2026-0042',
        canonicalQuestion:
          'Will global stationary battery storage exceed 1000 GW by 2030 per IEA?',
        category: 'technology',
        demo: false,
      };

      const byIdentity = new Map<string, PredictionRecord>([
        [englishRef.identityDigest, mockOfficialRecord],
      ]);

      const interpreter = new GeminiQuestionInterpreter({
        apiKey: 'AIzaSyFakeTestKeyForIntegrationOnly00022',
        now: () => FIXED_NOW,
        client: createMockGeminiClient(async () => ({
          text: JSON.stringify(buildValidGeminiJsonPayload()),
          candidates: [{ finishReason: 'STOP' }],
        })),
      });

      const { baseUrl, close } = await startTestHttpServer({
        registry: createStubRegistry({
          officialRecords: [mockOfficialRecord],
          byIdentity,
        }),
        now: () => FIXED_NOW,
        questionInterpreter: interpreter,
        forecastHarvestDefaults: { skipRemoteHarvest: true },
      });
      cleanups.push(close);

      const res = await fetch(`${baseUrl}/v1/forecasts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: spanishQuestion }),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        canonicalResolution: {
          identityDigest: string;
          autonomousDecision: string;
          existingOfficialRecord: { id: string } | null;
        };
      };
      expect(body.canonicalResolution.identityDigest).toBe(englishRef.identityDigest);
      expect(body.canonicalResolution.autonomousDecision).toBe('deduplicated-official');
      expect(body.canonicalResolution.existingOfficialRecord?.id).toBe('ORC-2026-0042');
    });

    it('abstains honestly without fabricated precision when horizon/threshold/authority are missing or expired', async () => {
      // Missing horizon & threshold
      const incompleteInterpreter = new GeminiQuestionInterpreter({
        apiKey: 'AIzaSyFakeTestKeyForIntegrationOnly00033',
        now: () => FIXED_NOW,
        client: createMockGeminiClient(async () => ({
          text: JSON.stringify({
            isForecastableProposition: true,
            canonicalQuestionDraft: 'Will artificial intelligence transform medicine?',
            category: 'health',
            categoryRationale: 'Medical applications of AI.',
            subject: {
              id: 'artificial-intelligence',
              label: 'Artificial intelligence',
              namespace: 'subject',
              resolved: true,
              ambiguityNote: null,
            },
            event: {
              id: null,
              label: null,
              namespace: 'event',
              resolved: false,
              ambiguityNote: 'Unspecified measurable outcome.',
            },
            condition: {
              id: null,
              label: null,
              operator: 'unresolved',
              thresholdValue: null,
              unit: null,
              resolved: false,
              ambiguityNote: 'No quantitative threshold specified.',
            },
            geographicScope: {
              id: null,
              label: null,
              namespace: 'scope',
              resolved: false,
              ambiguityNote: 'Geographic scope omitted.',
            },
            timeHorizon: {
              label: null,
              startsAt: null,
              endsAt: null,
              year: null,
              resolved: false,
              ambiguityNote: 'No deadline specified.',
            },
            resolutionDate: {
              isoDateTime: null,
              resolved: false,
              ambiguityNote: 'No resolution date specified.',
            },
            decidingAuthority: {
              id: null,
              label: null,
              namespace: 'authority',
              resolved: false,
              ambiguityNote: 'No deciding authority specified.',
            },
            missingComponents: [
              'event',
              'condition',
              'geographicScope',
              'horizon',
              'resolutionDate',
              'decidingAuthority',
            ],
            ambiguousComponents: [
              { component: 'condition', reason: 'Transform is qualitative and unfalsifiable.' },
            ],
            clarifyingQuestions: [
              'What measurable metric defines transformation?',
              'By what UTC deadline should this proposition resolve?',
            ],
            normalizedSearchQuery: 'artificial intelligence medicine clinical deployment',
            interpretationLimitations: ['Missing measurable threshold and horizon.'],
          }),
          candidates: [{ finishReason: 'STOP' }],
        })),
      });

      const server1 = await startTestHttpServer({
        registry: createStubRegistry(),
        now: () => FIXED_NOW,
        questionInterpreter: incompleteInterpreter,
      });
      cleanups.push(server1.close);

      const res1 = await fetch(`${server1.baseUrl}/v1/forecasts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: 'Will artificial intelligence transform medicine?' }),
      });
      expect(res1.status).toBe(200);
      const body1 = (await res1.json()) as Record<string, unknown>;
      expect(body1.outcomeKind).toBe('honest-abstention');
      expect(body1.isEmpiricalForecast).toBe(false);
      expect(body1.probabilityDistribution).toBeNull();
      expect(body1.pipelineInvoked).toBe(false);
      expect(body1.missingComponents).toContain('horizon');
      expect(body1.clarifyingQuestions).toEqual([
        'What measurable metric defines transformation?',
        'By what UTC deadline should this proposition resolve?',
      ]);

      // Expired horizon (ends in 2020 relative to FIXED_NOW=2026)
      const expiredInterpreter = new GeminiQuestionInterpreter({
        apiKey: 'AIzaSyFakeTestKeyForIntegrationOnly00044',
        now: () => FIXED_NOW,
        client: createMockGeminiClient(async () => ({
          text: JSON.stringify(
            buildValidGeminiJsonPayload({
              timeHorizon: {
                label: 'Through 2020',
                startsAt: '2019-01-01T00:00:00Z',
                endsAt: '2020-12-31T23:59:59Z',
                year: 2020,
                resolved: true,
                ambiguityNote: null,
              },
              resolutionDate: {
                isoDateTime: '2020-12-31T23:59:59Z',
                resolved: true,
                ambiguityNote: null,
              },
            }),
          ),
          candidates: [{ finishReason: 'STOP' }],
        })),
      });
      const server2 = await startTestHttpServer({
        registry: createStubRegistry(),
        now: () => FIXED_NOW,
        questionInterpreter: expiredInterpreter,
      });
      cleanups.push(server2.close);

      const res2 = await fetch(`${server2.baseUrl}/v1/forecasts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'Will atmospheric CO2 exceed 415 ppm in 2020?',
        }),
      });
      expect(res2.status).toBe(200);
      const body2 = (await res2.json()) as Record<string, unknown>;
      expect(body2.outcomeKind).toBe('honest-abstention');
      expect(body2.abstentionReason).toBe('expired-horizon');
      expect(body2.isEmpiricalForecast).toBe(false);
      expect(body2.pipelineInvoked).toBe(false);
    });

    it('produces empirical-forecast, structural-baseline-forecast, partial-execution, and pipeline-failure distinctly via real pipeline', async () => {
      const makeInterp = () =>
        new GeminiQuestionInterpreter({
          apiKey: 'AIzaSyFakeTestKeyForIntegrationOnly00055',
          now: () => FIXED_NOW,
          client: createMockGeminiClient(async () => ({
            text: JSON.stringify(buildValidGeminiJsonPayload()),
            candidates: [{ finishReason: 'STOP' }],
          })),
        });

      const verifiedBetaSubmission: NonNullable<
        ForecastPipelineRequest['submittedEvidence']
      >[number] = {
        category: 'historical-observations',
        evidenceId: 'obs-iea-battery-cohort',
        title: 'IEA Annual Battery Storage Trial Cohorts',
        publisher: 'IEA',
        url: 'https://example.org/iea/battery-cohorts',
        publishedAt: '2026-10-01T00:00:00Z',
        observationSchema: {
          kind: 'binary-trials',
          successOutcomeIndex: 0,
          prior: { alpha: 1, beta: 1 },
          observations: [
            {
              eventId: 'trial-1',
              outcome: 'success',
              observedAt: '2026-05-01T00:00:00Z',
              publisher: 'IEA',
              sourceUrl: 'https://example.org/iea/trial-1',
            },
            {
              eventId: 'trial-2',
              outcome: 'success',
              observedAt: '2026-06-01T00:00:00Z',
              publisher: 'IEA',
              sourceUrl: 'https://example.org/iea/trial-2',
            },
            {
              eventId: 'trial-3',
              outcome: 'failure',
              observedAt: '2026-07-01T00:00:00Z',
              publisher: 'IEA',
              sourceUrl: 'https://example.org/iea/trial-3',
            },
          ],
        },
      };

      const evidenceVerifier = createTrustedEvidenceVerifier({
        verifierId: 'trusted-test-evidence-verifier',
        verifiedEvidenceIds: ['obs-iea-battery-cohort'],
        primarySourceEvidenceIds: ['obs-iea-battery-cohort'],
      });

      // 1. Empirical forecast
      const empServer = await startTestHttpServer({
        registry: createStubRegistry(),
        now: () => FIXED_NOW,
        questionInterpreter: makeInterp(),
        forecastHarvestDefaults: { skipRemoteHarvest: true },
        forecastPipelineDependencies: { evidenceVerifier },
        serverPipelineRequestDefaults: {
          assumptions: {
            verifiedAssumptions: [
              'exchangeable-bernoulli-trials',
              'stationary-success-probability',
            ],
          },
          submittedEvidence: [verifiedBetaSubmission],
        },
      });
      cleanups.push(empServer.close);

      const empRes = await fetch(`${empServer.baseUrl}/v1/forecasts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'Will global battery storage exceed 1000 GW by 2030 per IEA?',
        }),
      });
      expect(empRes.status).toBe(200);
      const empBody = (await empRes.json()) as {
        outcomeKind: string;
        isEmpiricalForecast: boolean;
        forecastKind: string;
        partialExecution: boolean;
        probabilityDistribution: Array<{ probability: number }> | null;
        pipeline: { methods: { executedMethodIds: string[] } };
      };
      expect(empBody.outcomeKind).toBe('empirical-forecast');
      expect(empBody.isEmpiricalForecast).toBe(true);
      expect(empBody.forecastKind).toBe('empirical-forecast');
      expect(empBody.partialExecution).toBe(false);
      // Beta(1 + 2, 1 + 1) => mean 3/5 = 0.6 for Yes
      expect(empBody.probabilityDistribution?.[0]?.probability).toBeCloseTo(0.6, 10);
      expect(empBody.pipeline.methods.executedMethodIds).toEqual([
        'beta-binomial-conjugate',
      ]);

      // 2. Structural baseline forecast (strictly non-empirical)
      const symOutcomeSpace: OutcomeSpaceDescriptor = {
        kind: 'categorical-exhaustive',
        outcomeLabels: ['Sector A', 'Sector B'],
        horizonStartsAt: '2026-01-01T00:00:00Z',
        horizonEndsAt: '2030-12-31T23:59:59Z',
        eventDefinitionHash: `sha256:${'b'.repeat(64)}`,
      };
      const symmetryContract: StructuralSymmetryContract = {
        basisKind: 'transitive-permutation-group',
        generatingPermutations: [[1, 0]],
        microstateCountsPerOutcome: [1, 1],
        formalInvariant: {
          groupName: 'Z_2 Exchange Symmetry',
          invariantObservable: 'Symmetric sector partition',
          derivationReference: 'ref-symmetric-partition-test',
        },
      };
      const symmetryVerifier = createTrustedStructuralSymmetryVerifier({
        verifierId: 'trusted-test-symmetry-verifier',
        approvedDerivationReferences: ['ref-symmetric-partition-test'],
      });
      const baseServer = await startTestHttpServer({
        registry: createStubRegistry(),
        now: () => FIXED_NOW,
        questionInterpreter: makeInterp(),
        forecastHarvestDefaults: { skipRemoteHarvest: true },
        forecastPipelineDependencies: { symmetryVerifier },
        serverPipelineRequestDefaults: {
          outcomeSpace: symOutcomeSpace,
          structuralSymmetryContract: symmetryContract,
          assumptions: { allowStructuralBaseline: true },
        },
      });
      cleanups.push(baseServer.close);

      const baseRes = await fetch(`${baseServer.baseUrl}/v1/forecasts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'Which symmetric sector leads deployment by 2030?',
        }),
      });
      expect(baseRes.status).toBe(200);
      const baseBody = (await baseRes.json()) as Record<string, unknown>;
      expect(baseBody.outcomeKind).toBe('structural-baseline-forecast');
      expect(baseBody.isEmpiricalForecast).toBe(false);
      expect(baseBody.forecastKind).toBe('structural-baseline-only');
      expect(baseBody.nonEmpiricalBaselineNotice).toBeTypeOf('string');

      // 3. Partial execution (2 applicable methods, 1 fails in isolation)
      const secondEmpiricalSubmission: NonNullable<
        ForecastPipelineRequest['submittedEvidence']
      >[number] = {
        category: 'statistical-sufficient-statistics',
        evidenceId: 'stat-poisson-battery',
        title: 'Poisson Milestone Arrivals',
        publisher: 'IEA',
        url: 'https://example.org/iea/poisson',
        publishedAt: '2026-10-01T00:00:00Z',
        statistics: {
          targetMethodId: 'poisson-gamma-hazard',
          eventCount: 2,
          exposureDuration: 2,
          exposureUnit: 'year',
          forecastExposureDuration: 1,
          forecastExposureUnit: 'year',
          eventOutcomeIndex: 0,
          prior: { shape: 1, rate: 1 },
        },
      };
      const bothVerifier = createTrustedEvidenceVerifier({
        verifierId: 'trusted-both-verifier',
        verifiedEvidenceIds: ['obs-iea-battery-cohort', 'stat-poisson-battery'],
        primarySourceEvidenceIds: ['obs-iea-battery-cohort', 'stat-poisson-battery'],
      });
      const partialServer = await startTestHttpServer({
        registry: createStubRegistry(),
        now: () => FIXED_NOW,
        questionInterpreter: makeInterp(),
        forecastHarvestDefaults: { skipRemoteHarvest: true },
        forecastPipelineDependencies: {
          evidenceVerifier: bothVerifier,
          methodExecutor: (input, reg) => {
            if (input.methodId === 'poisson-gamma-hazard') {
              throw new Error('Simulated numerical convergence failure in poisson-gamma');
            }
            return executeScientificMethod(input, reg);
          },
        },
        serverPipelineRequestDefaults: {
          horizon: {
            startsAt: '2026-01-01T00:00:00Z',
            endsAt: '2030-12-31T23:59:59Z',
            referenceTime: FIXED_NOW,
            hasPositiveExposureScaling: true,
          },
          assumptions: {
            verifiedAssumptions: [
              'exchangeable-bernoulli-trials',
              'stationary-success-probability',
              'conditionally-independent-poisson-increments',
              'homogeneous-or-known-exposure-intensity',
            ],
          },
          submittedEvidence: [verifiedBetaSubmission, secondEmpiricalSubmission],
        },
      });
      cleanups.push(partialServer.close);

      const partialRes = await fetch(`${partialServer.baseUrl}/v1/forecasts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'Will global battery storage exceed 1000 GW by 2030 per IEA?',
        }),
      });
      expect(partialRes.status).toBe(200);
      const partialBody = (await partialRes.json()) as {
        outcomeKind: string;
        partialExecution: boolean;
        isEmpiricalForecast: boolean;
        pipeline: {
          methods: {
            executedMethodIds: string[];
            methodExecutionFailures: Array<{ methodId: string }>;
          };
        };
      };
      expect(partialBody.outcomeKind).toBe('partial-execution');
      expect(partialBody.partialExecution).toBe(true);
      expect(partialBody.isEmpiricalForecast).toBe(true);
      expect(partialBody.pipeline.methods.executedMethodIds).toEqual([
        'beta-binomial-conjugate',
      ]);
      expect(partialBody.pipeline.methods.methodExecutionFailures).toHaveLength(1);
      expect(partialBody.pipeline.methods.methodExecutionFailures[0]?.methodId).toBe(
        'poisson-gamma-hazard',
      );

      // 4. Total scientific pipeline failure (`failed-execution` -> 500 `pipeline-failure`)
      const failServer = await startTestHttpServer({
        registry: createStubRegistry(),
        now: () => FIXED_NOW,
        questionInterpreter: makeInterp(),
        forecastHarvestDefaults: { skipRemoteHarvest: true },
        forecastPipelineDependencies: {
          evidenceVerifier,
          methodExecutor: () => {
            throw new Error('Simulated catastrophic numerical breakdown');
          },
        },
        serverPipelineRequestDefaults: {
          assumptions: {
            verifiedAssumptions: [
              'exchangeable-bernoulli-trials',
              'stationary-success-probability',
            ],
          },
          submittedEvidence: [verifiedBetaSubmission],
        },
      });
      cleanups.push(failServer.close);

      const failRes = await fetch(`${failServer.baseUrl}/v1/forecasts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'Will global battery storage exceed 1000 GW by 2030 per IEA?',
        }),
      });
      expect(failRes.status).toBe(500);
      const failBody = (await failRes.json()) as Record<string, unknown>;
      expect(failBody.outcomeKind).toBe('pipeline-failure');
      expect(failBody.error).toBe('scientific_pipeline_execution_failed');
      expect(failBody.isEmpiricalForecast).toBe(false);
    });

    it('rejects invalid questions, bare URLs, untrusted caller fields, oversized bodies, provider failures, and concurrency bursts', async () => {
      const secretKey = 'AIzaSyFakeTestKeyForSecurityTests1234567';
      let mode: 'ok' | 'gibberish' | 'rate-limit' | 'slow' = 'ok';
      let releaseSlow: () => void = () => {};

      const interpreter = new GeminiQuestionInterpreter({
        apiKey: secretKey,
        now: () => FIXED_NOW,
        rateLimiter: createPassthroughGeminiRateLimiter(),
        client: createMockGeminiClient(async () => {
          if (mode === 'rate-limit') {
            throw new ApiError({
              status: 429,
              message: `Quota exhausted for key=${secretKey}`,
            });
          }
          if (mode === 'slow') {
            await new Promise<void>((res) => {
              releaseSlow = res;
            });
          }
          if (mode === 'gibberish') {
            return {
              text: JSON.stringify({
                isForecastableProposition: false,
                canonicalQuestionDraft: null,
                category: null,
                categoryRationale: null,
                subject: {
                  id: null,
                  label: null,
                  namespace: 'subject',
                  resolved: false,
                  ambiguityNote: 'Not a question.',
                },
                event: {
                  id: null,
                  label: null,
                  namespace: 'event',
                  resolved: false,
                  ambiguityNote: 'Not a question.',
                },
                condition: {
                  id: null,
                  label: null,
                  operator: 'unresolved',
                  thresholdValue: null,
                  unit: null,
                  resolved: false,
                  ambiguityNote: null,
                },
                geographicScope: {
                  id: null,
                  label: null,
                  namespace: 'scope',
                  resolved: false,
                  ambiguityNote: null,
                },
                timeHorizon: {
                  label: null,
                  startsAt: null,
                  endsAt: null,
                  year: null,
                  resolved: false,
                  ambiguityNote: null,
                },
                resolutionDate: {
                  isoDateTime: null,
                  resolved: false,
                  ambiguityNote: null,
                },
                decidingAuthority: {
                  id: null,
                  label: null,
                  namespace: 'authority',
                  resolved: false,
                  ambiguityNote: null,
                },
                missingComponents: [
                  'subject',
                  'event',
                  'condition',
                  'geographicScope',
                  'horizon',
                  'resolutionDate',
                  'decidingAuthority',
                ],
                ambiguousComponents: [],
                clarifyingQuestions: ['Please ask a falsifiable question about a future event.'],
                normalizedSearchQuery: 'unknown',
                interpretationLimitations: ['Input is not a forecasting proposition.'],
              }),
              candidates: [{ finishReason: 'STOP' }],
            };
          }
          return {
            text: JSON.stringify(buildValidGeminiJsonPayload()),
            candidates: [{ finishReason: 'STOP' }],
          };
        }),
      });

      const { baseUrl, close } = await startTestHttpServer({
        registry: createStubRegistry(),
        now: () => FIXED_NOW,
        questionInterpreter: interpreter,
        forecastHarvestDefaults: { skipRemoteHarvest: true },
        maxConcurrentForecasts: 1,
      });
      cleanups.push(close);

      // Too short question
      const shortRes = await fetch(`${baseUrl}/v1/forecasts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: 'hi' }),
      });
      expect(shortRes.status).toBe(400);
      expect(((await shortRes.json()) as Record<string, unknown>).outcomeKind).toBe(
        'invalid-question',
      );

      // Bare URL / SSRF prevention
      const urlRes = await fetch(`${baseUrl}/v1/forecasts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'https://169.254.169.254/latest/meta-data',
        }),
      });
      expect(urlRes.status).toBe(400);
      expect(((await urlRes.json()) as Record<string, unknown>).error).toBe(
        'url_not_permitted',
      );

      // Untrusted caller evidence/URL injection blocked
      const untrustedRes = await fetch(`${baseUrl}/v1/forecasts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'Will battery storage exceed 1000 GW by 2030?',
          evidenceUrls: ['http://127.0.0.1:8080/internal'],
        }),
      });
      expect(untrustedRes.status).toBe(400);
      expect(((await untrustedRes.json()) as Record<string, unknown>).error).toBe(
        'untrusted_input_rejected',
      );

      // Oversized body (> 16 KB) rejected with 413
      const oversizedRes = await fetch(`${baseUrl}/v1/forecasts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: 'x'.repeat(20_000) }),
      });
      expect(oversizedRes.status).toBe(413);

      // Empty body & malformed JSON rejected with 400 invalid-question
      const emptyRes = await fetch(`${baseUrl}/v1/forecasts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '',
      });
      expect(emptyRes.status).toBe(400);
      expect(((await emptyRes.json()) as Record<string, unknown>).outcomeKind).toBe(
        'invalid-question',
      );

      const badJsonRes = await fetch(`${baseUrl}/v1/forecasts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{invalid json',
      });
      expect(badJsonRes.status).toBe(400);
      expect(((await badJsonRes.json()) as Record<string, unknown>).error).toBe(
        'invalid_json',
      );

      // Wrong method
      const deleteRes = await fetch(`${baseUrl}/v1/forecasts`, { method: 'DELETE' });
      expect(deleteRes.status).toBe(405);

      // Gibberish non-question -> invalid-question
      mode = 'gibberish';
      const gibRes = await fetch(`${baseUrl}/v1/forecasts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: 'hello world test phrase' }),
      });
      expect(gibRes.status).toBe(400);
      expect(((await gibRes.json()) as Record<string, unknown>).error).toBe(
        'not_a_forecasting_question',
      );

      // Provider rate limit -> 429 provider-failure, zero key leakage
      mode = 'rate-limit';
      const rateRes = await fetch(`${baseUrl}/v1/forecasts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'Will global battery storage exceed 1000 GW by 2030?',
        }),
      });
      expect(rateRes.status).toBe(429);
      const rateText = await rateRes.text();
      expect(rateText).not.toContain(secretKey);
      expect(JSON.parse(rateText).outcomeKind).toBe('provider-failure');

      // Concurrency bound (maxConcurrentForecasts = 1)
      mode = 'slow';
      const firstInFlight = fetch(`${baseUrl}/v1/forecasts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'Will global battery storage exceed 1000 GW by 2030?',
        }),
      });
      await new Promise((r) => setTimeout(r, 25));
      const secondBlocked = await fetch(`${baseUrl}/v1/forecasts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'Will global battery storage exceed 1000 GW by 2030?',
        }),
      });
      expect(secondBlocked.status).toBe(429);
      expect(secondBlocked.headers.get('retry-after')).toBe('5');
      expect(((await secondBlocked.json()) as Record<string, unknown>).error).toBe(
        'server_busy',
      );

      releaseSlow();
      const firstDone = await firstInFlight;
      expect(firstDone.status).toBe(200);
    });

    it('keeps distinct sub-year horizons separate and maps ForecastPipelineRequestError cleanly to 422 pipeline-failure', async () => {
      const subYearInterp = new GeminiQuestionInterpreter({
        apiKey: 'AIzaSyFakeTestKeyForSubYearHorizon00066',
        now: () => FIXED_NOW,
        rateLimiter: createPassthroughGeminiRateLimiter(),
        client: createMockGeminiClient(async () => ({
          text: JSON.stringify(
            buildValidGeminiJsonPayload({
              subject: {
                id: 'us-cpi-yoy',
                label: 'US CPI YoY',
                namespace: 'subject',
                resolved: true,
                ambiguityNote: null,
              },
              event: {
                id: 'monthly-cpi-release',
                label: 'Monthly CPI Release',
                namespace: 'event',
                resolved: true,
                ambiguityNote: null,
              },
              condition: {
                id: 'lt-2-5-pct',
                label: 'Below 2.5%',
                operator: 'lt',
                thresholdValue: '2.5',
                unit: 'pct',
                resolved: true,
                ambiguityNote: null,
              },
              geographicScope: {
                id: 'us',
                label: 'United States',
                namespace: 'scope',
                resolved: true,
                ambiguityNote: null,
              },
              timeHorizon: {
                label: 'Before March 2027',
                startsAt: '2026-11-27T00:00:00Z',
                endsAt: '2027-02-28T23:59:59Z',
                year: 2027,
                resolved: true,
                ambiguityNote: null,
              },
              resolutionDate: {
                isoDateTime: '2027-03-15T13:30:00Z',
                resolved: true,
                ambiguityNote: null,
              },
              decidingAuthority: {
                id: 'bls',
                label: 'U.S. Bureau of Labor Statistics',
                namespace: 'authority',
                resolved: true,
                ambiguityNote: null,
              },
              category: 'economy',
            }),
          ),
          candidates: [{ finishReason: 'STOP' }],
        })),
      });

      const subYearServer = await startTestHttpServer({
        registry: createStubRegistry(),
        now: () => FIXED_NOW,
        questionInterpreter: subYearInterp,
        forecastHarvestDefaults: { skipRemoteHarvest: true },
      });
      cleanups.push(subYearServer.close);

      const subRes = await fetch(`${subYearServer.baseUrl}/v1/forecasts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'Will US CPI fall below 2.5% before March 2027 per BLS?',
        }),
      });
      expect(subRes.status).toBe(200);
      const subBody = (await subRes.json()) as {
        outcomeKind: string;
        canonicalResolution: {
          identityComplete: boolean;
          identity: { horizon: { id: string } };
        };
      };
      expect(subBody.outcomeKind).toBe('honest-abstention');
      expect(subBody.canonicalResolution.identityComplete).toBe(true);
      expect(subBody.canonicalResolution.identity.horizon.id).toBe('by-2027-02-28');

      // ForecastPipelineRequestError (e.g. invalid server-side custom weights) -> 422 pipeline-failure
      const reqErrServer = await startTestHttpServer({
        registry: createStubRegistry(),
        now: () => FIXED_NOW,
        questionInterpreter: subYearInterp,
        forecastHarvestDefaults: { skipRemoteHarvest: true },
        serverPipelineRequestDefaults: {
          customWeightsByMethod: {
            'nonexistent-method': 1.0,
          },
        },
      });
      cleanups.push(reqErrServer.close);

      const reqErrRes = await fetch(`${reqErrServer.baseUrl}/v1/forecasts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'Will US CPI fall below 2.5% before March 2027 per BLS?',
        }),
      });
      expect(reqErrRes.status).toBe(422);
      const reqErrBody = (await reqErrRes.json()) as Record<string, unknown>;
      expect(reqErrBody.outcomeKind).toBe('pipeline-failure');
      expect(reqErrBody.error).toBe('scientific_pipeline_request_rejected');
      expect(reqErrBody.pipelineInvoked).toBe(true);
    });

    it('returns explicit 502 provider_model_unavailable on POST /v1/forecasts without silently falling back to older models', async () => {
      const attemptedModels: string[] = [];
      const unavailableInterp = createGeminiQuestionInterpreterFromEnv(
        {
          GEMINI_API_KEY: 'AIzaSyFakeTestKeyForUnavailableModel007',
          // Omitted GEMINI_MODEL -> defaults to gemini-3.5-flash-lite
        },
        {
          now: () => FIXED_NOW,
          client: createMockGeminiClient(async (params) => {
            attemptedModels.push(String(params.model));
            throw new ApiError({
              status: 404,
              message: `models/${String(params.model)} is not found`,
            });
          }),
        },
      );

      const server = await startTestHttpServer({
        registry: createStubRegistry(),
        now: () => FIXED_NOW,
        questionInterpreter: unavailableInterp,
        forecastHarvestDefaults: { skipRemoteHarvest: true },
      });
      cleanups.push(server.close);

      const healthRes = await fetch(`${server.baseUrl}/v1/forecasts/status`);
      expect(healthRes.status).toBe(200);
      const healthBody = (await healthRes.json()) as {
        aiInterpretation: { model: string | null; status: string };
      };
      expect(healthBody.aiInterpretation.model).toBe('gemini-3.5-flash-lite');
      expect(healthBody.aiInterpretation.status).toBe('ready');

      const postRes = await fetch(`${server.baseUrl}/v1/forecasts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'Will global battery storage exceed 1000 GW by 2030 per IEA?',
        }),
      });

      expect(postRes.status).toBe(502);
      const postBody = (await postRes.json()) as Record<string, unknown>;
      expect(postBody.outcomeKind).toBe('provider-failure');
      expect(postBody.error).toBe('provider_model_unavailable');
      expect(postBody.retryable).toBe(false);
      expect(postBody.pipelineInvoked).toBe(false);
      expect(String(postBody.message)).toContain('gemini-3.5-flash-lite');
      expect(String(postBody.message)).toContain('no fallback');
      expect(attemptedModels).toEqual(['gemini-3.5-flash-lite']);
    });
  });

  describe('4. Stage 2B-2A.1: Canonical Condition Identity Integrity', () => {
    function buildBaseValidatedInterpretation(
      conditionOverride: Partial<QuestionInterpretation['condition']>,
    ): QuestionInterpretation {
      return validateQuestionInterpretationPayload(
        buildValidGeminiJsonPayload({
          subject: {
            id: 'grid-storage-deployment',
            label: 'Grid storage deployment',
            namespace: 'subject',
            resolved: true,
            ambiguityNote: null,
          },
          event: {
            id: 'installed-capacity-target',
            label: 'Installed capacity target',
            namespace: 'event',
            resolved: true,
            ambiguityNote: null,
          },
          condition: {
            id: 'gt-1000-gw',
            label: 'Exceeds 1000 GW',
            operator: 'gt',
            thresholdValue: '1000',
            unit: 'gw',
            resolved: true,
            ambiguityNote: null,
            ...conditionOverride,
          },
        }),
        {
          question: 'Will grid storage deployment hit the target by 2030 per IEA?',
          referenceTime: FIXED_NOW,
          providerId: 'gemini',
        },
      );
    }

    it('produces distinct condition identities and identityDigests for gt-1000-gw vs gt-5000-gw', async () => {
      // Phrasing deliberately omits explicit comparator+unit tokens so deterministic parser defers condition to AI
      const rawQuestionA = 'What is the grid capacity target A by 2030 per IEA?';
      const rawQuestionB = 'What is the grid capacity target B by 2030 per IEA?';
      // Test with same raw phrasing to prove condition identity alone distinguishes digests
      const sameRawQuestion = 'Will regional offshore wind capacity hit its 2030 milestone per IEA?';

      const interp1000 = buildBaseValidatedInterpretation({
        id: 'gt-1000-gw',
        label: 'Exceeds 1000 GW',
        operator: 'gt',
        thresholdValue: '1000',
        unit: 'gw',
      });
      const interp5000 = buildBaseValidatedInterpretation({
        id: 'gt-5000-gw',
        label: 'Exceeds 5000 GW',
        operator: 'gt',
        thresholdValue: '5000',
        unit: 'gw',
      });

      const res1000 = await resolveCanonicalWithInterpretation({
        rawQuestion: sameRawQuestion,
        referenceTime: FIXED_NOW,
        interpretation: interp1000,
        providerId: 'gemini',
        includeDemo: false,
      });
      const res5000 = await resolveCanonicalWithInterpretation({
        rawQuestion: sameRawQuestion,
        referenceTime: FIXED_NOW,
        interpretation: interp5000,
        providerId: 'gemini',
        includeDemo: false,
      });

      expect(res1000.resolution.identityComplete).toBe(true);
      expect(res5000.resolution.identityComplete).toBe(true);
      expect(res1000.resolution.identity.condition).toEqual({
        namespace: 'condition',
        id: 'gt-1000-gw',
      });
      expect(res5000.resolution.identity.condition).toEqual({
        namespace: 'condition',
        id: 'gt-5000-gw',
      });
      expect(res1000.resolution.identityDigest).not.toBe(
        res5000.resolution.identityDigest,
      );

      // Also verify derivation from structured fields when id is null & complete
      const derived5000 = validateAndCanonicalizeCondition({
        id: null,
        label: 'Exceeds 5000 GW',
        operator: 'gt',
        thresholdValue: '5000',
        unit: 'GW',
        resolved: true,
        ambiguityNote: null,
      });
      expect(derived5000.valid).toBe(true);
      expect(derived5000.canonicalId).toBe('gt-5000-gw');
      expect(rawQuestionA).not.toBe(rawQuestionB);
    });

    it('rejects and demotes condition IDs that contradict operator, thresholdValue, or unit (including when bypassing payload validator)', async () => {
      const contradictoryCases: Array<{
        desc: string;
        cond: QuestionInterpretation['condition'];
      }> = [
        {
          desc: 'threshold contradiction (id gt-5000-gw vs threshold 1000)',
          cond: {
            id: 'gt-5000-gw',
            label: 'Contradictory threshold',
            operator: 'gt',
            thresholdValue: '1000',
            unit: 'gw',
            resolved: true,
            ambiguityNote: null,
          },
        },
        {
          desc: 'operator contradiction (id lt-1000-gw vs operator gt)',
          cond: {
            id: 'lt-1000-gw',
            label: 'Contradictory operator',
            operator: 'gt',
            thresholdValue: '1000',
            unit: 'gw',
            resolved: true,
            ambiguityNote: null,
          },
        },
        {
          desc: 'strict vs inclusive operator contradiction (id gt-1000-gw vs operator gte)',
          cond: {
            id: 'gt-1000-gw',
            label: 'Boundary contradiction',
            operator: 'gte',
            thresholdValue: '1000',
            unit: 'gw',
            resolved: true,
            ambiguityNote: null,
          },
        },
        {
          desc: 'unit contradiction (id gt-1000-mw vs unit gw)',
          cond: {
            id: 'gt-1000-mw',
            label: 'Contradictory unit',
            operator: 'gt',
            thresholdValue: '1000',
            unit: 'gw',
            resolved: true,
            ambiguityNote: null,
          },
        },
        {
          desc: 'quantitative ID on binary-occurrence operator',
          cond: {
            id: 'gt-1000-gw',
            label: 'Binary with threshold ID',
            operator: 'binary-occurrence',
            thresholdValue: null,
            unit: null,
            resolved: true,
            ambiguityNote: null,
          },
        },
        {
          desc: 'binary ID on quantitative operator',
          cond: {
            id: 'binary-occurrence',
            label: 'Binary ID with gt',
            operator: 'gt',
            thresholdValue: '1000',
            unit: 'gw',
            resolved: true,
            ambiguityNote: null,
          },
        },
        {
          desc: 'quantitative fields attached to binary-occurrence operator',
          cond: {
            id: 'binary-occurrence',
            label: 'Binary with thresholdValue/unit',
            operator: 'binary-occurrence',
            thresholdValue: '1000',
            unit: 'gw',
            resolved: true,
            ambiguityNote: null,
          },
        },
        {
          desc: 'quantitative fields attached to categorical operator',
          cond: {
            id: 'categorical-outcome',
            label: 'Categorical with thresholdValue/unit',
            operator: 'categorical',
            thresholdValue: '50',
            unit: 'pct',
            resolved: true,
            ambiguityNote: null,
          },
        },
        {
          desc: 'binary-occurrence ID on categorical operator',
          cond: {
            id: 'binary-occurrence',
            label: 'Categorical vs binary ID',
            operator: 'categorical',
            thresholdValue: null,
            unit: null,
            resolved: true,
            ambiguityNote: null,
          },
        },
        {
          desc: 'unverifiable arbitrary ID under quantitative operator',
          cond: {
            id: 'arbitrary-unverifiable-slug',
            label: 'Arbitrary slug',
            operator: 'gt',
            thresholdValue: '1000',
            unit: 'gw',
            resolved: true,
            ambiguityNote: null,
          },
        },
      ];

      for (const testCase of contradictoryCases) {
        // 1. Direct validator check
        const direct = validateAndCanonicalizeCondition(testCase.cond);
        expect(direct.valid, testCase.desc).toBe(false);
        expect(direct.demoted, testCase.desc).toBe(true);
        expect(direct.canonicalId, testCase.desc).toBeNull();
        expect(direct.condition.resolved, testCase.desc).toBe(false);
        expect(direct.diagnostic, testCase.desc).toBeTruthy();

        // 2. Through raw JSON schema validator (Gemini path)
        const payloadValidated = buildBaseValidatedInterpretation(testCase.cond);
        expect(payloadValidated.condition.resolved, testCase.desc).toBe(false);
        expect(payloadValidated.condition.id, testCase.desc).toBeNull();
        expect(payloadValidated.missingComponents, testCase.desc).toContain('condition');

        // 3. Bypassing payload validator directly into resolveCanonicalWithInterpretation
        const unvalidatedInterp: QuestionInterpretation = {
          ...buildBaseValidatedInterpretation({
            id: 'gt-1000-gw',
            operator: 'gt',
            thresholdValue: '1000',
            unit: 'gw',
          }),
          condition: testCase.cond,
        };
        const resolved = await resolveCanonicalWithInterpretation({
          rawQuestion: 'Will offshore wind target be achieved by 2030 per IEA?',
          referenceTime: FIXED_NOW,
          interpretation: unvalidatedInterp,
          providerId: 'custom-provider',
          includeDemo: false,
        });
        expect(resolved.resolution.identity.condition, testCase.desc).toEqual({
          namespace: 'condition',
          id: 'unknown',
          unresolved: true,
        });
        expect(resolved.resolution.identityComplete, testCase.desc).toBe(false);
        expect(resolved.resolution.unresolvedComponents, testCase.desc).toContain(
          'condition',
        );
        expect(resolved.resolution.autonomousDecision, testCase.desc).toBe('abstain');
        expect(resolved.resolution.abstentionReasons.join(' '), testCase.desc).toMatch(
          /Condition integrity violation|unresolved/i,
        );
      }

      // 4. End-to-end HTTP POST /v1/forecasts check with a contradictory provider response
      const badProvider: QuestionInterpreterProvider = {
        providerId: 'mock-contradictory',
        model: 'mock-model',
        isConfigured: () => true,
        getStatus: () => ({
          providerId: 'mock-contradictory',
          model: 'mock-model',
          configured: true,
          status: 'ready',
        }),
        interpretQuestion: async () => ({
          providerId: 'mock-contradictory',
          model: 'mock-model',
          interpretedAt: FIXED_NOW,
          latencyMs: 5,
          interpretation: {
            ...buildBaseValidatedInterpretation({
              id: 'gt-1000-gw',
              operator: 'gt',
              thresholdValue: '1000',
              unit: 'gw',
            }),
            condition: {
              id: 'gt-5000-gw',
              label: 'Contradictory 5000 vs 1000',
              operator: 'gt',
              thresholdValue: '1000',
              unit: 'gw',
              resolved: true,
              ambiguityNote: null,
            },
          },
        }),
      };

      const httpServer = await startTestHttpServer({
        registry: createStubRegistry(),
        now: () => FIXED_NOW,
        questionInterpreter: badProvider,
        forecastHarvestDefaults: { skipRemoteHarvest: true },
      });
      cleanups.push(httpServer.close);

      const httpRes = await fetch(`${httpServer.baseUrl}/v1/forecasts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'Will regional offshore wind capacity hit its 2030 milestone per IEA?',
        }),
      });
      expect(httpRes.status).toBe(200);
      const httpBody = (await httpRes.json()) as {
        outcomeKind: string;
        canonicalResolution: {
          identityComplete: boolean;
          unresolvedComponents: string[];
          identity: { condition: { id: string; unresolved?: boolean } };
          abstentionReasons: string[];
        };
        aiInterpretation: {
          missingComponents: string[];
          components: { condition: { id: string | null; resolved: boolean } };
        };
      };
      expect(httpBody.outcomeKind).toBe('honest-abstention');
      expect(httpBody.canonicalResolution.identityComplete).toBe(false);
      expect(httpBody.canonicalResolution.unresolvedComponents).toContain('condition');
      expect(httpBody.canonicalResolution.identity.condition).toEqual({
        namespace: 'condition',
        id: 'unknown',
        unresolved: true,
      });
      expect(httpBody.aiInterpretation.components.condition.resolved).toBe(false);
      expect(httpBody.aiInterpretation.components.condition.id).toBeNull();
      expect(httpBody.aiInterpretation.missingComponents).toContain('condition');
    });

    it('normalizes mathematically equivalent numeric representations and canonical unit synonyms consistently', async () => {
      // Direct numeric normalizer checks
      expect(normalizeConditionNumber('1000')).toBe('1000');
      expect(normalizeConditionNumber('1,000')).toBe('1000');
      expect(normalizeConditionNumber('1000.0')).toBe('1000');
      expect(normalizeConditionNumber('1000.00')).toBe('1000');
      expect(normalizeConditionNumber('+1000')).toBe('1000');
      expect(normalizeConditionNumber('01000')).toBe('1000');
      expect(normalizeConditionNumber('1e3')).toBe('1000');
      expect(normalizeConditionNumber('1.0e+3')).toBe('1000');
      expect(normalizeConditionNumber('10^3')).toBe('1000');
      expect(normalizeConditionNumber('2.50')).toBe('2.5');
      expect(normalizeConditionNumber('02.500')).toBe('2.5');
      expect(normalizeConditionNumber('25e-1')).toBe('2.5');
      expect(normalizeConditionNumber('.5')).toBe('0.5');
      expect(normalizeConditionNumber('0.50')).toBe('0.5');
      expect(normalizeConditionNumber('-0')).toBe('0');
      expect(normalizeConditionNumber('-0.00')).toBe('0');
      expect(normalizeConditionNumber('-5.0')).toBe('-5');
      expect(normalizeConditionNumber('10^27')).toBe('1e27');
      expect(normalizeConditionNumber('1e27')).toBe('1e27');
      // Ambiguous or non-numeric strings fail closed
      expect(normalizeConditionNumber('1,5')).toBeNull();
      expect(normalizeConditionNumber('1000 GW')).toBeNull();
      expect(normalizeConditionNumber('high')).toBeNull();

      // Unit synonym normalization
      expect(normalizeConditionUnit('GW')).toBe('gw');
      expect(normalizeConditionUnit('gigawatts')).toBe('gw');
      expect(normalizeConditionUnit('%')).toBe('pct');
      expect(normalizeConditionUnit('percent')).toBe('pct');
      expect(normalizeConditionUnit('Dollars')).toBe('usd');
      expect(normalizeConditionUnit('unknown')).toBeNull();
      expect(normalizeConditionUnit('1000-gw')).toBeNull();

      // Equivalent conditions produce identical canonical identity & digest
      const rawQuestion = 'Will regional offshore wind capacity hit its 2030 milestone per IEA?';
      const equivalentForms: Array<Partial<QuestionInterpretation['condition']>> = [
        { id: 'gt-1000-gw', operator: 'gt', thresholdValue: '1000', unit: 'gw' },
        { id: 'gt-1-000-gigawatts', operator: 'gt', thresholdValue: '1,000', unit: 'gigawatts' },
        { id: 'gt-1000-0-gw', operator: 'gt', thresholdValue: '1000.0', unit: 'GW' },
        { id: 'above-1000-gw', operator: 'gt', thresholdValue: '1e3', unit: 'gigawatt' },
        { id: null, operator: 'gt', thresholdValue: '+01000.00', unit: 'GW' },
      ];

      const digests: string[] = [];
      for (const form of equivalentForms) {
        const res = await resolveCanonicalWithInterpretation({
          rawQuestion,
          referenceTime: FIXED_NOW,
          interpretation: buildBaseValidatedInterpretation(form),
          providerId: 'gemini',
          includeDemo: false,
        });
        expect(res.resolution.identity.condition).toEqual({
          namespace: 'condition',
          id: 'gt-1000-gw',
        });
        digests.push(res.resolution.identityDigest);
      }
      expect(new Set(digests).size).toBe(1);

      // Signed negative vs positive stay strictly distinct (lt -5 C vs lt +5 C)
      const negRes = await resolveCanonicalWithInterpretation({
        rawQuestion,
        referenceTime: FIXED_NOW,
        interpretation: buildBaseValidatedInterpretation({
          id: 'lt-neg-5-c',
          operator: 'lt',
          thresholdValue: '-5.0',
          unit: '°C',
        }),
        providerId: 'gemini',
        includeDemo: false,
      });
      const posRes = await resolveCanonicalWithInterpretation({
        rawQuestion,
        referenceTime: FIXED_NOW,
        interpretation: buildBaseValidatedInterpretation({
          id: 'lt-5-c',
          operator: 'lt',
          thresholdValue: '5.0',
          unit: 'Celsius',
        }),
        providerId: 'gemini',
        includeDemo: false,
      });
      expect(negRes.resolution.identity.condition.id).toBe('lt-neg-5-c');
      expect(posRes.resolution.identity.condition.id).toBe('lt-5-c');
      expect(negRes.resolution.identityDigest).not.toBe(posRes.resolution.identityDigest);

      // Guard: 'gt-1-000-gw' (thousands grouping 1000) must NOT match thresholdValue '1.0' (1)
      const thousandVsOne = validateAndCanonicalizeCondition({
        id: 'gt-1-000-gw',
        label: 'Mismatch 1,000 vs 1.0',
        operator: 'gt',
        thresholdValue: '1.0',
        unit: 'gw',
        resolved: true,
        ambiguityNote: null,
      });
      expect(thousandVsOne.valid).toBe(false);
      expect(thousandVsOne.demoted).toBe(true);
    });

    it('never invents missing thresholds or units when structured values are omitted or non-numeric', async () => {
      const missingCases: Array<QuestionInterpretation['condition']> = [
        {
          id: 'gt-1000-gw',
          label: 'ID present but thresholdValue null',
          operator: 'gt',
          thresholdValue: null,
          unit: 'gw',
          resolved: true,
          ambiguityNote: null,
        },
        {
          id: null,
          label: 'Both id and thresholdValue null',
          operator: 'gt',
          thresholdValue: null,
          unit: 'gw',
          resolved: true,
          ambiguityNote: null,
        },
        {
          id: 'gt-1000-gw',
          label: 'Non-numeric thresholdValue',
          operator: 'gt',
          thresholdValue: 'high',
          unit: 'gw',
          resolved: true,
          ambiguityNote: null,
        },
        {
          id: 'gt-1000-gw',
          label: 'ID claims gw but unit is null',
          operator: 'gt',
          thresholdValue: '1000',
          unit: null,
          resolved: true,
          ambiguityNote: null,
        },
      ];

      for (const cond of missingCases) {
        const res = await resolveCanonicalWithInterpretation({
          rawQuestion: 'Will offshore wind achieve its target by 2030 per IEA?',
          referenceTime: FIXED_NOW,
          interpretation: buildBaseValidatedInterpretation(cond),
          providerId: 'gemini',
          includeDemo: false,
        });
        expect(res.resolution.identity.condition).toEqual({
          namespace: 'condition',
          id: 'unknown',
          unresolved: true,
        });
        expect(res.resolution.unresolvedComponents).toContain('condition');
        expect(res.resolution.identityComplete).toBe(false);
      }
    });

    it('preserves valid binary-occurrence and categorical conditions without forcing quantitative fields', async () => {
      const binaryInterp = buildBaseValidatedInterpretation({
        id: 'binary-occurrence',
        label: 'Independent replication published in peer-reviewed journal',
        operator: 'binary-occurrence',
        thresholdValue: null,
        unit: null,
        resolved: true,
        ambiguityNote: null,
      });
      const binaryRes = await resolveCanonicalWithInterpretation({
        rawQuestion: 'Will an independent lab verify the claim by 2030 per IEA?',
        referenceTime: FIXED_NOW,
        interpretation: binaryInterp,
        providerId: 'gemini',
        includeDemo: false,
      });
      expect(binaryRes.resolution.identityComplete).toBe(true);
      expect(binaryRes.resolution.identity.condition).toEqual({
        namespace: 'condition',
        id: 'binary-occurrence',
      });

      const milestoneBinary = buildBaseValidatedInterpretation({
        id: 'phase-3-regulatory-approval',
        label: 'Phase 3 trial receives approval',
        operator: 'binary-occurrence',
        thresholdValue: null,
        unit: null,
        resolved: true,
        ambiguityNote: null,
      });
      const milestoneRes = await resolveCanonicalWithInterpretation({
        rawQuestion: 'Will the candidate therapy pass Phase 3 review by 2030 per IEA?',
        referenceTime: FIXED_NOW,
        interpretation: milestoneBinary,
        providerId: 'gemini',
        includeDemo: false,
      });
      expect(milestoneRes.resolution.identityComplete).toBe(true);
      expect(milestoneRes.resolution.identity.condition).toEqual({
        namespace: 'condition',
        id: 'phase-3-regulatory-approval',
      });

      const categoricalInterp = buildBaseValidatedInterpretation({
        id: 'winning-party-coalition',
        label: 'Which coalition secures parliamentary majority',
        operator: 'categorical',
        thresholdValue: null,
        unit: null,
        resolved: true,
        ambiguityNote: null,
      });
      const categoricalRes = await resolveCanonicalWithInterpretation({
        rawQuestion: 'Which coalition will hold a parliamentary majority by 2030 per IEA?',
        referenceTime: FIXED_NOW,
        interpretation: categoricalInterp,
        providerId: 'gemini',
        includeDemo: false,
      });
      expect(categoricalRes.resolution.identityComplete).toBe(true);
      expect(categoricalRes.resolution.identity.condition).toEqual({
        namespace: 'condition',
        id: 'winning-party-coalition',
      });
    });

    it('preserves deterministic parser precedence when deterministic parser already resolved the condition', async () => {
      const detQuestion =
        'Will global stationary battery storage exceed 1000 GW by 2030 according to IEA?';
      const detBaseline = await resolveCanonicalQuestion(detQuestion, {
        now: new Date(FIXED_NOW),
      });

      // Even if AI supplies a contradictory condition, deterministic condition precedence wins
      const noisyAiInterp: QuestionInterpretation = {
        ...buildBaseValidatedInterpretation({
          id: 'gt-1000-gw',
          operator: 'gt',
          thresholdValue: '1000',
          unit: 'gw',
        }),
        subject: {
          id: 'battery-storage',
          label: 'Battery storage',
          namespace: 'subject',
          resolved: true,
          ambiguityNote: null,
        },
        event: {
          id: 'installed-capacity-threshold',
          label: 'Installed capacity threshold',
          namespace: 'event',
          resolved: true,
          ambiguityNote: null,
        },
        condition: {
          id: 'gt-9999-mw',
          label: 'Contradictory AI condition',
          operator: 'gt',
          thresholdValue: '1000',
          unit: 'gw',
          resolved: true,
          ambiguityNote: null,
        },
      };

      const resolved = await resolveCanonicalWithInterpretation({
        rawQuestion: detQuestion,
        referenceTime: FIXED_NOW,
        interpretation: noisyAiInterp,
        providerId: 'gemini',
        includeDemo: false,
      });

      expect(resolved.resolution.identity.condition).toEqual(
        detBaseline.identity.condition,
      );
      expect(resolved.resolution.identity.condition.id).toBe('gt-1000-gw');
      expect(resolved.resolution.identityDigest).toBe(detBaseline.identityDigest);
      // Alignment telemetry reports AI condition uncertainty without corrupting deterministic condition
      expect(resolved.deterministicVsAiComparison.outcome).toBe('uncertain');
      expect(resolved.deterministicVsAiComparison.because).toContain('condition');
    });

    it('keeps existing official identity deduplication unchanged without false-positive collisions', async () => {
      // 1. Existing official/archive deterministic identity for ORC-2025-0001 retains exact deterministic condition
      const orc1 = predictionRecords.find((r) => r.id === 'ORC-2025-0001')!;
      expect(orc1).toBeDefined();
      const orc1Baseline = await resolveCanonicalQuestion(orc1.canonicalQuestion, {
        now: new Date(FIXED_NOW),
      });
      // Deterministic baseline retains gt-1200-gw condition even if AI interpretation has conflicting condition fields
      const orc1WithAi = await resolveCanonicalWithInterpretation({
        rawQuestion: orc1.canonicalQuestion,
        referenceTime: FIXED_NOW,
        interpretation: buildBaseValidatedInterpretation({
          id: 'gt-9999-mw',
          label: 'Conflicting AI condition',
          operator: 'gt',
          thresholdValue: '1200',
          unit: 'gw',
        }),
        providerId: 'gemini',
        includeDemo: true,
      });
      expect(orc1WithAi.resolution.identity.condition).toEqual(
        orc1Baseline.identity.condition,
      );
      expect(orc1WithAi.resolution.identity.condition.id).toBe('gt-1200-gw');

      // 2. When AI leaves non-deterministic components unresolved, full identity & identityDigest stay bit-for-bit identical
      const passThroughAi = validateQuestionInterpretationPayload(
        buildValidGeminiJsonPayload({
          subject: {
            id: null,
            label: null,
            namespace: 'subject',
            resolved: false,
            ambiguityNote: 'Unspecified.',
          },
          event: {
            id: null,
            label: null,
            namespace: 'event',
            resolved: false,
            ambiguityNote: 'Unspecified.',
          },
          decidingAuthority: {
            id: null,
            label: null,
            namespace: 'authority',
            resolved: false,
            ambiguityNote: 'Unspecified.',
          },
          condition: {
            id: 'gt-1200-gw',
            label: 'Exceeds 1,200 GW',
            operator: 'gt',
            thresholdValue: '1,200',
            unit: 'gw',
            resolved: true,
            ambiguityNote: null,
          },
        }),
        {
          question: orc1.canonicalQuestion,
          referenceTime: FIXED_NOW,
          providerId: 'gemini',
        },
      );
      const orc1Unchanged = await resolveCanonicalWithInterpretation({
        rawQuestion: orc1.canonicalQuestion,
        referenceTime: FIXED_NOW,
        interpretation: passThroughAi,
        providerId: 'gemini',
        includeDemo: true,
      });
      expect(orc1Unchanged.resolution.identity).toEqual(orc1Baseline.identity);
      expect(orc1Unchanged.resolution.identityDigest).toBe(
        orc1Baseline.identityDigest,
      );

      // 3. Official registry deduplication matches gt-1000-gw across equivalent formats, never gt-5000-gw
      const sameRawQuestion =
        'Will regional offshore wind capacity hit its 2030 milestone per IEA?';
      const baseOfficialRes = await resolveCanonicalWithInterpretation({
        rawQuestion: sameRawQuestion,
        referenceTime: FIXED_NOW,
        interpretation: buildBaseValidatedInterpretation({
          id: 'gt-1000-gw',
          operator: 'gt',
          thresholdValue: '1000',
          unit: 'gw',
        }),
        providerId: 'gemini',
        includeDemo: false,
      });
      const mockOfficialRecord: PredictionRecord = {
        ...orc1,
        id: 'ORC-2026-0099',
        canonicalQuestion:
          'Will regional offshore wind capacity exceed 1000 GW by 2030 per IEA?',
        demo: false,
      };
      const registry = createStubRegistry({
        officialRecords: [mockOfficialRecord],
        byIdentity: new Map([
          [baseOfficialRes.resolution.identityDigest, mockOfficialRecord],
        ]),
      });

      const equivalentMatch = await resolveCanonicalWithInterpretation({
        rawQuestion: sameRawQuestion,
        referenceTime: FIXED_NOW,
        interpretation: buildBaseValidatedInterpretation({
          id: 'gt-1-000-gigawatts',
          operator: 'gt',
          thresholdValue: '1e3',
          unit: 'gigawatts',
        }),
        providerId: 'gemini',
        registry,
        includeDemo: false,
      });
      expect(equivalentMatch.resolution.identityDigest).toBe(
        baseOfficialRes.resolution.identityDigest,
      );
      expect(equivalentMatch.resolution.autonomousDecision).toBe(
        'deduplicated-official',
      );
      expect(equivalentMatch.resolution.existingOfficialRecord?.id).toBe(
        'ORC-2026-0099',
      );

      const distinctThreshold = await resolveCanonicalWithInterpretation({
        rawQuestion: sameRawQuestion,
        referenceTime: FIXED_NOW,
        interpretation: buildBaseValidatedInterpretation({
          id: 'gt-5000-gw',
          operator: 'gt',
          thresholdValue: '5000',
          unit: 'gw',
        }),
        providerId: 'gemini',
        registry,
        includeDemo: false,
      });
      expect(distinctThreshold.resolution.identityDigest).not.toBe(
        baseOfficialRes.resolution.identityDigest,
      );
      expect(distinctThreshold.resolution.identityComplete).toBe(true);
      expect(distinctThreshold.resolution.autonomousDecision).not.toBe(
        'deduplicated-official',
      );
      expect(distinctThreshold.resolution.autonomousDecision).toBe('abstain');
      expect(distinctThreshold.resolution.existingOfficialRecord).toBeNull();
    });
  });

  describe('5. Stage 2B-2A.2: Symmetric Non-Quantitative Condition Type Validation', () => {
    function buildNonQuantInterpretation(
      conditionOverride: Partial<QuestionInterpretation['condition']>,
    ): QuestionInterpretation {
      return validateQuestionInterpretationPayload(
        buildValidGeminiJsonPayload({
          subject: {
            id: 'grid-storage-deployment',
            label: 'Grid storage deployment',
            namespace: 'subject',
            resolved: true,
            ambiguityNote: null,
          },
          event: {
            id: 'milestone-verification',
            label: 'Milestone verification',
            namespace: 'event',
            resolved: true,
            ambiguityNote: null,
          },
          condition: {
            id: 'binary-occurrence',
            label: 'Milestone occurs',
            operator: 'binary-occurrence',
            thresholdValue: null,
            unit: null,
            resolved: true,
            ambiguityNote: null,
            ...conditionOverride,
          },
        }),
        {
          question: 'Will the regional offshore wind milestone occur by 2030 per IEA?',
          referenceTime: FIXED_NOW,
          providerId: 'gemini',
        },
      );
    }

    it('rejects binary-occurrence + categorical-* and categorical + binary-occurrence-* symmetrically while preserving fail-closed diagnostics', async () => {
      const symmetricCrossTypeCases: Array<{
        desc: string;
        operator: 'binary-occurrence' | 'categorical';
        id: string;
        expectedDiagnosticSubstring: string;
      }> = [
        {
          desc: 'binary-occurrence + categorical-* (prefixed)',
          operator: 'binary-occurrence',
          id: 'categorical-winning-coalition',
          expectedDiagnosticSubstring:
            "indicates categorical condition while operator is 'binary-occurrence'",
        },
        {
          desc: 'binary-occurrence + categorical_* (normalized to categorical-*)',
          operator: 'binary-occurrence',
          id: 'categorical_outcome',
          expectedDiagnosticSubstring:
            "indicates categorical condition while operator is 'binary-occurrence'",
        },
        {
          desc: 'categorical + binary-occurrence-* (prefixed)',
          operator: 'categorical',
          id: 'binary-occurrence-phase-3',
          expectedDiagnosticSubstring:
            "indicates binary-occurrence while operator is 'categorical'",
        },
        {
          desc: 'categorical + binary_occurrence_* (normalized to binary-occurrence-*)',
          operator: 'categorical',
          id: 'binary_occurrence_milestone',
          expectedDiagnosticSubstring:
            "indicates binary-occurrence while operator is 'categorical'",
        },
        {
          desc: 'binary-occurrence + exact categorical (cross-type exact)',
          operator: 'binary-occurrence',
          id: 'categorical',
          expectedDiagnosticSubstring:
            "indicates categorical condition while operator is 'binary-occurrence'",
        },
        {
          desc: 'categorical + exact binary-occurrence (cross-type exact)',
          operator: 'categorical',
          id: 'binary-occurrence',
          expectedDiagnosticSubstring:
            "indicates binary-occurrence while operator is 'categorical'",
        },
      ];

      for (const tc of symmetricCrossTypeCases) {
        const direct = validateAndCanonicalizeCondition({
          id: tc.id,
          label: tc.desc,
          operator: tc.operator,
          thresholdValue: null,
          unit: null,
          resolved: true,
          ambiguityNote: null,
        });
        expect(direct.valid, tc.desc).toBe(false);
        expect(direct.demoted, tc.desc).toBe(true);
        expect(direct.kind, tc.desc).toBe('unresolved');
        expect(direct.canonicalId, tc.desc).toBeNull();
        expect(direct.condition.resolved, tc.desc).toBe(false);
        expect(direct.condition.id, tc.desc).toBeNull();
        expect(direct.diagnostic, tc.desc).toContain(
          tc.expectedDiagnosticSubstring,
        );

        const payloadValidated = buildNonQuantInterpretation({
          id: tc.id,
          operator: tc.operator,
          thresholdValue: null,
          unit: null,
        });
        expect(payloadValidated.condition.resolved, tc.desc).toBe(false);
        expect(payloadValidated.condition.id, tc.desc).toBeNull();
        expect(payloadValidated.missingComponents, tc.desc).toContain('condition');
        expect(
          payloadValidated.ambiguousComponents.some(
            (entry) =>
              entry.component === 'condition' &&
              entry.reason.includes(tc.expectedDiagnosticSubstring),
          ),
          tc.desc,
        ).toBe(true);

        // Bypass payload validator straight into service resolver
        const unvalidatedInterp: QuestionInterpretation = {
          ...buildNonQuantInterpretation({
            id: 'binary-occurrence',
            operator: 'binary-occurrence',
          }),
          condition: {
            id: tc.id,
            label: tc.desc,
            operator: tc.operator,
            thresholdValue: null,
            unit: null,
            resolved: true,
            ambiguityNote: null,
          },
        };
        const resolved = await resolveCanonicalWithInterpretation({
          rawQuestion: 'Will the regional offshore wind milestone occur by 2030 per IEA?',
          referenceTime: FIXED_NOW,
          interpretation: unvalidatedInterp,
          providerId: 'custom-provider',
          includeDemo: false,
        });
        expect(resolved.resolution.identity.condition, tc.desc).toEqual({
          namespace: 'condition',
          id: 'unknown',
          unresolved: true,
        });
        expect(resolved.resolution.unresolvedComponents, tc.desc).toContain(
          'condition',
        );
        expect(resolved.resolution.abstentionReasons.join(' '), tc.desc).toContain(
          tc.expectedDiagnosticSubstring,
        );
      }
    });

    it('accepts valid custom binary-occurrence and categorical identifiers (including same-type prefixes) while leaving quantitative normalization intact', async () => {
      const validNonQuantCases: Array<{
        operator: 'binary-occurrence' | 'categorical';
        id: string;
        expectedCanonicalId: string;
      }> = [
        {
          operator: 'binary-occurrence',
          id: 'binary-occurrence',
          expectedCanonicalId: 'binary-occurrence',
        },
        {
          operator: 'binary-occurrence',
          id: 'binary-occurrence-phase-3',
          expectedCanonicalId: 'binary-occurrence-phase-3',
        },
        {
          operator: 'binary-occurrence',
          id: 'phase-3-regulatory-approval',
          expectedCanonicalId: 'phase-3-regulatory-approval',
        },
        {
          operator: 'binary-occurrence',
          id: 'non-categorical-event',
          expectedCanonicalId: 'non-categorical-event',
        },
        {
          operator: 'categorical',
          id: 'categorical',
          expectedCanonicalId: 'categorical',
        },
        {
          operator: 'categorical',
          id: 'categorical-winning-coalition',
          expectedCanonicalId: 'categorical-winning-coalition',
        },
        {
          operator: 'categorical',
          id: 'winning-party-coalition',
          expectedCanonicalId: 'winning-party-coalition',
        },
        {
          operator: 'categorical',
          id: 'multi-binary-outcome',
          expectedCanonicalId: 'multi-binary-outcome',
        },
      ];

      for (const tc of validNonQuantCases) {
        const direct = validateAndCanonicalizeCondition({
          id: tc.id,
          label: `Valid ${tc.operator}`,
          operator: tc.operator,
          thresholdValue: null,
          unit: null,
          resolved: true,
          ambiguityNote: null,
        });
        expect(direct.valid, tc.id).toBe(true);
        expect(direct.demoted, tc.id).toBe(false);
        expect(direct.kind, tc.id).toBe(tc.operator);
        expect(direct.canonicalId, tc.id).toBe(tc.expectedCanonicalId);
        expect(direct.condition.resolved, tc.id).toBe(true);
        expect(direct.diagnostic, tc.id).toBeNull();

        const resolved = await resolveCanonicalWithInterpretation({
          rawQuestion: 'Will the regional offshore wind milestone occur by 2030 per IEA?',
          referenceTime: FIXED_NOW,
          interpretation: buildNonQuantInterpretation({
            id: tc.id,
            operator: tc.operator,
            thresholdValue: null,
            unit: null,
          }),
          providerId: 'gemini',
          includeDemo: false,
        });
        expect(resolved.resolution.identityComplete, tc.id).toBe(true);
        expect(resolved.resolution.identity.condition, tc.id).toEqual({
          namespace: 'condition',
          id: tc.expectedCanonicalId,
        });
      }

      // Quantitative canonicalization remains completely unchanged
      const quantCheck = validateAndCanonicalizeCondition({
        id: 'gt-1-000-gigawatts',
        label: 'Exceeds 1,000 GW',
        operator: 'gt',
        thresholdValue: '1e3',
        unit: 'GW',
        resolved: true,
        ambiguityNote: null,
      });
      expect(quantCheck.valid).toBe(true);
      expect(quantCheck.kind).toBe('quantitative');
      expect(quantCheck.canonicalId).toBe('gt-1000-gw');
    });
  });

  describe('6. Bounded Resilience, Single-Layer Retries, Real Timeouts & Error Non-Fabrication', () => {
    it('enforces bounded defaults (28s total <= 30s max, 18.2s attempt on 2 attempts, 8192 output tokens, low thinking), configurable attemptTimeoutMs, and single-layer retryOptions.attempts=1', () => {
      expect(DEFAULT_GEMINI_TIMEOUT_MS).toBe(28_000);
      expect(DEFAULT_GEMINI_ATTEMPT_TIMEOUT_MS).toBe(18_200);
      expect(MAX_GEMINI_TIMEOUT_MS).toBe(30_000);
      expect(DEFAULT_GEMINI_MAX_ATTEMPTS).toBe(2);
      expect(MAX_GEMINI_MAX_ATTEMPTS).toBe(3);
      expect(DEFAULT_GEMINI_MAX_OUTPUT_TOKENS).toBe(8_192);
      expect(MAX_GEMINI_MAX_OUTPUT_TOKENS).toBe(65_536);
      expect(MIN_GEMINI_MAX_OUTPUT_TOKENS).toBe(256);
      expect(DEFAULT_GEMINI_THINKING_LEVEL).toBe('low');
      expect(DEFAULT_GEMINI_RETRY_INITIAL_DELAY_MS).toBe(600);
      expect(DEFAULT_GEMINI_RETRY_MAX_DELAY_MS).toBe(3_000);

      const defaults = readGeminiConfigFromEnv({});
      expect(defaults.timeoutMs).toBe(28_000);
      expect(defaults.attemptTimeoutMs).toBe(18_200);
      expect(defaults.maxAttempts).toBe(2);
      expect(defaults.maxOutputTokens).toBe(8_192);
      expect(defaults.thinkingLevel).toBe('low');

      const threeAttempts = readGeminiConfigFromEnv({
        GEMINI_TIMEOUT_MS: '28000',
        GEMINI_MAX_ATTEMPTS: '3',
      });
      expect(threeAttempts.attemptTimeoutMs).toBe(12_600);

      const maxClamped = readGeminiConfigFromEnv({
        GEMINI_TIMEOUT_MS: '120000',
        GEMINI_ATTEMPT_TIMEOUT_MS: '99999',
        GEMINI_MAX_ATTEMPTS: '10',
        GEMINI_MAX_OUTPUT_TOKENS: '200000',
      });
      expect(maxClamped.timeoutMs).toBe(30_000);
      expect(maxClamped.attemptTimeoutMs).toBe(30_000);
      expect(maxClamped.maxAttempts).toBe(3);
      expect(maxClamped.maxOutputTokens).toBe(65_536);

      const customAttempt = readGeminiConfigFromEnv({
        GEMINI_TIMEOUT_MS: '30000',
        GEMINI_ATTEMPT_TIMEOUT_MS: '12000',
        GEMINI_MAX_ATTEMPTS: '3',
        GEMINI_MAX_OUTPUT_TOKENS: '16384',
        GEMINI_THINKING_LEVEL: 'medium',
      });
      expect(customAttempt.timeoutMs).toBe(30_000);
      expect(customAttempt.attemptTimeoutMs).toBe(12_000);
      expect(customAttempt.maxOutputTokens).toBe(16_384);
      expect(customAttempt.thinkingLevel).toBe('medium');

      const singleAttempt = readGeminiConfigFromEnv({
        GEMINI_TIMEOUT_MS: '20000',
        GEMINI_MAX_ATTEMPTS: '1',
      });
      expect(singleAttempt.attemptTimeoutMs).toBe(20_000);
    });

    it('recovers from transient HTTP 503 via real @google/genai + fetch with zero model fallback and zero cross-layer retry multiplication', async () => {
      const requestedUrls: string[] = [];
      const sleepDelays: number[] = [];
      const originalFetch = globalThis.fetch;
      let attemptSeen = 0;

      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async (input, init) => {
          const url =
            typeof input === 'string'
              ? input
              : input instanceof URL
                ? input.href
                : input.url;
          if (!url.startsWith('https://generativelanguage.googleapis.com/')) {
            return originalFetch(input, init);
          }
          requestedUrls.push(url);
          attemptSeen += 1;
          if (attemptSeen <= 2) {
            return new Response(
              JSON.stringify({
                error: {
                  code: 503,
                  message: 'The model is temporarily overloaded. Please try again.',
                  status: 'UNAVAILABLE',
                },
              }),
              {
                status: 503,
                headers: { 'Content-Type': 'application/json' },
              },
            );
          }
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    role: 'model',
                    parts: [{ text: JSON.stringify(buildValidGeminiJsonPayload()) }],
                  },
                  finishReason: 'STOP',
                },
              ],
            }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            },
          );
        });

      try {
        const interpreter = createGeminiQuestionInterpreterFromEnv(
          {
            GEMINI_API_KEY: 'AIzaSyFakeSdk503RecoveryTestKey12345678',
            GEMINI_TIMEOUT_MS: '25000',
            GEMINI_MAX_ATTEMPTS: '3',
          },
          {
            now: () => FIXED_NOW,
            sleep: async (ms) => {
              sleepDelays.push(ms);
            },
            random: () => 0.5,
            rateLimiter: createPassthroughGeminiRateLimiter(),
          },
        );

        const res = await interpreter.interpretQuestion({
          question: 'Will global battery storage exceed 1000 GW by 2030 per IEA?',
          referenceTime: FIXED_NOW,
        });

        expect(res.model).toBe('gemini-3.5-flash-lite');
        expect(res.interpretation.subject.id).toBe('battery-storage');
        // Exactly 3 HTTP fetches total (1 per interpreter attempt; zero SDK retry multiplication)
        expect(requestedUrls).toHaveLength(3);
        expect(
          requestedUrls.every((u) =>
            u.includes('/models/gemini-3.5-flash-lite:generateContent'),
          ),
        ).toBe(true);
        // Equal-jitter exponential backoff at random=0.5: 600*0.75=450, 1200*0.75=900
        expect(sleepDelays).toEqual([450, 900]);
      } finally {
        fetchSpy.mockRestore();
      }
    });

    it('fails closed with HTTP 503 provider_upstream_error on persistent HTTP 503 via real @google/genai + fetch and POST /v1/forecasts with zero fabricated probabilities', async () => {
      const requestedUrls: string[] = [];
      const sleepDelays: number[] = [];
      const fakeSecret = 'AIzaSyFakeSdkPersistent503Key123456789';
      const originalFetch = globalThis.fetch;

      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async (input, init) => {
          const url =
            typeof input === 'string'
              ? input
              : input instanceof URL
                ? input.href
                : input.url;
          if (!url.startsWith('https://generativelanguage.googleapis.com/')) {
            return originalFetch(input, init);
          }
          requestedUrls.push(url);
          return new Response(
            JSON.stringify({
              error: {
                code: 503,
                message: `Upstream temporarily unavailable for key=${fakeSecret}`,
                status: 'UNAVAILABLE',
              },
            }),
            {
              status: 503,
              headers: { 'Content-Type': 'application/json' },
            },
          );
        });

      try {
        const interpreter = createGeminiQuestionInterpreterFromEnv(
          {
            GEMINI_API_KEY: fakeSecret,
            GEMINI_TIMEOUT_MS: '25000',
            GEMINI_MAX_ATTEMPTS: '3',
          },
          {
            now: () => FIXED_NOW,
            sleep: async (ms) => {
              sleepDelays.push(ms);
            },
            random: () => 1,
            rateLimiter: createPassthroughGeminiRateLimiter(),
          },
        );

        await expect(
          interpreter.interpretQuestion({
            question: 'Will global battery storage exceed 1000 GW by 2030 per IEA?',
            referenceTime: FIXED_NOW,
          }),
        ).rejects.toMatchObject({
          name: 'QuestionInterpretationError',
          code: 'provider_upstream_error',
          httpStatus: 503,
          retryable: true,
        });

        // Strictly maxAttempts=3 fetches (never 3*3=9!) and zero fallback model URLs
        expect(requestedUrls).toHaveLength(3);
        expect(sleepDelays).toEqual([600, 1200]);

        // Verify POST /v1/forecasts emits 503 provider-failure with ZERO fabricated probabilities or false abstention
        const { baseUrl, close } = await startTestHttpServer({
          registry: createStubRegistry(),
          now: () => FIXED_NOW,
          questionInterpreter: interpreter,
          forecastHarvestDefaults: { skipRemoteHarvest: true },
        });
        cleanups.push(close);

        const httpRes = await originalFetch(`${baseUrl}/v1/forecasts`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            question: 'Will global battery storage exceed 1000 GW by 2030 per IEA?',
          }),
        });
        expect(httpRes.status).toBe(503);
        const rawText = await httpRes.text();
        expect(rawText).not.toContain(fakeSecret);
        const body = JSON.parse(rawText) as Record<string, unknown>;
        expect(body.outcomeKind).toBe('provider-failure');
        expect(body.error).toBe('provider_upstream_error');
        expect(body.retryable).toBe(true);
        expect(body.pipelineInvoked).toBe(false);
        expect(body.isEmpiricalForecast).toBeUndefined();
        expect(body.forecastKind).toBeUndefined();
        expect(body.probabilityDistribution).toBeUndefined();
        expect(body.pipeline).toBeUndefined();
      } finally {
        fetchSpy.mockRestore();
      }
    });

    it('respects explicit short Retry-After on HTTP 429, halts non-aggressively on long 120s retryDelay, propagates global cooldown + Retry-After header, and fails closed without fabricated output', async () => {
      const requestedUrls: string[] = [];
      const sleepDelays: number[] = [];
      const fakeSecret = 'AIzaSyFakeSdk429KeyForUnitTests1234567';
      const originalFetch = globalThis.fetch;
      let calls = 0;

      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async (input, init) => {
          const url =
            typeof input === 'string'
              ? input
              : input instanceof URL
                ? input.href
                : input.url;
          if (!url.startsWith('https://generativelanguage.googleapis.com/')) {
            return originalFetch(input, init);
          }
          requestedUrls.push(url);
          calls += 1;
          if (calls === 1) {
            return new Response(
              JSON.stringify({
                error: {
                  code: 429,
                  message: 'RESOURCE_EXHAUSTED: "retryDelay": "2s"',
                  status: 'RESOURCE_EXHAUSTED',
                },
              }),
              {
                status: 429,
                headers: { 'Content-Type': 'application/json' },
              },
            );
          }
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    role: 'model',
                    parts: [{ text: JSON.stringify(buildValidGeminiJsonPayload()) }],
                  },
                  finishReason: 'STOP',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        });

      try {
        let virtualMs = 1_764_244_800_000;
        const limiter = new InMemoryGeminiRateLimiter({
          maxRpm: 100,
          minIntervalMs: 0,
          nowMs: () => virtualMs,
          sleep: async (ms) => {
            virtualMs += ms;
          },
        });
        const recovering = createGeminiQuestionInterpreterFromEnv(
          {
            GEMINI_API_KEY: fakeSecret,
            GEMINI_MAX_ATTEMPTS: '3',
          },
          {
            now: () => FIXED_NOW,
            nowMs: () => virtualMs,
            rateLimiter: limiter,
            sleep: async (ms) => {
              sleepDelays.push(ms);
              virtualMs += ms;
            },
            random: () => 0,
          },
        );
        const ok = await recovering.interpretQuestion({
          question: 'Will global battery storage exceed 1000 GW by 2030 per IEA?',
          referenceTime: FIXED_NOW,
        });
        expect(ok.model).toBe('gemini-3.5-flash-lite');
        expect(requestedUrls).toHaveLength(2);
        // Short retryDelay "2s" (=2000 ms) fits inside remaining deadline and is honored cleanly
        expect(sleepDelays).toEqual([2000]);

        // Now 429 with huge 120s retryDelay -> MUST NOT clamp to 3s or retry aggressively!
        // Stops immediately after 1 call, sleeps 0ms, and records global cooldown for 120s.
        requestedUrls.length = 0;
        sleepDelays.length = 0;
        fetchSpy.mockImplementation(async (input, init) => {
          const url =
            typeof input === 'string'
              ? input
              : input instanceof URL
                ? input.href
                : input.url;
          if (!url.startsWith('https://generativelanguage.googleapis.com/')) {
            return originalFetch(input, init);
          }
          requestedUrls.push(url);
          return new Response(
            JSON.stringify({
              error: {
                code: 429,
                message: `Quota exceeded key=${fakeSecret} "retryDelay": "120s"`,
                status: 'RESOURCE_EXHAUSTED',
              },
            }),
            { status: 429, headers: { 'Content-Type': 'application/json' } },
          );
        });

        await expect(
          recovering.interpretQuestion({
            question: 'Will global battery storage exceed 1000 GW by 2030 per IEA?',
            referenceTime: FIXED_NOW,
          }),
        ).rejects.toMatchObject({
          code: 'provider_rate_limited',
          httpStatus: 429,
          retryable: true,
          retryAfterMs: 120_000,
        });
        expect(requestedUrls).toHaveLength(1);
        expect(sleepDelays).toEqual([]);

        // Verify POST /v1/forecasts honors active cooldown (0 extra Gemini calls!) + Retry-After header
        requestedUrls.length = 0;
        const { baseUrl, close } = await startTestHttpServer({
          registry: createStubRegistry(),
          now: () => FIXED_NOW,
          questionInterpreter: recovering,
          forecastHarvestDefaults: { skipRemoteHarvest: true },
        });
        cleanups.push(close);

        const res429 = await originalFetch(`${baseUrl}/v1/forecasts`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            question: 'Will global battery storage exceed 1000 GW by 2030 per IEA?',
          }),
        });
        expect(res429.status).toBe(429);
        expect(res429.headers.get('retry-after')).toBe('120');
        expect(requestedUrls).toHaveLength(0);
        const text429 = await res429.text();
        expect(text429).not.toContain(fakeSecret);
        const body429 = JSON.parse(text429) as Record<string, unknown>;
        expect(body429.outcomeKind).toBe('provider-failure');
        expect(body429.error).toBe('provider_rate_limited');
        expect(body429.retryAfterMs).toBe(120_000);
        expect(body429.pipelineInvoked).toBe(false);
        expect(body429.isEmpiricalForecast).toBeUndefined();
        expect(body429.forecastKind).toBeUndefined();
        expect(body429.probabilityDistribution).toBeUndefined();
        expect(body429.pipeline).toBeUndefined();
      } finally {
        fetchSpy.mockRestore();
      }
    });

    it('recovers from real per-attempt timeout with fresh AbortSignal and enforces global timeout cap across retries', async () => {
      const attemptSignalAbortedAtStart: boolean[] = [];
      const attemptErrors: string[] = [];
      const originalFetch = globalThis.fetch;
      let callNum = 0;

      // Helper fetch stub that hangs until its AbortSignal fires on designated attempts
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async (input, init) => {
          const url =
            typeof input === 'string'
              ? input
              : input instanceof URL
                ? input.href
                : input.url;
          if (!url.startsWith('https://generativelanguage.googleapis.com/')) {
            return originalFetch(input, init);
          }
          callNum += 1;
          const sig = init?.signal ?? (input instanceof Request ? input.signal : undefined);
          attemptSignalAbortedAtStart.push(Boolean(sig?.aborted));

          if (callNum === 1) {
            return new Promise<Response>((_resolve, reject) => {
              if (!sig) {
                reject(new Error('Expected attempt AbortSignal'));
                return;
              }
              if (sig.aborted) {
                reject(sig.reason);
                return;
              }
              sig.addEventListener(
                'abort',
                () => {
                  const reason =
                    sig.reason instanceof Error
                      ? sig.reason
                      : new Error('Aborted');
                  attemptErrors.push(reason.name);
                  reject(reason);
                },
                { once: true },
              );
            });
          }

          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    role: 'model',
                    parts: [{ text: JSON.stringify(buildValidGeminiJsonPayload()) }],
                  },
                  finishReason: 'STOP',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        });

      try {
        // Part A: Real AbortSignal.timeout(1000) fires on attempt 1; attempt 2 gets a FRESH non-aborted signal and succeeds!
        const recoveryInterp = new GeminiQuestionInterpreter({
          apiKey: 'AIzaSyFakeSdkTimeoutRecoveryKey1234567',
          timeoutMs: 2_600,
          attemptTimeoutMs: 1_000,
          maxAttempts: 2,
          retryInitialDelayMs: 50,
          retryMaxDelayMs: 50,
          rateLimiter: createPassthroughGeminiRateLimiter(),
          now: () => FIXED_NOW,
        });

        const recovered = await recoveryInterp.interpretQuestion({
          question: 'Will global battery storage exceed 1000 GW by 2030 per IEA?',
          referenceTime: FIXED_NOW,
        });
        expect(recovered.model).toBe('gemini-3.5-flash-lite');
        expect(attemptSignalAbortedAtStart).toEqual([false, false]);
        expect(attemptErrors).toHaveLength(1);
        expect(['AbortError', 'TimeoutError']).toContain(attemptErrors[0]);

        // Part B: Persistent hangs enforce total global timeout budget (~1400ms, never 3 * 1000ms + sleeps)
        callNum = 0;
        const hangAllSpy = fetchSpy.mockImplementation(async (input, init) => {
          const url =
            typeof input === 'string'
              ? input
              : input instanceof URL
                ? input.href
                : input.url;
          if (!url.startsWith('https://generativelanguage.googleapis.com/')) {
            return originalFetch(input, init);
          }
          callNum += 1;
          const sig = init?.signal ?? (input instanceof Request ? input.signal : undefined);
          return new Promise<Response>((_resolve, reject) => {
            if (!sig) {
              reject(new Error('Expected attempt AbortSignal'));
              return;
            }
            if (sig.aborted) {
              reject(sig.reason);
              return;
            }
            sig.addEventListener(
              'abort',
              () => {
                reject(
                  sig.reason instanceof Error ? sig.reason : new Error('Aborted'),
                );
              },
              { once: true },
            );
          });
        });

        const cappedInterp = new GeminiQuestionInterpreter({
          apiKey: 'AIzaSyFakeSdkTotalTimeoutCapKey123456',
          timeoutMs: 1_400,
          attemptTimeoutMs: 1_000,
          maxAttempts: 3,
          retryInitialDelayMs: 100,
          retryMaxDelayMs: 100,
          rateLimiter: createPassthroughGeminiRateLimiter(),
          now: () => FIXED_NOW,
        });

        const startMs = Date.now();
        await expect(
          cappedInterp.interpretQuestion({
            question: 'Will global battery storage exceed 1000 GW by 2030 per IEA?',
            referenceTime: FIXED_NOW,
          }),
        ).rejects.toMatchObject({
          code: 'provider_timeout',
          httpStatus: 504,
          retryable: true,
        });
        const elapsedMs = Date.now() - startMs;
        expect(elapsedMs).toBeGreaterThanOrEqual(900);
        // Must stay strictly bounded by global timeoutMs + small scheduler slack
        expect(elapsedMs).toBeLessThan(2_200);
        expect(callNum).toBeGreaterThanOrEqual(1);
        expect(callNum).toBeLessThanOrEqual(2);
        void hangAllSpy;
      } finally {
        fetchSpy.mockRestore();
      }
    }, 10_000);

    it('recovers from Node TypeError(fetch failed) + ECONNRESET via real @google/genai and maps persistent network failure without fabrication', async () => {
      const originalFetch = globalThis.fetch;
      const requestedUrls: string[] = [];
      let callNum = 0;

      const makeEconnreset = () =>
        Object.assign(new TypeError('fetch failed'), {
          cause: Object.assign(new Error('read ECONNRESET'), {
            code: 'ECONNRESET',
          }),
        });

      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async (input, init) => {
          const url =
            typeof input === 'string'
              ? input
              : input instanceof URL
                ? input.href
                : input.url;
          if (!url.startsWith('https://generativelanguage.googleapis.com/')) {
            return originalFetch(input, init);
          }
          requestedUrls.push(url);
          callNum += 1;
          if (callNum === 1) {
            throw makeEconnreset();
          }
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    role: 'model',
                    parts: [{ text: JSON.stringify(buildValidGeminiJsonPayload()) }],
                  },
                  finishReason: 'STOP',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        });

      try {
        const netInterp = new GeminiQuestionInterpreter({
          apiKey: 'AIzaSyFakeSdkNetworkResetKey12345678',
          maxAttempts: 3,
          retryInitialDelayMs: 10,
          retryMaxDelayMs: 20,
          rateLimiter: createPassthroughGeminiRateLimiter(),
          now: () => FIXED_NOW,
        });

        // Recovers on attempt 2 (proving Node TypeError: fetch failed is retried by adapter!)
        const recovered = await netInterp.interpretQuestion({
          question: 'Will global battery storage exceed 1000 GW by 2030 per IEA?',
          referenceTime: FIXED_NOW,
        });
        expect(recovered.model).toBe('gemini-3.5-flash-lite');
        expect(requestedUrls).toHaveLength(2);

        // Persistent network failure across all 3 attempts -> provider_network_error
        requestedUrls.length = 0;
        fetchSpy.mockImplementation(async (input, init) => {
          const url =
            typeof input === 'string'
              ? input
              : input instanceof URL
                ? input.href
                : input.url;
          if (!url.startsWith('https://generativelanguage.googleapis.com/')) {
            return originalFetch(input, init);
          }
          requestedUrls.push(url);
          throw makeEconnreset();
        });

        await expect(
          netInterp.interpretQuestion({
            question: 'Will global battery storage exceed 1000 GW by 2030 per IEA?',
            referenceTime: FIXED_NOW,
          }),
        ).rejects.toMatchObject({
          code: 'provider_network_error',
          httpStatus: 502,
          retryable: true,
        });
        expect(requestedUrls).toHaveLength(3);

        // HTTP endpoint emits 502 provider-failure with ZERO fabricated probabilities
        const { baseUrl, close } = await startTestHttpServer({
          registry: createStubRegistry(),
          now: () => FIXED_NOW,
          questionInterpreter: netInterp,
          forecastHarvestDefaults: { skipRemoteHarvest: true },
        });
        cleanups.push(close);

        const netHttpRes = await originalFetch(`${baseUrl}/v1/forecasts`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            question: 'Will global battery storage exceed 1000 GW by 2030 per IEA?',
          }),
        });
        expect(netHttpRes.status).toBe(502);
        const netBody = (await netHttpRes.json()) as Record<string, unknown>;
        expect(netBody.outcomeKind).toBe('provider-failure');
        expect(netBody.error).toBe('provider_network_error');
        expect(netBody.retryable).toBe(true);
        expect(netBody.pipelineInvoked).toBe(false);
        expect(netBody.isEmpiricalForecast).toBeUndefined();
        expect(netBody.forecastKind).toBeUndefined();
        expect(netBody.probabilityDistribution).toBeUndefined();
        expect(netBody.pipeline).toBeUndefined();
      } finally {
        fetchSpy.mockRestore();
      }
    });

    it('enforces retry time-limit guard (skips retry sleep exceeding remaining budget) and respects caller AbortSignal without fabricated output', async () => {
      const sleepCalls: number[] = [];
      let attempts = 0;

      // Remaining budget guard: timeoutMs=1000, retryInitialDelayMs=1500 -> cannot wastefully sleep 1500ms past deadline!
      const tightBudgetInterp = new GeminiQuestionInterpreter({
        apiKey: 'AIzaSyFakeTightBudgetTestKey123456789',
        timeoutMs: 1_000,
        attemptTimeoutMs: 1_000,
        maxAttempts: 3,
        retryInitialDelayMs: 1_500,
        retryMaxDelayMs: 1_500,
        random: () => 1,
        sleep: async (ms) => {
          sleepCalls.push(ms);
        },
        client: createMockGeminiClient(async () => {
          attempts += 1;
          throw new ApiError({
            status: 503,
            message: 'Upstream 503',
          });
        }),
      });

      await expect(
        tightBudgetInterp.interpretQuestion({
          question: 'Will global battery storage exceed 1000 GW by 2030 per IEA?',
          referenceTime: FIXED_NOW,
        }),
      ).rejects.toMatchObject({
        code: 'provider_upstream_error',
        httpStatus: 503,
        retryable: true,
      });
      // Immediately terminated without sleeping past total timeout budget!
      expect(attempts).toBe(1);
      expect(sleepCalls).toEqual([]);

      // Caller AbortSignal aborts immediately without retrying
      const callerController = new AbortController();
      let callerAttempts = 0;
      const abortInterp = new GeminiQuestionInterpreter({
        apiKey: 'AIzaSyFakeCallerAbortTestKey12345678',
        maxAttempts: 3,
        client: createMockGeminiClient(async () => {
          callerAttempts += 1;
          callerController.abort(new Error('client disconnected'));
          throw new ApiError({ status: 503, message: '503' });
        }),
      });

      await expect(
        abortInterp.interpretQuestion({
          question: 'Will global battery storage exceed 1000 GW by 2030 per IEA?',
          referenceTime: FIXED_NOW,
          signal: callerController.signal,
        }),
      ).rejects.toMatchObject({
        code: 'provider_timeout',
        httpStatus: 504,
        retryable: false,
      });
      expect(callerAttempts).toBe(1);

      // Transient HTTP 502 & 504 never fabricate probabilities or convert errors into abstentions on POST /v1/forecasts
      for (const transientStatus of [502, 504] as const) {
        let modeCalls = 0;
        const transientInterp = new GeminiQuestionInterpreter({
          apiKey: 'AIzaSyFakeTransientStatusKey12345678',
          maxAttempts: 2,
          retryInitialDelayMs: 5,
          retryMaxDelayMs: 10,
          rateLimiter: createPassthroughGeminiRateLimiter(),
          client: createMockGeminiClient(async () => {
            modeCalls += 1;
            throw new ApiError({
              status: transientStatus,
              message: `HTTP ${transientStatus} failure`,
            });
          }),
        });
        const { baseUrl, close } = await startTestHttpServer({
          registry: createStubRegistry(),
          now: () => FIXED_NOW,
          questionInterpreter: transientInterp,
          forecastHarvestDefaults: { skipRemoteHarvest: true },
        });
        const res = await fetch(`${baseUrl}/v1/forecasts`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            question: 'Will global battery storage exceed 1000 GW by 2030 per IEA?',
          }),
        });
        await close();
        expect(modeCalls).toBe(2);
        expect(res.status).toBe(transientStatus);
        const body = (await res.json()) as Record<string, unknown>;
        expect(body.outcomeKind).toBe('provider-failure');
        expect(body.retryable).toBe(true);
        expect(body.pipelineInvoked).toBe(false);
        expect(body.isEmpiricalForecast).toBeUndefined();
        expect(body.forecastKind).toBeUndefined();
        expect(body.probabilityDistribution).toBeUndefined();
        expect(body.pipeline).toBeUndefined();
      }
    });
  });

  describe('7. Stage 2B-2B — Output Token Capacity, Thinking Level, MAX_TOKENS Recovery, 504 Recovery, Client Disconnect & Ledger Immutability', () => {
    it('supports complete valid structured responses exceeding 1,024 combined thinking+output tokens with gemini-3.5-flash-lite & gemini-3.8-flash thinkingLevel=LOW and omits deprecated temperature', async () => {
      const requestedBodies: Array<Record<string, unknown>> = [];
      const originalFetch = globalThis.fetch;

      // Realistic large structured JSON output (~2.6KB) plus 1,250 thought tokens (> 1,024 old cap!)
      const largeStructuredJson = buildValidGeminiJsonPayload({
        isForecastableProposition: true,
        canonicalQuestionDraft:
          'Will an international treaty enforce binding global aviation carbon pricing before the end of 2032 according to the United Nations Framework Convention on Climate Change?',
        category: 'climate',
        categoryRationale:
          'International aviation emissions treaty falls directly under global climate policy.',
        subject: {
          id: 'international-aviation-carbon-pricing-treaty',
          label: 'Binding global aviation carbon pricing treaty',
          namespace: 'subject',
          resolved: true,
          ambiguityNote: null,
        },
        event: {
          id: 'treaty-enforcement',
          label: 'Legally binding enforcement of global aviation carbon pricing',
          namespace: 'event',
          resolved: true,
          ambiguityNote: null,
        },
        condition: {
          id: 'non-categorical-event',
          label: 'Binding treaty enters into legal force',
          operator: 'binary-occurrence',
          thresholdValue: null,
          unit: null,
          resolved: true,
          ambiguityNote: null,
        },
        geographicScope: {
          id: 'global',
          label: 'Global',
          namespace: 'scope',
          resolved: true,
          ambiguityNote: null,
        },
        timeHorizon: {
          label: 'Before end of 2032',
          startsAt: '2026-01-01T00:00:00Z',
          endsAt: '2032-12-31T23:59:59Z',
          year: 2032,
          resolved: true,
          ambiguityNote: null,
        },
        resolutionDate: {
          isoDateTime: '2032-12-31T23:59:59Z',
          resolved: true,
          ambiguityNote: null,
        },
        decidingAuthority: {
          id: 'unfccc',
          label: 'United Nations Framework Convention on Climate Change (UNFCCC)',
          namespace: 'authority',
          resolved: true,
          ambiguityNote: null,
        },
        ambiguousComponents: [
          {
            component: 'condition',
            reason: 'Minimum carbon price floor per tonne is unspecified in question.',
          },
          {
            component: 'event',
            reason: 'Entry into force vs. provisional CORSIA expansion scope.',
          },
        ],
        clarifyingQuestions: [
          'Does enforcement require ratification by a specific share of ICAO traffic?',
          'Is there a minimum carbon price threshold per tonne CO2?',
        ],
        normalizedSearchQuery:
          'UNFCCC ICAO global aviation carbon pricing binding treaty 2032',
        interpretationLimitations: [
          'Linguistic decomposition only; asserts no treaty likelihood.',
          'Carbon price floor requires explicit specification if quantitative.',
        ],
      });

      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async (input, init) => {
          const url =
            typeof input === 'string'
              ? input
              : input instanceof URL
                ? input.href
                : input.url;
          if (!url.startsWith('https://generativelanguage.googleapis.com/')) {
            return originalFetch(input, init);
          }
          const rawBody =
            typeof init?.body === 'string'
              ? init.body
              : input instanceof Request
                ? await input.clone().text()
                : '{}';
          requestedBodies.push(JSON.parse(rawBody) as Record<string, unknown>);
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    role: 'model',
                    parts: [{ text: JSON.stringify(largeStructuredJson) }],
                  },
                  finishReason: 'STOP',
                },
              ],
              usageMetadata: {
                promptTokenCount: 1_850,
                candidatesTokenCount: 1_180,
                thoughtsTokenCount: 1_250,
                totalTokenCount: 4_280,
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        });

      try {
        expect(supportsGeminiThinkingLevel('gemini-3.5-flash-lite')).toBe(true);
        expect(isGemini38FlashModel('gemini-3.5-flash-lite')).toBe(false);
        expect(isGeminiDeprecatedSamplingModel('gemini-3.5-flash-lite')).toBe(true);
        expect(normalizeGeminiThinkingLevel(undefined, 'gemini-3.5-flash-lite')).toBe('low');
        expect(normalizeGeminiThinkingLevel('minimal', 'gemini-3.5-flash-lite')).toBe('minimal');
        expect(supportsGeminiThinkingLevel('gemini-3.8-flash')).toBe(true);
        expect(isGemini38FlashModel('gemini-3.8-flash')).toBe(true);
        expect(isGeminiDeprecatedSamplingModel('gemini-3.8-flash')).toBe(true);
        expect(supportsGeminiThinkingLevel('gemini-2.5-flash')).toBe(false);
        expect(isGeminiDeprecatedSamplingModel('gemini-2.5-flash')).toBe(false);
        expect(normalizeGeminiThinkingLevel(undefined, 'gemini-3.8-flash')).toBe('low');
        expect(normalizeGeminiThinkingLevel(undefined, 'gemini-2.5-flash')).toBe('default');

        const interpreter = createGeminiQuestionInterpreterFromEnv(
          {
            GEMINI_API_KEY: 'AIzaSyFakeLargeOutputTokenTestKey12345',
          },
          { now: () => FIXED_NOW },
        );
        const result = await interpreter.interpretQuestion({
          question:
            'Will an international treaty enforce binding global aviation carbon pricing before the end of 2032 according to the United Nations Framework Convention on Climate Change?',
          referenceTime: FIXED_NOW,
        });

        expect(result.tokenUsage).toEqual({
          promptTokens: 1_850,
          outputTokens: 1_180,
          thoughtsTokens: 1_250,
          totalTokens: 4_280,
        });
        expect(result.interpretation.decidingAuthority.id).toBe('unfccc');
        expect(result.interpretation.condition.operator).toBe('binary-occurrence');

        const genCfg = requestedBodies[0]?.generationConfig as Record<string, unknown>;
        expect(genCfg?.maxOutputTokens).toBe(8_192);
        expect(genCfg?.thinkingConfig).toEqual({ thinkingLevel: 'LOW' });
        expect(genCfg?.temperature).toBeUndefined();

        // Legacy Gemini 2.5 keeps temperature: 0 and omits thinkingConfig by default
        const legacyInterp = createGeminiQuestionInterpreterFromEnv(
          {
            GEMINI_API_KEY: 'AIzaSyFakeLegacy25ModelKeyForUnitTest12',
            GEMINI_MODEL: 'gemini-2.5-flash',
          },
          { now: () => FIXED_NOW },
        );
        await legacyInterp.interpretQuestion({
          question:
            'Will an international treaty enforce binding global aviation carbon pricing before the end of 2032 according to the United Nations Framework Convention on Climate Change?',
          referenceTime: FIXED_NOW,
        });
        const legacyCfg = requestedBodies[1]?.generationConfig as Record<string, unknown>;
        expect(legacyCfg?.temperature).toBe(0);
        expect(legacyCfg?.thinkingConfig).toBeUndefined();
      } finally {
        fetchSpy.mockRestore();
      }
    });

    it('performs at most ONE bounded MAX_TOKENS escalation retry (never accepting truncated JSON) and recovers cleanly when retry returns STOP', async () => {
      const requestedBodies: Array<Record<string, unknown>> = [];
      const originalFetch = globalThis.fetch;
      let calls = 0;

      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async (input, init) => {
          const url =
            typeof input === 'string'
              ? input
              : input instanceof URL
                ? input.href
                : input.url;
          if (!url.startsWith('https://generativelanguage.googleapis.com/')) {
            return originalFetch(input, init);
          }
          calls += 1;
          const rawBody =
            typeof init?.body === 'string'
              ? init.body
              : input instanceof Request
                ? await input.clone().text()
                : '{}';
          requestedBodies.push(JSON.parse(rawBody) as Record<string, unknown>);

          if (calls === 1) {
            return new Response(
              JSON.stringify({
                candidates: [
                  {
                    content: {
                      role: 'model',
                      parts: [{ text: '{"isForecastableProposition":true,"canonical' }],
                    },
                    finishReason: 'MAX_TOKENS',
                  },
                ],
                usageMetadata: {
                  promptTokenCount: 1_500,
                  candidatesTokenCount: 15,
                  thoughtsTokenCount: 1_009,
                  totalTokenCount: 2_524,
                },
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }

          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    role: 'model',
                    parts: [{ text: JSON.stringify(buildValidGeminiJsonPayload()) }],
                  },
                  finishReason: 'STOP',
                },
              ],
              usageMetadata: {
                promptTokenCount: 1_500,
                candidatesTokenCount: 380,
                thoughtsTokenCount: 420,
                totalTokenCount: 2_300,
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        });

      try {
        const interpreter = createGeminiQuestionInterpreterFromEnv(
          {
            GEMINI_API_KEY: 'AIzaSyFakeMaxTokensRecoveryKey1234567',
            GEMINI_MAX_OUTPUT_TOKENS: '1024',
            GEMINI_THINKING_LEVEL: 'medium',
            GEMINI_MAX_ATTEMPTS: '3',
          },
          {
            now: () => FIXED_NOW,
            rateLimiter: createPassthroughGeminiRateLimiter(),
          },
        );

        const res = await interpreter.interpretQuestion({
          question: 'Will global battery storage exceed 1000 GW by 2030 per IEA?',
          referenceTime: FIXED_NOW,
        });

        expect(calls).toBe(2);
        expect(res.model).toBe('gemini-3.5-flash-lite');
        expect(res.interpretation.subject.id).toBe('battery-storage');
        // Attempt 1 used configured 1024 + MEDIUM; Attempt 2 escalated safely to 2048 + LOW
        const cfg1 = requestedBodies[0]?.generationConfig as Record<string, unknown>;
        const cfg2 = requestedBodies[1]?.generationConfig as Record<string, unknown>;
        expect(cfg1?.maxOutputTokens).toBe(1_024);
        expect(cfg1?.thinkingConfig).toEqual({ thinkingLevel: 'MEDIUM' });
        expect(cfg2?.maxOutputTokens).toBe(2_048);
        expect(cfg2?.thinkingConfig).toEqual({ thinkingLevel: 'LOW' });
      } finally {
        fetchSpy.mockRestore();
      }
    });

    it('stops after at most one MAX_TOKENS escalation when truncation persists, rejects truncated JSON even if syntactically parseable, and never mutates official ledger', async () => {
      const originalFetch = globalThis.fetch;
      let calls = 0;

      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async (input, init) => {
          const url =
            typeof input === 'string'
              ? input
              : input instanceof URL
                ? input.href
                : input.url;
          if (!url.startsWith('https://generativelanguage.googleapis.com/')) {
            return originalFetch(input, init);
          }
          calls += 1;
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    role: 'model',
                    // Even if payload text happens to parse, finishReason=MAX_TOKENS MUST NEVER be accepted
                    parts: [{ text: JSON.stringify(buildValidGeminiJsonPayload()) }],
                  },
                  finishReason: 'MAX_TOKENS',
                },
              ],
              usageMetadata: {
                promptTokenCount: 1_500,
                candidatesTokenCount: 600,
                thoughtsTokenCount: 7_592,
                totalTokenCount: 9_692,
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        });

      try {
        const officialRecord: PredictionRecord = {
          ...predictionRecords[0]!,
          id: 'ORC-2026-0999',
          demo: false,
        };
        const registry = createStubRegistry({ officialRecords: [officialRecord] });
        const beforeLedger = await registry.listOfficialPredictions();

        const interpreter = createGeminiQuestionInterpreterFromEnv(
          {
            GEMINI_API_KEY: 'AIzaSyFakePersistentMaxTokensKey12345',
            GEMINI_MAX_OUTPUT_TOKENS: '8192',
            GEMINI_MAX_ATTEMPTS: '3',
          },
          {
            now: () => FIXED_NOW,
            rateLimiter: createPassthroughGeminiRateLimiter(),
          },
        );

        const { baseUrl, close } = await startTestHttpServer({
          registry,
          now: () => FIXED_NOW,
          questionInterpreter: interpreter,
          forecastHarvestDefaults: { skipRemoteHarvest: true },
        });
        cleanups.push(close);

        const res = await originalFetch(`${baseUrl}/v1/forecasts`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            question: 'Will global battery storage exceed 1000 GW by 2030 per IEA?',
          }),
        });

        // Must stop after 1 initial attempt + 1 bounded escalation retry (=2, never 3!)
        expect(calls).toBe(2);
        expect(res.status).toBe(502);
        const body = (await res.json()) as {
          outcomeKind: string;
          error: string;
          retryable: boolean;
          details: string[];
          pipelineInvoked: boolean;
          isEmpiricalForecast?: unknown;
          probabilityDistribution?: unknown;
          pipeline?: unknown;
        };
        expect(body.outcomeKind).toBe('provider-failure');
        expect(body.error).toBe('provider_malformed_json');
        expect(body.retryable).toBe(false);
        expect(body.pipelineInvoked).toBe(false);
        expect(body.isEmpiricalForecast).toBeUndefined();
        expect(body.probabilityDistribution).toBeUndefined();
        expect(body.pipeline).toBeUndefined();
        expect(body.details).toContain('finishReason=MAX_TOKENS');
        expect(body.details).toContain('maxOutputTokens=16384');
        expect(body.details).toContain('thoughtsTokens=7592');
        expect(body.details).toContain('maxTokensRecovery=exhausted');

        // At ceiling 65,536 with low thinking, fails immediately on Attempt 1 (no wasted retry)
        calls = 0;
        const ceilingInterp = createGeminiQuestionInterpreterFromEnv(
          {
            GEMINI_API_KEY: 'AIzaSyFakeCeilingMaxTokensKey1234567',
            GEMINI_MAX_OUTPUT_TOKENS: '65536',
            GEMINI_MAX_ATTEMPTS: '3',
          },
          { now: () => FIXED_NOW },
        );
        await expect(
          ceilingInterp.interpretQuestion({
            question: 'Will global battery storage exceed 1000 GW by 2030 per IEA?',
            referenceTime: FIXED_NOW,
          }),
        ).rejects.toMatchObject({
          code: 'provider_malformed_json',
          httpStatus: 502,
          retryable: false,
        });
        expect(calls).toBe(1);

        const afterLedger = await registry.listOfficialPredictions();
        expect(afterLedger).toEqual(beforeLedger);
      } finally {
        fetchSpy.mockRestore();
      }
    });

    it('recovers from transient HTTP 504 gateway timeout and fails closed with 504 provider_timeout on persistent HTTP 504 without fabricating forecasts or mutating ledger', async () => {
      const originalFetch = globalThis.fetch;
      let calls = 0;

      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async (input, init) => {
          const url =
            typeof input === 'string'
              ? input
              : input instanceof URL
                ? input.href
                : input.url;
          if (!url.startsWith('https://generativelanguage.googleapis.com/')) {
            return originalFetch(input, init);
          }
          calls += 1;
          if (calls === 1) {
            return new Response(
              JSON.stringify({
                error: {
                  code: 504,
                  message: 'Deadline expired before operation could complete.',
                  status: 'DEADLINE_EXCEEDED',
                },
              }),
              { status: 504, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    role: 'model',
                    parts: [{ text: JSON.stringify(buildValidGeminiJsonPayload()) }],
                  },
                  finishReason: 'STOP',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        });

      try {
        const recovering = createGeminiQuestionInterpreterFromEnv(
          {
            GEMINI_API_KEY: 'AIzaSyFake504RecoveryKeyForTests123456',
            GEMINI_MAX_ATTEMPTS: '3',
          },
          {
            now: () => FIXED_NOW,
            sleep: async () => {},
            random: () => 0.5,
            rateLimiter: createPassthroughGeminiRateLimiter(),
          },
        );
        const ok = await recovering.interpretQuestion({
          question: 'Will global battery storage exceed 1000 GW by 2030 per IEA?',
          referenceTime: FIXED_NOW,
        });
        expect(calls).toBe(2);
        expect(ok.interpretation.subject.id).toBe('battery-storage');

        // Persistent HTTP 504 across all 3 attempts -> 504 provider_timeout on POST /v1/forecasts
        calls = 0;
        fetchSpy.mockImplementation(async (input, init) => {
          const url =
            typeof input === 'string'
              ? input
              : input instanceof URL
                ? input.href
                : input.url;
          if (!url.startsWith('https://generativelanguage.googleapis.com/')) {
            return originalFetch(input, init);
          }
          calls += 1;
          return new Response(
            JSON.stringify({
              error: {
                code: 504,
                message: 'Upstream deadline exceeded.',
                status: 'DEADLINE_EXCEEDED',
              },
            }),
            { status: 504, headers: { 'Content-Type': 'application/json' } },
          );
        });

        const officialRecord: PredictionRecord = {
          ...predictionRecords[0]!,
          id: 'ORC-2026-0888',
          demo: false,
        };
        const registry = createStubRegistry({ officialRecords: [officialRecord] });
        const beforeLedger = await registry.listOfficialPredictions();

        const { baseUrl, close } = await startTestHttpServer({
          registry,
          now: () => FIXED_NOW,
          questionInterpreter: recovering,
          forecastHarvestDefaults: { skipRemoteHarvest: true },
        });
        cleanups.push(close);

        const failRes = await originalFetch(`${baseUrl}/v1/forecasts`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            question: 'Will global battery storage exceed 1000 GW by 2030 per IEA?',
          }),
        });
        expect(calls).toBe(3);
        expect(failRes.status).toBe(504);
        const failBody = (await failRes.json()) as Record<string, unknown>;
        expect(failBody.outcomeKind).toBe('provider-failure');
        expect(failBody.error).toBe('provider_timeout');
        expect(failBody.retryable).toBe(true);
        expect(failBody.pipelineInvoked).toBe(false);
        expect(failBody.isEmpiricalForecast).toBeUndefined();
        expect(failBody.probabilityDistribution).toBeUndefined();
        expect(failBody.pipeline).toBeUndefined();

        const afterLedger = await registry.listOfficialPredictions();
        expect(afterLedger).toEqual(beforeLedger);
      } finally {
        fetchSpy.mockRestore();
      }
    });

    it('propagates HTTP client premature disconnect AbortSignal through POST /v1/forecasts to cancel in-flight Gemini retries', async () => {
      const capturedSignals: AbortSignal[] = [];
      let inFlightResolve: (() => void) | null = null;
      const inFlightStarted = new Promise<void>((resolve) => {
        inFlightResolve = resolve;
      });
      let sawAbortEvent = false;
      let calls = 0;

      const hangingInterpreter = new GeminiQuestionInterpreter({
        apiKey: 'AIzaSyFakeDisconnectAbortTestKey12345',
        timeoutMs: 20_000,
        attemptTimeoutMs: 10_000,
        maxAttempts: 3,
        client: createMockGeminiClient(async (params) => {
          calls += 1;
          const sig = params.config?.abortSignal;
          if (sig) {
            capturedSignals.push(sig);
            sig.addEventListener(
              'abort',
              () => {
                sawAbortEvent = true;
              },
              { once: true },
            );
          }
          inFlightResolve?.();
          await new Promise<never>((_resolve, reject) => {
            sig?.addEventListener(
              'abort',
              () => reject(new Error('aborted on disconnect')),
              { once: true },
            );
          });
          throw new Error('unreachable');
        }),
      });

      const { baseUrl, close } = await startTestHttpServer({
        registry: createStubRegistry(),
        now: () => FIXED_NOW,
        questionInterpreter: hangingInterpreter,
        forecastHarvestDefaults: { skipRemoteHarvest: true },
      });
      cleanups.push(close);

      const clientController = new AbortController();
      const pendingFetch = fetch(`${baseUrl}/v1/forecasts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'Will global battery storage exceed 1000 GW by 2030 per IEA?',
        }),
        signal: clientController.signal,
      }).catch((err: unknown) => err);

      await inFlightStarted;
      clientController.abort();
      await pendingFetch;

      // Wait briefly for server socket 'close' propagation
      await new Promise((r) => setTimeout(r, 50));
      expect(calls).toBe(1);
      expect(sawAbortEvent).toBe(true);
      expect(capturedSignals[0]?.aborted).toBe(true);
    });
  });

  describe('8. Stage 2B-2C — Global RPM & Spacing Rate Limiter, Cooldown Fast-Fail, Retry-After Propagation & Diagnostics', () => {
    it('enforces safe default 4 RPM / 5s spacing config and bounded env overrides without required env vars', () => {
      expect(DEFAULT_GEMINI_MAX_RPM).toBe(4);
      expect(DEFAULT_GEMINI_MIN_INTERVAL_MS).toBe(5_000);
      expect(DEFAULT_GEMINI_RATE_LIMIT_WINDOW_MS).toBe(60_000);
      expect(DEFAULT_GEMINI_COOLDOWN_FALLBACK_MS).toBe(15_000);

      const defaults = readGeminiRateLimitConfigFromEnv({});
      expect(defaults).toEqual({
        maxRpm: 4,
        minIntervalMs: 5_000,
        windowMs: 60_000,
        bucketKey: 'gemini:default',
      });

      const custom = readGeminiRateLimitConfigFromEnv({
        GEMINI_MAX_RPM: '12',
        GEMINI_MIN_INTERVAL_MS: '1500',
        GEMINI_RATE_LIMIT_WINDOW_MS: '30000',
        GEMINI_RATE_LIMIT_BUCKET: 'custom-bucket',
      });
      expect(custom).toEqual({
        maxRpm: 12,
        minIntervalMs: 1_500,
        windowMs: 30_000,
        bucketKey: 'custom-bucket',
      });

      const clamped = readGeminiRateLimitConfigFromEnv({
        GEMINI_MAX_RPM: '0',
        GEMINI_MIN_INTERVAL_MS: '999999',
        GEMINI_RATE_LIMIT_WINDOW_MS: '100',
      });
      expect(clamped.maxRpm).toBe(1);
      expect(clamped.minIntervalMs).toBe(60_000);
      expect(clamped.windowMs).toBe(1_000);
    });

    it('paces concurrent bursts under 4 RPM / 5s spacing, fails fast on window exhaustion without wasting quota, and recovers once window expires', async () => {
      let virtualMs = 1_764_244_800_000;
      const baseMs = virtualMs;
      const timers: Array<{ wakeAt: number; resolve: () => void }> = [];
      let pumpScheduled = false;
      const schedulePump = () => {
        if (pumpScheduled) return;
        pumpScheduled = true;
        setTimeout(() => {
          pumpScheduled = false;
          if (timers.length === 0) return;
          timers.sort((a, b) => a.wakeAt - b.wakeAt);
          const nextWake = timers[0]!.wakeAt;
          if (nextWake > virtualMs) {
            virtualMs = nextWake;
          }
          while (timers.length > 0 && timers[0]!.wakeAt <= virtualMs) {
            timers.shift()!.resolve();
          }
          if (timers.length > 0) {
            schedulePump();
          }
        }, 0);
      };
      const callStartOffsets: number[] = [];
      const sleepDurations: number[] = [];
      const virtualSleep = (ms: number) =>
        new Promise<void>((resolve) => {
          if (ms <= 0) {
            resolve();
            return;
          }
          sleepDurations.push(ms);
          timers.push({ wakeAt: virtualMs + ms, resolve });
          schedulePump();
        });

      const limiter = new InMemoryGeminiRateLimiter({
        maxRpm: 4,
        minIntervalMs: 5_000,
        windowMs: 60_000,
        nowMs: () => virtualMs,
        sleep: virtualSleep,
        random: () => 0,
      });

      const interpreter = new GeminiQuestionInterpreter({
        apiKey: 'AIzaSyFakeStage2B2CBurstTestKey123456',
        timeoutMs: 28_000,
        maxAttempts: 1,
        rateLimiter: limiter,
        now: () => FIXED_NOW,
        nowMs: () => virtualMs,
        sleep: virtualSleep,
        client: createMockGeminiClient(async () => {
          callStartOffsets.push(virtualMs - baseMs);
          return {
            text: JSON.stringify(buildValidGeminiJsonPayload()),
          };
        }),
      });

      const burstOutcomes = await Promise.allSettled(
        Array.from({ length: 6 }, (_, i) =>
          interpreter.interpretQuestion({
            question: `Will global battery storage exceed ${1000 + i * 10} GW by 2030 per IEA?`,
            referenceTime: FIXED_NOW,
          }),
        ),
      );

      // Exactly 4 calls admitted within rolling 60s window spaced 5000ms apart!
      const fulfilled = burstOutcomes.filter((o) => o.status === 'fulfilled');
      const rejected = burstOutcomes.filter((o) => o.status === 'rejected');
      expect(fulfilled).toHaveLength(4);
      expect(rejected).toHaveLength(2);
      expect(callStartOffsets).toEqual([0, 5_000, 10_000, 15_000]);

      // Calls 5 and 6 failed fast with 429 provider_rate_limited & valid Retry-After WITHOUT calling Gemini
      for (const r of rejected) {
        const err = (r as PromiseRejectedResult).reason as QuestionInterpretationError;
        expect(err).toBeInstanceOf(QuestionInterpretationError);
        expect(err.code).toBe('provider_rate_limited');
        expect(err.httpStatus).toBe(429);
        expect(err.retryable).toBe(true);
        expect(err.retryAfterMs).toBeGreaterThanOrEqual(44_000);
      }

      // Advance clock past the 60s rolling window -> next request immediately succeeds
      virtualMs += 60_001;
      const postWindow = await interpreter.interpretQuestion({
        question: 'Will global battery storage exceed 2000 GW by 2030 per IEA?',
        referenceTime: FIXED_NOW,
      });
      expect(postWindow.interpretation.subject.id).toBe('battery-storage');
      expect(callStartOffsets).toHaveLength(5);
    });

    it('shares a single rate-limiter across requests in standalone createOracleApiServer when questionInterpreter is omitted', async () => {
      const originalFetch = globalThis.fetch;
      let upstreamGeminiCalls = 0;
      const savedEnv = {
        GEMINI_API_KEY: process.env.GEMINI_API_KEY,
        GEMINI_MAX_RPM: process.env.GEMINI_MAX_RPM,
        GEMINI_MIN_INTERVAL_MS: process.env.GEMINI_MIN_INTERVAL_MS,
        GEMINI_RATE_LIMIT_WINDOW_MS: process.env.GEMINI_RATE_LIMIT_WINDOW_MS,
        GEMINI_MAX_ATTEMPTS: process.env.GEMINI_MAX_ATTEMPTS,
      };

      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async (input, init) => {
          const url =
            typeof input === 'string'
              ? input
              : input instanceof URL
                ? input.href
                : input.url;
          if (!url.startsWith('https://generativelanguage.googleapis.com/')) {
            return originalFetch(input, init);
          }
          upstreamGeminiCalls += 1;
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    role: 'model',
                    parts: [{ text: JSON.stringify(buildValidGeminiJsonPayload()) }],
                  },
                  finishReason: 'STOP',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        });

      try {
        process.env.GEMINI_API_KEY = 'AIzaSyFakeStandaloneApiServerKey12345';
        process.env.GEMINI_MAX_RPM = '2';
        process.env.GEMINI_MIN_INTERVAL_MS = '0';
        process.env.GEMINI_RATE_LIMIT_WINDOW_MS = '60000';
        process.env.GEMINI_MAX_ATTEMPTS = '1';

        const { baseUrl, close } = await startTestHttpServer({
          registry: createStubRegistry(),
          now: () => FIXED_NOW,
          forecastHarvestDefaults: { skipRemoteHarvest: true },
        });
        cleanups.push(close);

        // Request 1 -> 200
        const r1 = await originalFetch(`${baseUrl}/v1/forecasts`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            question: 'Will global battery storage exceed 1000 GW by 2030 per IEA?',
          }),
        });
        expect(r1.status).toBe(200);

        // Request 2 -> 200
        const r2 = await originalFetch(`${baseUrl}/v1/forecasts`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            question: 'Will global battery storage exceed 1200 GW by 2030 per IEA?',
          }),
        });
        expect(r2.status).toBe(200);

        // Request 3 on same standalone server MUST share the 2 RPM limiter -> fast 429 with Retry-After header & 0 extra Gemini calls!
        const r3 = await originalFetch(`${baseUrl}/v1/forecasts`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            question: 'Will global battery storage exceed 1500 GW by 2030 per IEA?',
          }),
        });
        expect(r3.status).toBe(429);
        const retryAfterHeader = Number(r3.headers.get('retry-after'));
        expect(Number.isFinite(retryAfterHeader)).toBe(true);
        expect(retryAfterHeader).toBeGreaterThanOrEqual(1);
        const r3Body = (await r3.json()) as Record<string, unknown>;
        expect(r3Body.error).toBe('provider_rate_limited');
        expect(typeof r3Body.retryAfterMs).toBe('number');
        expect(upstreamGeminiCalls).toBe(2);
      } finally {
        fetchSpy.mockRestore();
        for (const [k, v] of Object.entries(savedEnv)) {
          if (v === undefined) {
            delete process.env[k];
          } else {
            process.env[k] = v;
          }
        }
      }
    });

    it('halts aggressively on 429 without Retry-After, preserves upstream 400/503/504 diagnostics distinct from RPM limits, and never masks 503 behind 429', async () => {
      let virtualMs = 1_764_244_800_000;
      let calls = 0;

      // 1. Bare 429 (no Retry-After / retryDelay) -> stops after 1 attempt, records 15s default cooldown, emits Retry-After: 15
      const bare429Limiter = new InMemoryGeminiRateLimiter({
        maxRpm: 100,
        minIntervalMs: 0,
        nowMs: () => virtualMs,
      });
      const bare429Interp = new GeminiQuestionInterpreter({
        apiKey: 'AIzaSyFakeBare429NoRetryAfterKey1234',
        maxAttempts: 3,
        rateLimiter: bare429Limiter,
        now: () => FIXED_NOW,
        nowMs: () => virtualMs,
        sleep: async (ms) => {
          virtualMs += ms;
        },
        client: createMockGeminiClient(async () => {
          calls += 1;
          throw new ApiError({
            status: 429,
            message: 'RESOURCE_EXHAUSTED (no retryDelay provided)',
          });
        }),
      });

      await expect(
        bare429Interp.interpretQuestion({
          question: 'Will global battery storage exceed 1000 GW by 2030 per IEA?',
          referenceTime: FIXED_NOW,
        }),
      ).rejects.toMatchObject({
        code: 'provider_rate_limited',
        httpStatus: 429,
        retryable: true,
        retryAfterMs: 15_000,
      });
      expect(calls).toBe(1);

      // Immediate second call hits cooldown -> 0 upstream calls
      const { baseUrl, close } = await startTestHttpServer({
        registry: createStubRegistry(),
        now: () => FIXED_NOW,
        questionInterpreter: bare429Interp,
        forecastHarvestDefaults: { skipRemoteHarvest: true },
      });
      cleanups.push(close);

      const cooledRes = await fetch(`${baseUrl}/v1/forecasts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'Will global battery storage exceed 1000 GW by 2030 per IEA?',
        }),
      });
      expect(cooledRes.status).toBe(429);
      expect(cooledRes.headers.get('retry-after')).toBe('15');
      await cooledRes.text();
      expect(calls).toBe(1);

      // 2. HTTP 400 invalid parameter rejection -> distinct non-retryable 502 diagnostic, NEVER misclassified as 429!
      const bad400Interp = new GeminiQuestionInterpreter({
        apiKey: 'AIzaSyFakeBad400ParamRejectKey123456',
        maxAttempts: 3,
        rateLimiter: createPassthroughGeminiRateLimiter(),
        client: createMockGeminiClient(async () => {
          throw new ApiError({
            status: 400,
            message: "Invalid value at 'generation_config.thinking_config'",
          });
        }),
      });
      await expect(
        bad400Interp.interpretQuestion({
          question: 'Will global battery storage exceed 1000 GW by 2030 per IEA?',
          referenceTime: FIXED_NOW,
        }),
      ).rejects.toMatchObject({
        code: 'provider_upstream_error',
        httpStatus: 502,
        retryable: false,
      });
      try {
        await bad400Interp.interpretQuestion({
          question: 'Will global battery storage exceed 1000 GW by 2030 per IEA?',
          referenceTime: FIXED_NOW,
        });
        expect.unreachable('expected 400-origin error');
      } catch (err) {
        expect((err as Error).message).toContain('HTTP 400');
        expect((err as QuestionInterpretationError).httpStatus).not.toBe(429);
      }

      // 3. Attempt 1 returns upstream 503; Attempt 2 blocked by RPM window -> preserves earlier 503 diagnostic instead of masking as 429!
      let strictNowMs = 1_764_244_800_000;
      const tight1RpmLimiter = new InMemoryGeminiRateLimiter({
        maxRpm: 1,
        minIntervalMs: 5_000,
        windowMs: 60_000,
        nowMs: () => strictNowMs,
        sleep: async (ms) => {
          strictNowMs += ms;
        },
      });
      const interp503ThenBlocked = new GeminiQuestionInterpreter({
        apiKey: 'AIzaSyFake503PreservedDiagKey123456',
        timeoutMs: 28_000,
        maxAttempts: 2,
        retryInitialDelayMs: 50,
        retryMaxDelayMs: 50,
        rateLimiter: tight1RpmLimiter,
        now: () => FIXED_NOW,
        nowMs: () => strictNowMs,
        sleep: async (ms) => {
          strictNowMs += ms;
        },
        client: createMockGeminiClient(async () => {
          throw new ApiError({
            status: 503,
            message: 'Upstream 503 Service Overloaded',
          });
        }),
      });
      await expect(
        interp503ThenBlocked.interpretQuestion({
          question: 'Will global battery storage exceed 1000 GW by 2030 per IEA?',
          referenceTime: FIXED_NOW,
        }),
      ).rejects.toMatchObject({
        code: 'provider_upstream_error',
        httpStatus: 503,
        retryable: true,
      });
    });

    it('bounds default 503 retries to maxAttempts=2 (leaving RPM capacity for subsequent 16s-spaced probes) and supports minimal thinkingLevel on gemini-3.5-flash-lite', async () => {
      let virtualMs = 1_700_000_000_000;
      const sharedLimiter = new InMemoryGeminiRateLimiter({
        maxRpm: 4,
        minIntervalMs: 5_000,
        windowMs: 60_000,
        nowMs: () => virtualMs,
        sleep: async (ms) => {
          virtualMs += ms;
        },
      });

      const recordedConfigs: Array<Record<string, unknown>> = [];
      let probeNum = 1;
      let attemptInProbe = 0;

      const interp = createGeminiQuestionInterpreterFromEnv(
        {
          GEMINI_API_KEY: 'AIzaSyFakeStage2DDefault2AttemptKey123',
          GEMINI_THINKING_LEVEL: 'minimal',
        },
        {
          rateLimiter: sharedLimiter,
          now: () => FIXED_NOW,
          nowMs: () => virtualMs,
          sleep: async (ms) => {
            virtualMs += ms;
          },
          random: () => 0,
          client: createMockGeminiClient(async (params) => {
            attemptInProbe += 1;
            recordedConfigs.push({
              model: params.model,
              thinkingConfig: params.config?.thinkingConfig,
              temperature: params.config?.temperature,
              httpTimeout: params.config?.httpOptions?.timeout,
            });
            if (probeNum === 1) {
              // Probe 1 hits persistent 503 on both default attempts (max 2 slots consumed out of 4 RPM)
              throw new ApiError({ status: 503, message: 'Overloaded 503' });
            }
            if (attemptInProbe === 1) {
              // Probe 2 hits transient 503 on Attempt 1, then recovers on Attempt 2 using remaining 4th RPM slot!
              throw new ApiError({ status: 503, message: 'Transient 503' });
            }
            return {
              text: JSON.stringify(buildValidGeminiJsonPayload()),
              candidates: [{ finishReason: 'STOP' }],
            };
          }),
        },
      );

      expect(interp.getStatus().model).toBe('gemini-3.5-flash-lite');

      // Probe 1 consumes at most 2 RPM slots (never 3/4) before failing with 503
      await expect(
        interp.interpretQuestion({
          question: 'Will global battery storage exceed 5000 GW by 2030?',
          referenceTime: FIXED_NOW,
        }),
      ).rejects.toMatchObject({
        code: 'provider_upstream_error',
        httpStatus: 503,
      });
      expect(recordedConfigs).toHaveLength(2);
      expect(recordedConfigs[0]).toEqual({
        model: 'gemini-3.5-flash-lite',
        thinkingConfig: { thinkingLevel: 'MINIMAL' },
        temperature: undefined,
        httpTimeout: 18_200,
      });

      // Simulate verifier 16s inter-probe spacing; Probe 2 STILL has 2/4 slots left for Attempt 1 + retry!
      virtualMs += 16_000;
      probeNum = 2;
      attemptInProbe = 0;

      const recovered = await interp.interpretQuestion({
        question: 'Will artificial intelligence transform productivity?',
        referenceTime: FIXED_NOW,
      });
      expect(recovered.model).toBe('gemini-3.5-flash-lite');
      expect(recordedConfigs).toHaveLength(4);
    });
  });
});
