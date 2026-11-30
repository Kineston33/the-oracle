/**
 * Automated Real PostgreSQL 16 + HTTP Server + Production-Verifier Integration Tests
 *
 * Scope & Transparency Note:
 *   - Uses a REAL PostgreSQL 16.16 server (`oracle_app` runtime role, v1.10
 *     ledger schema), REAL `startOracleServer()` HTTP server, REAL
 *     `validateAndCanonicalizeCondition` + `resolveCanonicalWithInterpretation`,
 *     REAL `runScientificForecastPipeline`, and the REAL
 *     `verifyForecastProductionIntegration` verifier.
 *   - Uses deterministically mocked Gemini responses (and local stub
 *     `EvidenceProviderAdapter` / mocked fetch where remote network is disabled
 *     in CI/sandbox). Therefore this suite proves server wiring, PostgreSQL
 *     read/deduplication/immutability, pipeline classification, error handling,
 *     and verifier fail-closed behavior — NOT live Render/Gemini reachability.
 *   - Live Render + live Gemini execution uses `npm run verify:forecast:prod`.
 */

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { canonicalIdentity, identityDigest } from '../data/canonical-identity.ts';
import {
  candidateContentDigest,
  publishCandidate,
  qualifyCandidate,
} from '../data/publication.ts';
import type {
  CandidateProposition,
  PropositionIdentity,
  PublicationRequest,
} from '../data/publication-types.ts';
import { DEFAULT_ALIAS_TABLE } from '../data/question-resolver.ts';
import type { EvidenceProviderAdapter } from './evidence-harvester.ts';
import { startEmbeddedPostgres16, type EmbeddedPostgresCluster } from './embedded-pg.ts';
import type { OutcomeSpaceDescriptor } from './forecast-types.ts';
import {
  DEFAULT_FORECAST_TIMEOUT_MS,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_REMOTE_PROBE_SPACING_MS,
  FORECAST_PIPELINE_VERSION,
  GeminiQuestionInterpreter,
  MAX_GEMINI_TIMEOUT_MS,
  PostgresPublicationRegistry,
  createPassthroughGeminiRateLimiter,
  createTrustedEvidenceVerifier,
  createTrustedStructuralSymmetryVerifier,
  detectSecretLeaks,
  executeScientificMethod,
  formatProductionVerificationReport,
  parseProductionVerificationCliArgs,
  runForecastProductionVerificationCli,
  runLedgerMigrations,
  startOracleServer,
  validateVerificationTargetUrl,
  verifyForecastProductionIntegration,
  type ForecastPipelineRequest,
  type GeminiClientLike,
  type RunningOracleServer,
  type StructuralSymmetryContract,
} from './index.ts';
import { ApiError } from '@google/genai';

const FIXED_NOW = '2026-11-28T12:00:00Z';

function buildGeminiInterpretationPayload(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    isForecastableProposition: true,
    canonicalQuestionDraft:
      'Will global installed grid-scale battery storage capacity exceed 5,000 GW by the end of 2030 according to the International Energy Agency?',
    category: 'technology',
    categoryRationale: 'Grid-scale battery deployment falls under technology.',
    subject: {
      id: 'battery-storage-capacity',
      label: 'Global installed grid-scale battery storage capacity',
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
      id: 'gt-5000-gw',
      label: 'Exceeds 5,000 GW',
      operator: 'gt',
      thresholdValue: '5000',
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
      label: 'By the end of 2030',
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
    normalizedSearchQuery: 'global grid battery storage 5000 GW IEA 2030',
    interpretationLimitations: [
      'Linguistic interpretation parses user intent only and supplies zero empirical probabilities.',
    ],
    ...overrides,
  };
}

function buildQuestionAwareMockGeminiClient(): GeminiClientLike {
  return {
    models: {
      generateContent: async (params) => {
        const contentsText = String(params.contents ?? '');
        if (contentsText.includes('purple elephant bicycle')) {
          return {
            text: JSON.stringify(
              buildGeminiInterpretationPayload({
                isForecastableProposition: false,
                canonicalQuestionDraft: null,
                category: null,
                categoryRationale: null,
                subject: {
                  id: null,
                  label: null,
                  namespace: 'subject',
                  resolved: false,
                  ambiguityNote: 'Not a forecastable proposition.',
                },
                event: {
                  id: null,
                  label: null,
                  namespace: 'event',
                  resolved: false,
                  ambiguityNote: 'Not a forecastable proposition.',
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
                clarifyingQuestions: ['Please ask a concrete future proposition.'],
                normalizedSearchQuery: 'unknown',
              }),
            ),
            candidates: [{ finishReason: 'STOP' }],
          };
        }

        if (contentsText.includes('transform productivity')) {
          return {
            text: JSON.stringify(
              buildGeminiInterpretationPayload({
                isForecastableProposition: true,
                canonicalQuestionDraft:
                  'Will artificial intelligence transform productivity?',
                category: 'technology',
                condition: {
                  id: null,
                  label: null,
                  operator: 'unresolved',
                  thresholdValue: null,
                  unit: null,
                  resolved: false,
                  ambiguityNote: 'No measurable threshold specified.',
                },
                timeHorizon: {
                  label: null,
                  startsAt: null,
                  endsAt: null,
                  year: null,
                  resolved: false,
                  ambiguityNote: 'No explicit forecast horizon specified.',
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
                  'condition',
                  'horizon',
                  'resolutionDate',
                  'decidingAuthority',
                ],
                clarifyingQuestions: [
                  'Which measurable productivity metric and threshold define success?',
                  'By what UTC date should the proposition resolve?',
                ],
                normalizedSearchQuery: 'artificial intelligence productivity',
              }),
            ),
            candidates: [{ finishReason: 'STOP' }],
          };
        }

        if (contentsText.includes('aviation carbon pricing')) {
          return {
            text: JSON.stringify(
              buildGeminiInterpretationPayload({
                canonicalQuestionDraft:
                  'Will an international treaty enforce binding global aviation carbon pricing before the end of 2032 according to the UNFCCC?',
                category: 'climate',
                subject: {
                  id: 'global-aviation-carbon-pricing',
                  label: 'Binding global aviation carbon pricing treaty',
                  namespace: 'subject',
                  resolved: true,
                  ambiguityNote: null,
                },
                event: {
                  id: 'treaty-entry-into-force',
                  label: 'Binding treaty enforcement',
                  namespace: 'event',
                  resolved: true,
                  ambiguityNote: null,
                },
                condition: {
                  id: 'binary-occurrence',
                  label: 'Binding global treaty enforced before 2033',
                  operator: 'binary-occurrence',
                  thresholdValue: null,
                  unit: null,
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
                  label: 'UNFCCC',
                  namespace: 'authority',
                  resolved: true,
                  ambiguityNote: null,
                },
                normalizedSearchQuery: 'global aviation carbon pricing UNFCCC treaty 2032',
              }),
            ),
            candidates: [{ finishReason: 'STOP' }],
          };
        }

        return {
          text: JSON.stringify(buildGeminiInterpretationPayload()),
          candidates: [{ finishReason: 'STOP' }],
        };
      },
    },
  };
}

function createDocumentaryAdapter(nowIso: string): EvidenceProviderAdapter {
  return {
    id: 'openalex',
    harvest: async (ctx) => ({
      provider: 'openalex',
      status: 'ok',
      endpointUrl: 'https://api.openalex.org/works?search=battery',
      httpStatus: 200,
      durationMs: 12,
      rawCandidateCount: 1,
      accepted: [
        {
          id: 'ev-openalex-0000111122223333',
          title: 'Grid-Scale Battery Storage Outlook',
          publisher: 'Energy Policy Journal',
          url: 'https://example.org/energy-policy/grid-battery-outlook',
          publishedAt: '2026-06-01T00:00:00Z',
          publishedDate: '2026-06-01T00:00:00Z',
          updatedDate: null,
          indexedDate: '2026-06-02T00:00:00Z',
          temporalBasis: 'published',
          snippet: 'Documentary projection of utility-scale battery capacity.',
          sourceProvider: 'openalex',
          sourceId: 'W123456',
          kind: 'paper',
          sourceType: 'scholarly-work',
          isPrimarySourceVerified: false,
          primarySourceVerificationNote: 'Bibliographic index only.',
          relevanceScore: 0.9,
          matchedTerms: ['battery', 'storage'],
          provenance: {
            provider: 'openalex',
            adapterVersion: '1.0.0',
            endpointUrl: 'https://api.openalex.org/works?search=battery',
            httpStatus: 200,
            retrievedAt: nowIso,
            referenceTime: ctx.referenceTime,
            rawSourceId: 'W123456',
            rawDateFields: {
              published: '2026-06-01',
              updated: null,
              indexed: '2026-06-02',
            },
            temporalBasis: 'published',
            primarySourceVerified: false,
            primarySourceVerificationNote: 'Bibliographic index only.',
            metadataOrigin: 'http-response-verbatim',
            recordDigest: 'a'.repeat(64),
          },
        },
      ],
      discarded: [],
      error: null,
    }),
  };
}

describe('Real PostgreSQL 16 + HTTP + Production-Verifier Integration Suite (Mocked Gemini Provider)', () => {
  let cluster: EmbeddedPostgresCluster;
  let adminPool: pg.Pool;
  let appPool: pg.Pool;
  let registry: PostgresPublicationRegistry;
  const activeServers: RunningOracleServer[] = [];

  let clockCounter = 0;
  const nextTimestamp = (): string => {
    clockCounter += 1;
    const baseMs = Date.UTC(2026, 10, 28, 12, 0, 0, 0) + clockCounter * 1000;
    return new Date(baseMs).toISOString();
  };

  beforeAll(async () => {
    cluster = await startEmbeddedPostgres16();
    adminPool = new pg.Pool({
      connectionString: cluster.adminConnectionString,
      max: 10,
    });
    await runLedgerMigrations(adminPool);
    appPool = new pg.Pool({
      connectionString: cluster.appConnectionString,
      max: 10,
    });
    registry = new PostgresPublicationRegistry({
      pool: appPool,
      now: nextTimestamp,
    });
  }, 60_000);

  afterEach(async () => {
    while (activeServers.length > 0) {
      const srv = activeServers.pop()!;
      await srv.close();
    }
  });

  afterAll(async () => {
    if (appPool) await appPool.end();
    if (adminPool) await adminPool.end();
    if (cluster) await cluster.stop();
  }, 30_000);

  async function readLedgerRowCounts(): Promise<{
    officialPredictions: number;
    predictionEvents: number;
    idempotencyKeys: number;
  }> {
    const res = await adminPool.query<{
      op_count: string;
      pe_count: string;
      ik_count: string;
    }>(`
      SELECT
        (SELECT COUNT(*)::text FROM oracle_ledger.official_predictions) AS op_count,
        (SELECT COUNT(*)::text FROM oracle_ledger.prediction_events) AS pe_count,
        (SELECT COUNT(*)::text FROM oracle_ledger.publication_idempotency_keys) AS ik_count
    `);
    const row = res.rows[0]!;
    return {
      officialPredictions: Number(row.op_count),
      predictionEvents: Number(row.pe_count),
      idempotencyKeys: Number(row.ik_count),
    };
  }

  it('1. validates target URLs, secret leak patterns, timeout headroom, and production CLI arguments strictly', async () => {
    expect(DEFAULT_FORECAST_TIMEOUT_MS).toBe(45_000);
    expect(DEFAULT_FORECAST_TIMEOUT_MS).toBeGreaterThan(MAX_GEMINI_TIMEOUT_MS);

    expect(validateVerificationTargetUrl('https://the-oracle.onrender.com/')).toBe(
      'https://the-oracle.onrender.com',
    );
    expect(validateVerificationTargetUrl('http://127.0.0.1:3001')).toBe(
      'http://127.0.0.1:3001',
    );
    expect(() => validateVerificationTargetUrl('')).toThrow(/Target base URL is required/);
    expect(() =>
      validateVerificationTargetUrl('https://user:pass@the-oracle.onrender.com'),
    ).toThrow(/embedded username or password/);
    expect(() =>
      validateVerificationTargetUrl('http://the-oracle.onrender.com'),
    ).toThrow(/Refusing unencrypted http/);
    expect(
      validateVerificationTargetUrl('http://the-oracle.onrender.com', true),
    ).toBe('http://the-oracle.onrender.com');
    expect(() =>
      validateVerificationTargetUrl('https://the-oracle.onrender.com?token=123'),
    ).toThrow(/query parameters/);

    expect(
      detectSecretLeaks('error with AIzaSyRealLookingFakeSecret1234567890 inside'),
    ).toContain('google_api_key_pattern');
    expect(
      detectSecretLeaks('postgresql://oracle_app:SuperSecretPass@db.host/neondb'),
    ).toContain('postgres_connection_credentials_pattern');
    expect(detectSecretLeaks('normal JSON payload without credentials')).toEqual([]);

    const parsed = parseProductionVerificationCliArgs(
      ['--url', 'https://oracle.example.com', '--expect-model', 'gemini-3.8-flash', '--json'],
      {},
    );
    expect(parsed.baseUrl).toBe('https://oracle.example.com');
    expect(parsed.expectedModel).toBe('gemini-3.8-flash');
    expect(parsed.json).toBe(true);

    const outLines: string[] = [];
    const errLines: string[] = [];
    const missingCode = await runForecastProductionVerificationCli([], {}, {
      stdout: (m) => outLines.push(m),
      stderr: (m) => errLines.push(m),
    });
    expect(missingCode).toBe(2);
    expect(errLines.join('\n')).toContain('Target URL missing');

    const helpCode = await runForecastProductionVerificationCli(['--help'], {}, {
      stdout: (m) => outLines.push(m),
      stderr: (m) => errLines.push(m),
    });
    expect(helpCode).toBe(0);
    expect(outLines.join('\n')).toContain('verify:forecast:prod');
  });

  it('2. passes verifyForecastProductionIntegration against startOracleServer + real PostgreSQL 16 + real EvidenceHarvester adapter (non-skipped mode) without mutating the official ledger', async () => {
    const countsBefore = await readLedgerRowCounts();

    const interpreter = new GeminiQuestionInterpreter({
      apiKey: 'AIzaSyFakeTestKeyForProdVerifierLocal01',
      model: DEFAULT_GEMINI_MODEL,
      now: () => FIXED_NOW,
      rateLimiter: createPassthroughGeminiRateLimiter(),
      client: buildQuestionAwareMockGeminiClient(),
    });

    const srv = await startOracleServer({
      databaseUrl: cluster.appConnectionString,
      host: '127.0.0.1',
      port: 0,
      staticDir: null,
      now: () => FIXED_NOW,
      questionInterpreter: interpreter,
      forecastHarvestDefaults: {
        providers: ['openalex'],
        adapters: [createDocumentaryAdapter(FIXED_NOW)],
      },
    });
    activeServers.push(srv);

    // Run default production mode (allowSkippedRemoteHarvest: false!) against real startOracleServer + real PostgreSQL 16
    const report = await verifyForecastProductionIntegration({
      baseUrl: `http://127.0.0.1:${srv.port}`,
      expectedModel: DEFAULT_GEMINI_MODEL,
      now: () => FIXED_NOW,
    });

    expect(report.mocksUsed).toBe(false);
    expect(report.abortedAtPreflight).toBe(false);
    expect(report.abortedBeforeForecastPosts).toBe(false);
    expect(report.ledgerVerified).toBe(true);
    expect(report.checks.filter((c) => c.status === 'failed')).toEqual([]);
    expect(report.passed).toBe(true);
    expect(report.secretLeaksDetected).toBe(0);
    expect(report.observedService.protocolVersion).toBe('1.10');
    expect(report.observedService.runtimeRole).toBe('oracle_app');
    expect(report.observedService.geminiConfigured).toBe(true);
    expect(report.observedService.geminiStatus).toBe('ready');
    expect(report.observedService.geminiModel).toBe('gemini-3.5-flash-lite');
    expect(report.observedService.scientificPipelineAvailable).toBe(true);
    expect(report.ledgerBaseline.mutated).toBe(false);
    expect(report.ledgerBaseline.officialCountBefore).toBe(
      countsBefore.officialPredictions,
    );
    expect(report.ledgerBaseline.officialCountAfter).toBe(
      countsBefore.officialPredictions,
    );

    const quantCheck = report.checks.find(
      (c) => c.id === 'real-gemini-to-pipeline-quantitative',
    );
    expect(quantCheck?.status).toBe('passed');
    expect(quantCheck?.outcomeKind).toBe('honest-abstention');
    expect(quantCheck?.details.pipelineInvoked).toBe(true);
    expect(quantCheck?.details.validatedQuantitativeEvidenceCount).toBe(0);
    expect(quantCheck?.details.providerReportsCount).toBe(1);

    const nonQuantCheck = report.checks.find(
      (c) => c.id === 'real-gemini-to-pipeline-non-quantitative',
    );
    expect(nonQuantCheck?.status).toBe('passed');
    expect(nonQuantCheck?.details.pipelineInvoked).toBe(true);

    const faultBoundary = report.checks.find(
      (c) => c.id === 'provider-and-pipeline-fault-injection-boundary',
    );
    expect(faultBoundary?.status).toBe('not-executed-read-only-prod');

    const formatted = formatProductionVerificationReport(report);
    expect(formatted).toContain('Preflight gate:   PASSED');
    expect(formatted).toContain('POST/DELETE gate: PASSED');
    expect(formatted).toContain('Ledger verified:  true');
    expect(formatted).toContain('Result:           PASSED');

    const countsAfter = await readLedgerRowCounts();
    expect(countsAfter).toEqual(countsBefore);
  });

  it('3. halts before any POST/DELETE/Gemini calls on preflight OR initial ledger failure/inconsistency, and fails closed on skipped-offline, provider/pipeline faults, or secret leaks', async () => {
    // 3a. Default production mode MUST fail when EvidenceHarvester is skipped-offline
    const interpreter = new GeminiQuestionInterpreter({
      apiKey: 'AIzaSyFakeTestKeyForStrictProdCheck002',
      model: DEFAULT_GEMINI_MODEL,
      now: () => FIXED_NOW,
      rateLimiter: createPassthroughGeminiRateLimiter(),
      client: buildQuestionAwareMockGeminiClient(),
    });
    const skippedHarvestSrv = await startOracleServer({
      databaseUrl: cluster.appConnectionString,
      host: '127.0.0.1',
      port: 0,
      staticDir: null,
      now: () => FIXED_NOW,
      questionInterpreter: interpreter,
      forecastHarvestDefaults: { skipRemoteHarvest: true },
    });
    activeServers.push(skippedHarvestSrv);

    const strictFailReport = await verifyForecastProductionIntegration({
      baseUrl: `http://127.0.0.1:${skippedHarvestSrv.port}`,
      expectedModel: DEFAULT_GEMINI_MODEL,
      includeSecondaryProbe: false,
    });
    expect(strictFailReport.abortedAtPreflight).toBe(false);
    expect(strictFailReport.abortedBeforeForecastPosts).toBe(false);
    expect(strictFailReport.ledgerVerified).toBe(true);
    expect(strictFailReport.passed).toBe(false);
    expect(
      strictFailReport.checks.find(
        (c) => c.id === 'real-gemini-to-pipeline-quantitative',
      )?.summary,
    ).toContain('skipped-offline');

    // Explicit offline opt-in passes on the same server
    const offlineOptInReport = await verifyForecastProductionIntegration({
      baseUrl: `http://127.0.0.1:${skippedHarvestSrv.port}`,
      expectedModel: DEFAULT_GEMINI_MODEL,
      allowSkippedRemoteHarvest: true,
      includeSecondaryProbe: false,
    });
    expect(offlineOptInReport.abortedAtPreflight).toBe(false);
    expect(offlineOptInReport.abortedBeforeForecastPosts).toBe(false);
    expect(offlineOptInReport.ledgerVerified).toBe(true);
    expect(
      offlineOptInReport.checks.filter((c) => c.status === 'failed'),
    ).toEqual([]);
    expect(offlineOptInReport.passed).toBe(true);

    // 3b. Preflight /v1/health failure halts BEFORE any POST or DELETE requests
    const healthFailMethods: string[] = [];
    const healthFailFetch: typeof globalThis.fetch = async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      healthFailMethods.push(`${method} ${new URL(url).pathname}`);
      if (url.endsWith('/v1/health')) {
        return new Response(JSON.stringify({ status: 'degraded' }), {
          status: 503,
        });
      }
      if (url.endsWith('/v1/forecasts/status')) {
        return new Response(
          JSON.stringify({
            endpoint: 'POST /v1/forecasts',
            aiInterpretation: {
              providerId: 'gemini',
              configured: true,
              status: 'ready',
              model: DEFAULT_GEMINI_MODEL,
            },
            scientificPipeline: { version: FORECAST_PIPELINE_VERSION, available: true },
          }),
          { status: 200 },
        );
      }
      throw new Error(`Unexpected call after failed health preflight: ${method} ${url}`);
    };

    const healthAbortReport = await verifyForecastProductionIntegration({
      baseUrl: 'https://oracle.example.com',
      expectedModel: DEFAULT_GEMINI_MODEL,
      fetchImpl: healthFailFetch,
    });
    expect(healthAbortReport.passed).toBe(false);
    expect(healthAbortReport.abortedAtPreflight).toBe(true);
    expect(healthAbortReport.abortedBeforeForecastPosts).toBe(true);
    expect(healthAbortReport.ledgerVerified).toBe(false);
    expect(healthAbortReport.ledgerBaseline.mutated).toBeNull();
    expect(healthFailMethods).toEqual([
      'GET /v1/health',
      'GET /v1/forecasts/status',
    ]);
    expect(
      healthAbortReport.checks.find((c) => c.id === 'preflight-health')?.status,
    ).toBe('failed');
    expect(
      healthAbortReport.checks.find(
        (c) => c.id === 'real-gemini-to-pipeline-quantitative',
      )?.status,
    ).toBe('skipped');
    const healthAbortText = formatProductionVerificationReport(healthAbortReport);
    expect(healthAbortText).toContain('Preflight gate:   ABORTED before POST calls');
    expect(healthAbortText).toContain('Ledger verified:  false');
    expect(healthAbortText).toContain('NOT VERIFIED');
    expect(healthAbortText).toContain('Result:           FAILED');

    // 3c. Preflight /v1/forecasts/status failure (unconfigured Gemini on real startOracleServer) halts BEFORE any POST/DELETE calls
    const statusFailMethods: string[] = [];
    const unconfiguredSrv = await startOracleServer({
      databaseUrl: cluster.appConnectionString,
      host: '127.0.0.1',
      port: 0,
      staticDir: null,
      now: () => FIXED_NOW,
    });
    activeServers.push(unconfiguredSrv);

    const statusAbortReport = await verifyForecastProductionIntegration({
      baseUrl: `http://127.0.0.1:${unconfiguredSrv.port}`,
      expectedModel: DEFAULT_GEMINI_MODEL,
      fetchImpl: async (input, init) => {
        const method = (init?.method ?? 'GET').toUpperCase();
        statusFailMethods.push(`${method} ${new URL(String(input)).pathname}`);
        return globalThis.fetch(input, init);
      },
    });
    expect(statusAbortReport.passed).toBe(false);
    expect(statusAbortReport.abortedAtPreflight).toBe(true);
    expect(statusAbortReport.abortedBeforeForecastPosts).toBe(true);
    expect(statusAbortReport.ledgerVerified).toBe(false);
    expect(statusFailMethods).toEqual([
      'GET /v1/health',
      'GET /v1/forecasts/status',
    ]);
    expect(
      statusAbortReport.checks.find((c) => c.id === 'preflight-health')?.status,
    ).toBe('passed');
    expect(
      statusAbortReport.checks.find((c) => c.id === 'preflight-forecasts-status')
        ?.status,
    ).toBe('failed');
    expect(
      statusAbortReport.checks.find(
        (c) => c.id === 'http-input-validation-contract',
      )?.status,
    ).toBe('skipped');

    // 3d. Passing preflight + initial ledger snapshot HTTP/JSON failure halts BEFORE any POST or DELETE
    const ledgerFailCases: Array<{
      label: string;
      makeResponse: () => Response;
    }> = [
      {
        label: 'http-500-ledger-read',
        makeResponse: () =>
          new Response(JSON.stringify({ error: 'db_unavailable' }), {
            status: 500,
          }),
      },
      {
        label: 'malformed-json-ledger-read',
        makeResponse: () => new Response('{not valid json', { status: 200 }),
      },
    ];

    for (const tc of ledgerFailCases) {
      const seenCalls: string[] = [];
      const ledgerFailFetch: typeof globalThis.fetch = async (input, init) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        seenCalls.push(`${method} ${new URL(url).pathname}`);
        if (method === 'POST' || method === 'DELETE') {
          throw new Error(
            `${tc.label}: unexpected ${method} after initial ledger failure`,
          );
        }
        if (url.endsWith('/v1/health')) {
          return new Response(
            JSON.stringify({
              status: 'ok',
              service: 'the-oracle',
              protocolVersion: '1.10',
              runtimeRole: 'oracle_app',
              scientificPipeline: { available: true },
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/v1/forecasts/status')) {
          return new Response(
            JSON.stringify({
              endpoint: 'POST /v1/forecasts',
              aiInterpretation: {
                providerId: 'gemini',
                configured: true,
                status: 'ready',
                model: DEFAULT_GEMINI_MODEL,
              },
              scientificPipeline: {
                version: FORECAST_PIPELINE_VERSION,
                available: true,
              },
            }),
            { status: 200 },
          );
        }
        if (url.includes('/v1/predictions')) {
          return tc.makeResponse();
        }
        return new Response('Not Found', { status: 404 });
      };

      const ledgerAbortReport = await verifyForecastProductionIntegration({
        baseUrl: 'https://oracle.example.com',
        expectedModel: DEFAULT_GEMINI_MODEL,
        fetchImpl: ledgerFailFetch,
      });

      expect(ledgerAbortReport.passed).toBe(false);
      expect(ledgerAbortReport.abortedAtPreflight).toBe(false);
      expect(ledgerAbortReport.abortedBeforeForecastPosts).toBe(true);
      expect(ledgerAbortReport.ledgerVerified).toBe(false);
      expect(ledgerAbortReport.ledgerBaseline).toEqual({
        officialCountBefore: null,
        officialCountAfter: null,
        mutated: null,
      });
      expect(seenCalls).toEqual([
        'GET /v1/health',
        'GET /v1/forecasts/status',
        'GET /v1/predictions',
      ]);
      expect(
        seenCalls.some((c) => c.startsWith('POST ') || c.startsWith('DELETE ')),
      ).toBe(false);
      expect(
        ledgerAbortReport.checks.find((c) => c.id === 'ledger-baseline-before')
          ?.status,
      ).toBe('failed');
      for (const skippedId of [
        'http-input-validation-contract',
        'real-gemini-to-pipeline-quantitative',
        'real-gemini-to-pipeline-non-quantitative',
        'real-gemini-incomplete-abstention',
        'real-gemini-non-forecastable-rejection',
        'ledger-immutability-post-run',
      ]) {
        const chk = ledgerAbortReport.checks.find((c) => c.id === skippedId);
        expect(chk?.status).toBe('skipped');
        expect(chk?.summary).toContain('ledger immutability could not be verified');
      }
      const ledgerAbortText = formatProductionVerificationReport(ledgerAbortReport);
      expect(ledgerAbortText).toContain('POST/DELETE gate: ABORTED before POST/DELETE');
      expect(ledgerAbortText).toContain('Ledger verified:  false');
      expect(ledgerAbortText).toContain('NOT VERIFIED');
      expect(ledgerAbortText).not.toContain('Ledger mutated:   false');
    }

    // 3e. Passing preflight + inconsistent officialCount, demoCount, count, or prediction IDs halts BEFORE any POST or DELETE
    const inconsistentLedgerCases: Array<{
      label: string;
      payload: Record<string, unknown>;
    }> = [
      {
        label: 'officialCount-mismatch',
        payload: {
          predictions: [{ id: 'ORC-2026-0001', demo: false }],
          count: 1,
          officialCount: 2,
          demoCount: 0,
        },
      },
      {
        label: 'demoCount-nonzero',
        payload: {
          predictions: [],
          count: 0,
          officialCount: 0,
          demoCount: 1,
        },
      },
      {
        label: 'count-mismatch',
        payload: {
          predictions: [{ id: 'ORC-2026-0001', demo: false }],
          count: 9,
          officialCount: 1,
          demoCount: 0,
        },
      },
      {
        label: 'duplicate-official-ids',
        payload: {
          predictions: [
            { id: 'ORC-2026-0001', demo: false },
            { id: 'ORC-2026-0001', demo: false },
          ],
          count: 2,
          officialCount: 2,
          demoCount: 0,
        },
      },
      {
        label: 'missing-or-empty-id',
        payload: {
          predictions: [{ id: '', demo: false }],
          count: 1,
          officialCount: 1,
          demoCount: 0,
        },
      },
      {
        label: 'demo-record-leaked-into-official-list',
        payload: {
          predictions: [{ id: 'ORC-2026-0001', demo: true }],
          count: 1,
          officialCount: 1,
          demoCount: 0,
        },
      },
    ];

    for (const ic of inconsistentLedgerCases) {
      const seenCalls: string[] = [];
      const inconsistentFetch: typeof globalThis.fetch = async (input, init) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        seenCalls.push(`${method} ${new URL(url).pathname}`);
        if (method === 'POST' || method === 'DELETE') {
          throw new Error(
            `${ic.label}: unexpected ${method} after inconsistent ledger snapshot`,
          );
        }
        if (url.endsWith('/v1/health')) {
          return new Response(
            JSON.stringify({
              status: 'ok',
              service: 'the-oracle',
              protocolVersion: '1.10',
              runtimeRole: 'oracle_app',
              scientificPipeline: { available: true },
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/v1/forecasts/status')) {
          return new Response(
            JSON.stringify({
              endpoint: 'POST /v1/forecasts',
              aiInterpretation: {
                providerId: 'gemini',
                configured: true,
                status: 'ready',
                model: DEFAULT_GEMINI_MODEL,
              },
              scientificPipeline: {
                version: FORECAST_PIPELINE_VERSION,
                available: true,
              },
            }),
            { status: 200 },
          );
        }
        if (url.includes('/v1/predictions')) {
          return new Response(JSON.stringify(ic.payload), { status: 200 });
        }
        return new Response('Not Found', { status: 404 });
      };

      const icReport = await verifyForecastProductionIntegration({
        baseUrl: 'https://oracle.example.com',
        expectedModel: DEFAULT_GEMINI_MODEL,
        fetchImpl: inconsistentFetch,
      });
      expect(icReport.passed).toBe(false);
      expect(icReport.abortedAtPreflight).toBe(false);
      expect(icReport.abortedBeforeForecastPosts).toBe(true);
      expect(icReport.ledgerVerified).toBe(false);
      expect(icReport.ledgerBaseline.mutated).toBeNull();
      expect(seenCalls).toEqual([
        'GET /v1/health',
        'GET /v1/forecasts/status',
        'GET /v1/predictions',
      ]);
      expect(
        seenCalls.some((c) => c.startsWith('POST ') || c.startsWith('DELETE ')),
      ).toBe(false);
      expect(
        icReport.checks.find((c) => c.id === 'ledger-baseline-before')?.status,
      ).toBe('failed');
    }

    // 3f. Passing preflight + passing initial ledger + POST 502 provider error + leaked API key + post-run ledger failure
    let predictionGets = 0;
    const badPostFetch: typeof globalThis.fetch = async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.endsWith('/v1/health')) {
        return new Response(
          JSON.stringify({
            status: 'ok',
            service: 'the-oracle',
            protocolVersion: '1.10',
            runtimeRole: 'oracle_app',
            scientificPipeline: { available: true },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/v1/forecasts/status')) {
        return new Response(
          JSON.stringify({
            endpoint: 'POST /v1/forecasts',
            aiInterpretation: {
              providerId: 'gemini',
              configured: true,
              status: 'ready',
              model: DEFAULT_GEMINI_MODEL,
            },
            scientificPipeline: { version: FORECAST_PIPELINE_VERSION, available: true },
          }),
          { status: 200 },
        );
      }
      if (url.includes('/v1/predictions')) {
        predictionGets += 1;
        if (predictionGets === 1) {
          return new Response(
            JSON.stringify({
              predictions: [],
              officialCount: 0,
              demoCount: 0,
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ error: 'post_check_failed' }), {
          status: 500,
        });
      }
      if (method === 'DELETE') {
        return new Response(JSON.stringify({ error: 'method_not_allowed' }), {
          status: 405,
        });
      }
      if (url.endsWith('/v1/forecasts')) {
        const raw = String(init?.body ?? '');
        if (raw.includes('5,000 GW')) {
          return new Response(
            JSON.stringify({
              outcomeKind: 'provider-failure',
              error: 'provider_model_unavailable',
              message: 'Leak probe AIzaSyDoNotEchoThisSecret123456789',
              pipelineInvoked: false,
            }),
            { status: 502 },
          );
        }
        return new Response(
          JSON.stringify({
            outcomeKind: 'invalid-question',
            error: raw.includes('https://')
              ? 'url_not_permitted'
              : raw.includes('evidenceUrls')
                ? 'untrusted_input_rejected'
                : raw.includes('{invalid')
                  ? 'invalid_json'
                  : raw.includes('purple elephant')
                    ? 'not_a_forecasting_question'
                    : 'invalid_question',
            pipelineInvoked: false,
            ...(raw.includes('purple elephant')
              ? {
                  aiInterpretation: {
                    invoked: true,
                    providerId: 'gemini',
                    model: DEFAULT_GEMINI_MODEL,
                    latencyMs: 5,
                    isForecastableProposition: false,
                    components: {
                      subject: { id: null },
                      event: { id: null },
                      condition: { id: null, resolved: false },
                      geographicScope: { id: null },
                      timeHorizon: { resolved: false },
                      resolutionDate: { resolved: false },
                      decidingAuthority: { id: null },
                    },
                  },
                }
              : {}),
          }),
          { status: 400 },
        );
      }
      return new Response('Not Found', { status: 404 });
    };

    const failReport = await verifyForecastProductionIntegration({
      baseUrl: 'https://oracle.example.com',
      expectedModel: DEFAULT_GEMINI_MODEL,
      includeSecondaryProbe: false,
      fetchImpl: badPostFetch,
    });
    expect(failReport.abortedAtPreflight).toBe(false);
    expect(failReport.abortedBeforeForecastPosts).toBe(false);
    expect(failReport.ledgerVerified).toBe(false);
    expect(failReport.ledgerBaseline.mutated).toBeNull();
    expect(failReport.passed).toBe(false);
    expect(failReport.secretLeaksDetected).toBeGreaterThan(0);
    expect(failReport.failureBreakdown).toEqual({
      transientProviderFailures: 0,
      permanentProviderFailures: 1,
      pipelineFailures: 0,
      clientNetworkOrTimeouts: 0,
      otherFailures: 3,
    });
    expect(
      failReport.checks.find((c) => c.id === 'preflight-forecasts-status')?.status,
    ).toBe('passed');
    expect(
      failReport.checks.find((c) => c.id === 'ledger-baseline-before')?.status,
    ).toBe('passed');
    expect(
      failReport.checks.find((c) => c.id === 'real-gemini-to-pipeline-quantitative')
        ?.status,
    ).toBe('failed');
    expect(
      failReport.checks.find((c) => c.id === 'real-gemini-to-pipeline-quantitative')
        ?.details.failureCategory,
    ).toBe('permanent-provider-failure');
    expect(
      failReport.checks.find((c) => c.id === 'ledger-immutability-post-run')
        ?.status,
    ).toBe('failed');
    // Ensure report text redacts the leaked API key rather than repeating it
    const reportText = formatProductionVerificationReport(failReport);
    expect(reportText).not.toContain('AIzaSyDoNotEchoThisSecret123456789');
    expect(reportText).toContain('NOT VERIFIED');
    expect(reportText).toContain('Failures:         transientProvider=0, permanentProvider=1');

    // 3g. Real startOracleServer + real PostgreSQL 16 distinguishing transient (503/504/429) vs permanent (502 model_unavailable) failures clearly
    const mixedCountsBefore = await readLedgerRowCounts();
    const mixedFailureInterp = new GeminiQuestionInterpreter({
      apiKey: 'AIzaSyFakeMixedFailuresTestKey12345678',
      model: DEFAULT_GEMINI_MODEL,
      maxAttempts: 1,
      now: () => FIXED_NOW,
      rateLimiter: createPassthroughGeminiRateLimiter(),
      client: {
        models: {
          generateContent: async (params) => {
            const promptText = String(params.contents ?? '');
            if (promptText.includes('5,000 GW')) {
              throw new ApiError({
                status: 503,
                message: 'Upstream Gemini 503 Service Unavailable',
              });
            }
            if (promptText.includes('aviation carbon pricing')) {
              throw new ApiError({
                status: 504,
                message: 'Upstream Gemini 504 Gateway Timeout',
              });
            }
            if (promptText.includes('transform productivity')) {
              throw new ApiError({
                status: 429,
                message: 'Upstream Gemini 429 RESOURCE_EXHAUSTED',
              });
            }
            throw new ApiError({
              status: 404,
              message: 'models/gemini-3.8-flash is not found',
            });
          },
        },
      },
    });
    const mixedSrv = await startOracleServer({
      databaseUrl: cluster.appConnectionString,
      host: '127.0.0.1',
      port: 0,
      staticDir: null,
      now: () => FIXED_NOW,
      questionInterpreter: mixedFailureInterp,
      forecastHarvestDefaults: { skipRemoteHarvest: true },
    });
    activeServers.push(mixedSrv);

    const mixedReport = await verifyForecastProductionIntegration({
      baseUrl: `http://127.0.0.1:${mixedSrv.port}`,
      expectedModel: DEFAULT_GEMINI_MODEL,
      allowInsecureHttp: true,
    });
    expect(mixedReport.passed).toBe(false);
    expect(mixedReport.ledgerVerified).toBe(true);
    expect(mixedReport.ledgerBaseline.mutated).toBe(false);
    expect(mixedReport.failureBreakdown).toEqual({
      transientProviderFailures: 3,
      permanentProviderFailures: 1,
      pipelineFailures: 0,
      clientNetworkOrTimeouts: 0,
      otherFailures: 0,
    });
    expect(
      mixedReport.checks.find((c) => c.id === 'real-gemini-to-pipeline-quantitative'),
    ).toMatchObject({
      status: 'failed',
      httpStatus: 503,
      outcomeKind: 'provider-failure',
      details: {
        failureCategory: 'transient-provider-failure',
        retryable: true,
        error: 'provider_upstream_error',
      },
    });
    expect(
      mixedReport.checks.find(
        (c) => c.id === 'real-gemini-to-pipeline-non-quantitative',
      ),
    ).toMatchObject({
      status: 'failed',
      httpStatus: 504,
      outcomeKind: 'provider-failure',
      details: {
        failureCategory: 'transient-provider-failure',
        retryable: true,
        error: 'provider_timeout',
      },
    });
    const mixedAmbig = mixedReport.checks.find(
      (c) => c.id === 'real-gemini-incomplete-abstention',
    );
    expect(mixedAmbig).toMatchObject({
      status: 'failed',
      httpStatus: 429,
      outcomeKind: 'provider-failure',
      details: {
        failureCategory: 'transient-provider-failure',
        retryable: true,
        error: 'provider_rate_limited',
      },
    });
    expect(mixedAmbig?.summary).not.toContain('aiInterpretation must be an object');
    const mixedNonForecast = mixedReport.checks.find(
      (c) => c.id === 'real-gemini-non-forecastable-rejection',
    );
    expect(mixedNonForecast).toMatchObject({
      status: 'failed',
      httpStatus: 502,
      outcomeKind: 'provider-failure',
      details: {
        failureCategory: 'permanent-provider-failure',
        retryable: false,
        error: 'provider_model_unavailable',
      },
    });
    expect(mixedNonForecast?.summary).not.toContain('aiInterpretation must be an object');

    const mixedText = formatProductionVerificationReport(mixedReport);
    expect(mixedText).toContain(
      'Failures:         transientProvider=3, permanentProvider=1, pipeline=0, clientTimeoutOrNetwork=0, other=0',
    );
    expect(mixedText).toContain('[TRANSIENT PROVIDER FAILURE]');
    expect(mixedText).toContain('[PERMANENT PROVIDER FAILURE]');
    expect(await readLedgerRowCounts()).toEqual(mixedCountsBefore);

    // 3h. Client timeout / network abort classification in verifier
    const netAbortReport = await verifyForecastProductionIntegration({
      baseUrl: `http://127.0.0.1:${mixedSrv.port}`,
      expectedModel: DEFAULT_GEMINI_MODEL,
      includeSecondaryProbe: false,
      fetchImpl: async (input, init) => {
        const url = String(input);
        const bodyStr = typeof init?.body === 'string' ? init.body : '';
        if (url.endsWith('/v1/forecasts') && bodyStr.includes('5,000 GW')) {
          throw Object.assign(new Error('The operation was aborted due to timeout'), {
            name: 'TimeoutError',
          });
        }
        return globalThis.fetch(input, init);
      },
    });
    expect(netAbortReport.failureBreakdown.clientNetworkOrTimeouts).toBe(1);
    expect(
      netAbortReport.checks.find((c) => c.id === 'real-gemini-to-pipeline-quantitative')
        ?.details.failureCategory,
    ).toBe('client-timeout-or-network');
  });

  it('4. deduplicates against real PostgreSQL 16 official records, enforces zero ledger writes, and exercises empirical/baseline/partial/error outcomes via startOracleServer', async () => {
    const countsBaseline = await readLedgerRowCounts();

    // 4a. Publish ONE real official record in PostgreSQL matching gt-1000-gw (NOT gt-5000-gw)
    const officialIdentity: PropositionIdentity = canonicalIdentity(
      {
        subject: { namespace: 'subject', id: 'battery-storage' },
        event: { namespace: 'event', id: 'installed-capacity-threshold' },
        condition: { namespace: 'condition', id: 'gt-1000-gw' },
        geographicScope: { namespace: 'scope', id: 'global' },
        horizon: { namespace: 'horizon', id: 'by-end-of-2030' },
        resolutionDate: '2030-12-31T23:59:59Z',
        decidingAuthority: { namespace: 'authority', id: 'iea' },
      },
      DEFAULT_ALIAS_TABLE,
    );
    const officialDigest = await identityDigest(officialIdentity, DEFAULT_ALIAS_TABLE);
    const publishedAt = '2026-11-28T11:00:00Z';
    const recordedAt = '2026-11-28T11:00:05Z';

    const candidate: CandidateProposition = {
      candidateId: 'cand-prod-e2e-dedup-1',
      submittedQuery:
        'Will global stationary battery storage exceed 1000 GW before 2031 per IEA?',
      proposedQuestion:
        'Will global stationary battery storage exceed 1000 GW before 2031 according to the International Energy Agency?',
      proposedIdentity: officialIdentity,
      category: 'technology',
      probability: 0.64,
      rationale: 'Verified official cohort for ledger deduplication test.',
      horizon: {
        startsAt: '2026-01-01T00:00:00Z',
        endsAt: '2030-12-31T23:59:59Z',
        label: 'Through 2030',
      },
      resolutionCriteria: {
        rule: 'Resolves YES if global stationary battery storage exceeds 1000 GW per IEA.',
        authority: 'International Energy Agency (IEA)',
        resolveOn: '2030-12-31T23:59:59Z',
        edgeCases: ['Final verified annual report governs.'],
      },
      evidence: [
        {
          id: 'ev-official-iea-1',
          title: 'IEA Grid Battery Storage Baseline 2026',
          publisher: 'IEA',
          publishedAt: '2026-10-01T00:00:00Z',
          kind: 'official-record',
          note: 'Authoritative baseline.',
        },
      ],
      disclosedLimitations: ['Depends on grid interconnection schedules.'],
      inferences: [
        {
          component: 'falsifiability-review',
          value: 'falsifiable',
          rule: 'falsifiability-review',
        },
      ],
      stage: 'exploratory-query',
      createdAt: '2026-11-28T10:55:00Z',
    };

    const qualified = qualifyCandidate(candidate, DEFAULT_ALIAS_TABLE, {
      publishedAt,
    });
    const candDigest = await candidateContentDigest(qualified, DEFAULT_ALIAS_TABLE);
    const pubReq: PublicationRequest = {
      candidateId: qualified.candidateId,
      idempotencyKey: 'idem-prod-e2e-dedup-001',
      identity: qualified.proposedIdentity,
      candidateDigest: candDigest,
      requestedAt: publishedAt,
    };

    const pubOutcome = await publishCandidate(qualified, pubReq, {
      registry,
      aliases: DEFAULT_ALIAS_TABLE,
      now: () => publishedAt,
      recordedAt: () => recordedAt,
      newPredictionId: () => 'ORC-2026-0701',
    });
    expect(pubOutcome.kind).toBe('created');

    const countsAfterSeed = await readLedgerRowCounts();
    expect(countsAfterSeed.officialPredictions).toBe(
      countsBaseline.officialPredictions + 1,
    );

    // 4b. Test real PostgreSQL deduplication + distinct threshold separation via HTTP
    const dedupInterp = new GeminiQuestionInterpreter({
      apiKey: 'AIzaSyFakeTestKeyForPgDedup003',
      now: () => FIXED_NOW,
      rateLimiter: createPassthroughGeminiRateLimiter(),
      client: {
        models: {
          generateContent: async (params) => {
            const promptText = String(params.contents ?? '');
            const is5000 = promptText.includes('5000 GW');
            return {
              text: JSON.stringify(
                buildGeminiInterpretationPayload({
                  subject: {
                    id: 'battery-storage',
                    label: 'Battery storage',
                    namespace: 'subject',
                    resolved: true,
                    ambiguityNote: null,
                  },
                  condition: is5000
                    ? {
                        id: 'gt-5000-gw',
                        label: 'Exceeds 5000 GW',
                        operator: 'gt',
                        thresholdValue: '5000',
                        unit: 'gw',
                        resolved: true,
                        ambiguityNote: null,
                      }
                    : {
                        id: 'gt-1000-gw',
                        label: 'Exceeds 1000 GW',
                        operator: 'gt',
                        thresholdValue: '1000',
                        unit: 'gw',
                        resolved: true,
                        ambiguityNote: null,
                      },
                }),
              ),
              candidates: [{ finishReason: 'STOP' }],
            };
          },
        },
      },
    });

    const dedupSrv = await startOracleServer({
      databaseUrl: cluster.appConnectionString,
      host: '127.0.0.1',
      port: 0,
      staticDir: null,
      now: () => FIXED_NOW,
      questionInterpreter: dedupInterp,
      forecastHarvestDefaults: { skipRemoteHarvest: true },
    });
    activeServers.push(dedupSrv);

    const resMatch = await fetch(`http://127.0.0.1:${dedupSrv.port}/v1/forecasts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question:
          '¿Alcanzará el almacenamiento en baterías más de 1000 GW para fines de 2030 según la IEA?',
      }),
    });
    expect(resMatch.status).toBe(200);
    const matchBody = (await resMatch.json()) as {
      canonicalResolution: {
        identityDigest: string;
        autonomousDecision: string;
        existingOfficialRecord: { id: string } | null;
      };
    };
    expect(matchBody.canonicalResolution.identityDigest).toBe(officialDigest);
    expect(matchBody.canonicalResolution.autonomousDecision).toBe(
      'deduplicated-official',
    );
    expect(matchBody.canonicalResolution.existingOfficialRecord?.id).toBe(
      'ORC-2026-0701',
    );

    const resDistinct = await fetch(`http://127.0.0.1:${dedupSrv.port}/v1/forecasts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: 'Will global battery storage exceed 5000 GW by 2030 per IEA?',
      }),
    });
    expect(resDistinct.status).toBe(200);
    const distinctBody = (await resDistinct.json()) as {
      canonicalResolution: {
        identityDigest: string;
        autonomousDecision: string;
        existingOfficialRecord: { id: string } | null;
      };
    };
    expect(distinctBody.canonicalResolution.identityDigest).not.toBe(officialDigest);
    expect(distinctBody.canonicalResolution.autonomousDecision).not.toBe(
      'deduplicated-official',
    );
    expect(distinctBody.canonicalResolution.existingOfficialRecord).toBeNull();

    // 4c. Empirical, structural baseline, partial-execution, provider errors, & pipeline errors over real PostgreSQL
    const verifiedBetaSubmission: NonNullable<
      ForecastPipelineRequest['submittedEvidence']
    >[number] = {
      category: 'historical-observations',
      evidenceId: 'obs-pg-battery-cohort',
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
            eventId: 'pg-trial-1',
            outcome: 'success',
            observedAt: '2026-05-01T00:00:00Z',
            publisher: 'IEA',
            sourceUrl: 'https://example.org/iea/trial-1',
          },
          {
            eventId: 'pg-trial-2',
            outcome: 'success',
            observedAt: '2026-06-01T00:00:00Z',
            publisher: 'IEA',
            sourceUrl: 'https://example.org/iea/trial-2',
          },
          {
            eventId: 'pg-trial-3',
            outcome: 'failure',
            observedAt: '2026-07-01T00:00:00Z',
            publisher: 'IEA',
            sourceUrl: 'https://example.org/iea/trial-3',
          },
        ],
      },
    };
    const verifier = createTrustedEvidenceVerifier({
      verifierId: 'trusted-pg-e2e-verifier',
      verifiedEvidenceIds: ['obs-pg-battery-cohort'],
      primarySourceEvidenceIds: ['obs-pg-battery-cohort'],
    });

    const empSrv = await startOracleServer({
      databaseUrl: cluster.appConnectionString,
      host: '127.0.0.1',
      port: 0,
      staticDir: null,
      now: () => FIXED_NOW,
      questionInterpreter: dedupInterp,
      forecastHarvestDefaults: { skipRemoteHarvest: true },
      forecastPipelineDependencies: { evidenceVerifier: verifier },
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
    activeServers.push(empSrv);

    const empRes = await fetch(`http://127.0.0.1:${empSrv.port}/v1/forecasts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: 'Will global battery storage exceed 5000 GW by 2030 per IEA?',
      }),
    });
    expect(empRes.status).toBe(200);
    const empBody = (await empRes.json()) as {
      outcomeKind: string;
      isEmpiricalForecast: boolean;
      probabilityDistribution: Array<{ probability: number }>;
    };
    expect(empBody.outcomeKind).toBe('empirical-forecast');
    expect(empBody.isEmpiricalForecast).toBe(true);
    expect(empBody.probabilityDistribution[0]?.probability).toBeCloseTo(0.6, 10);

    // Structural baseline
    const symSpace: OutcomeSpaceDescriptor = {
      kind: 'categorical-exhaustive',
      outcomeLabels: ['Region A', 'Region B'],
      horizonStartsAt: '2026-01-01T00:00:00Z',
      horizonEndsAt: '2030-12-31T23:59:59Z',
      eventDefinitionHash: `sha256:${'c'.repeat(64)}`,
    };
    const symContract: StructuralSymmetryContract = {
      basisKind: 'transitive-permutation-group',
      generatingPermutations: [[1, 0]],
      microstateCountsPerOutcome: [1, 1],
      formalInvariant: {
        groupName: 'Z_2 Symmetry',
        invariantObservable: 'Equal partition',
        derivationReference: 'ref-pg-symmetry-e2e',
      },
    };
    const baseSrv = await startOracleServer({
      databaseUrl: cluster.appConnectionString,
      host: '127.0.0.1',
      port: 0,
      staticDir: null,
      now: () => FIXED_NOW,
      questionInterpreter: dedupInterp,
      forecastHarvestDefaults: { skipRemoteHarvest: true },
      forecastPipelineDependencies: {
        symmetryVerifier: createTrustedStructuralSymmetryVerifier({
          verifierId: 'trusted-pg-sym-verifier',
          approvedDerivationReferences: ['ref-pg-symmetry-e2e'],
        }),
      },
      serverPipelineRequestDefaults: {
        outcomeSpace: symSpace,
        structuralSymmetryContract: symContract,
        assumptions: { allowStructuralBaseline: true },
      },
    });
    activeServers.push(baseSrv);

    const baseRes = await fetch(`http://127.0.0.1:${baseSrv.port}/v1/forecasts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: 'Which symmetric region leads battery storage in 2030?',
      }),
    });
    expect(baseRes.status).toBe(200);
    const baseBody = (await baseRes.json()) as Record<string, unknown>;
    expect(baseBody.outcomeKind).toBe('structural-baseline-forecast');
    expect(baseBody.isEmpiricalForecast).toBe(false);

    // Partial execution (one method succeeds, one fails cleanly)
    const secondStatSubmission: NonNullable<
      ForecastPipelineRequest['submittedEvidence']
    >[number] = {
      category: 'statistical-sufficient-statistics',
      evidenceId: 'stat-pg-poisson',
      title: 'Poisson Arrivals',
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
    const partialSrv = await startOracleServer({
      databaseUrl: cluster.appConnectionString,
      host: '127.0.0.1',
      port: 0,
      staticDir: null,
      now: () => FIXED_NOW,
      questionInterpreter: dedupInterp,
      forecastHarvestDefaults: { skipRemoteHarvest: true },
      forecastPipelineDependencies: {
        evidenceVerifier: createTrustedEvidenceVerifier({
          verifierId: 'trusted-pg-partial-verifier',
          verifiedEvidenceIds: ['obs-pg-battery-cohort', 'stat-pg-poisson'],
          primarySourceEvidenceIds: ['obs-pg-battery-cohort', 'stat-pg-poisson'],
        }),
        methodExecutor: (input, reg) => {
          if (input.methodId === 'poisson-gamma-hazard') {
            throw new Error('Simulated poisson-gamma failure');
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
        submittedEvidence: [verifiedBetaSubmission, secondStatSubmission],
      },
    });
    activeServers.push(partialSrv);

    const partialRes = await fetch(`http://127.0.0.1:${partialSrv.port}/v1/forecasts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: 'Will global battery storage exceed 5000 GW by 2030 per IEA?',
      }),
    });
    expect(partialRes.status).toBe(200);
    const partialBody = (await partialRes.json()) as Record<string, unknown>;
    expect(partialBody.outcomeKind).toBe('partial-execution');
    expect(partialBody.partialExecution).toBe(true);

    // Provider error handling (429 rate-limit, 503 upstream unavailable, 502 model-unavailable, 504 timeout + secret scrubbing)
    const secretKey = 'AIzaSyPgTestSecretKeyMustBeScrubbed999';
    const providerFailInterp = new GeminiQuestionInterpreter({
      apiKey: secretKey,
      maxAttempts: 1,
      now: () => FIXED_NOW,
      rateLimiter: createPassthroughGeminiRateLimiter(),
      client: {
        models: {
          generateContent: async (params) => {
            const promptText = String(params.contents ?? '');
            if (promptText.includes('rate limit probe')) {
              throw new ApiError({
                status: 429,
                message: `429 quota exceeded for key=${secretKey}`,
              });
            }
            if (promptText.includes('upstream 503 probe')) {
              throw new ApiError({
                status: 503,
                message: `503 service unavailable for key=${secretKey}`,
              });
            }
            if (promptText.includes('timeout probe')) {
              throw new ApiError({
                status: 504,
                message: `504 upstream timeout for key=${secretKey}`,
              });
            }
            throw new ApiError({
              status: 404,
              message: `models/gemini-3.8-flash unavailable for key=${secretKey}`,
            });
          },
        },
      },
    });
    const provFailSrv = await startOracleServer({
      databaseUrl: cluster.appConnectionString,
      host: '127.0.0.1',
      port: 0,
      staticDir: null,
      now: () => FIXED_NOW,
      questionInterpreter: providerFailInterp,
    });
    activeServers.push(provFailSrv);

    const provFailRes = await fetch(
      `http://127.0.0.1:${provFailSrv.port}/v1/forecasts`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'Will global battery storage exceed 5000 GW by 2030 per IEA?',
        }),
      },
    );
    expect(provFailRes.status).toBe(502);
    const provFailText = await provFailRes.text();
    expect(provFailText).not.toContain(secretKey);
    expect(JSON.parse(provFailText).error).toBe('provider_model_unavailable');

    const provRateLimitRes = await fetch(
      `http://127.0.0.1:${provFailSrv.port}/v1/forecasts`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'Will battery storage hit 5000 GW in 2030 rate limit probe?',
        }),
      },
    );
    expect(provRateLimitRes.status).toBe(429);
    const provRateLimitText = await provRateLimitRes.text();
    expect(provRateLimitText).not.toContain(secretKey);
    const provRateLimitBody = JSON.parse(provRateLimitText) as Record<
      string,
      unknown
    >;
    expect(provRateLimitBody.outcomeKind).toBe('provider-failure');
    expect(provRateLimitBody.error).toBe('provider_rate_limited');
    expect(provRateLimitBody.retryable).toBe(true);

    const provTimeoutRes = await fetch(
      `http://127.0.0.1:${provFailSrv.port}/v1/forecasts`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'Will battery storage hit 5000 GW in 2030 timeout probe?',
        }),
      },
    );
    expect(provTimeoutRes.status).toBe(504);
    const provTimeoutText = await provTimeoutRes.text();
    expect(provTimeoutText).not.toContain(secretKey);
    const provTimeoutBody = JSON.parse(provTimeoutText) as Record<
      string,
      unknown
    >;
    expect(provTimeoutBody.outcomeKind).toBe('provider-failure');
    expect(provTimeoutBody.error).toBe('provider_timeout');
    expect(provTimeoutBody.retryable).toBe(true);

    const prov503Res = await fetch(
      `http://127.0.0.1:${provFailSrv.port}/v1/forecasts`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'Will battery storage hit 5000 GW in 2030 upstream 503 probe?',
        }),
      },
    );
    expect(prov503Res.status).toBe(503);
    const prov503Text = await prov503Res.text();
    expect(prov503Text).not.toContain(secretKey);
    const prov503Body = JSON.parse(prov503Text) as Record<string, unknown>;
    expect(prov503Body.outcomeKind).toBe('provider-failure');
    expect(prov503Body.error).toBe('provider_upstream_error');
    expect(prov503Body.retryable).toBe(true);
    expect(prov503Body.pipelineInvoked).toBe(false);
    expect(prov503Body.probabilityDistribution).toBeUndefined();

    // Pipeline error handling (422 request rejected & 500 execution failed)
    const pipeRejectSrv = await startOracleServer({
      databaseUrl: cluster.appConnectionString,
      host: '127.0.0.1',
      port: 0,
      staticDir: null,
      now: () => FIXED_NOW,
      questionInterpreter: dedupInterp,
      forecastHarvestDefaults: { skipRemoteHarvest: true },
      serverPipelineRequestDefaults: {
        outcomeSpace: {
          kind: 'binary',
        } as unknown as OutcomeSpaceDescriptor,
      },
    });
    activeServers.push(pipeRejectSrv);

    const pipeRejectRes = await fetch(
      `http://127.0.0.1:${pipeRejectSrv.port}/v1/forecasts`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'Will global battery storage exceed 5000 GW by 2030 per IEA?',
        }),
      },
    );
    expect(pipeRejectRes.status).toBe(422);
    const pipeRejectBody = (await pipeRejectRes.json()) as Record<
      string,
      unknown
    >;
    expect(pipeRejectBody.outcomeKind).toBe('pipeline-failure');
    expect(pipeRejectBody.error).toBe('scientific_pipeline_request_rejected');
    expect(pipeRejectBody.pipelineInvoked).toBe(true);

    const pipeFailSrv = await startOracleServer({
      databaseUrl: cluster.appConnectionString,
      host: '127.0.0.1',
      port: 0,
      staticDir: null,
      now: () => FIXED_NOW,
      questionInterpreter: dedupInterp,
      forecastHarvestDefaults: { skipRemoteHarvest: true },
      forecastPipelineDependencies: {
        evidenceVerifier: verifier,
        methodExecutor: () => {
          throw new Error('Simulated total numerical collapse');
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
    activeServers.push(pipeFailSrv);

    const pipeFailRes = await fetch(
      `http://127.0.0.1:${pipeFailSrv.port}/v1/forecasts`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'Will global battery storage exceed 5000 GW by 2030 per IEA?',
        }),
      },
    );
    expect(pipeFailRes.status).toBe(500);
    const pipeFailBody = (await pipeFailRes.json()) as Record<string, unknown>;
    expect(pipeFailBody.outcomeKind).toBe('pipeline-failure');
    expect(pipeFailBody.error).toBe('scientific_pipeline_execution_failed');

    const countsFinal = await readLedgerRowCounts();
    expect(countsFinal).toEqual(countsAfterSeed);
  });

  it('5. restricts .github/workflows/verify-forecast-production.yml strictly to workflow_dispatch from refs/heads/main with fixed URL and zero secrets', () => {
    const workflowPath = resolve(
      process.cwd(),
      '.github/workflows/verify-forecast-production.yml',
    );
    const workflowYaml = readFileSync(workflowPath, 'utf8');

    // Exclusive manual trigger, no configurable URL inputs, minimal permissions, zero secrets
    expect(workflowYaml).toMatch(/^on:\s*\n\s+workflow_dispatch:\s*\{\}\s*\n/m);
    expect(workflowYaml).not.toMatch(/^\s+(push|pull_request|pull_request_target|schedule|deployment|workflow_run):/m);
    expect(workflowYaml).not.toMatch(/^\s+inputs:/m);
    expect(workflowYaml).toMatch(/permissions:\s*\n\s+contents:\s*read\b/);
    expect(workflowYaml).toContain('concurrency:');
    expect(workflowYaml).toContain('node-version: 22');
    expect(workflowYaml).toContain('npm ci');
    expect(workflowYaml).toContain(
      'npm run verify:forecast:prod -- --url https://the-oracle-wiq1.onrender.com',
    );
    expect(workflowYaml).not.toContain('secrets.');

    // Job-level `if:` strictly requires workflow_dispatch AND refs/heads/main
    expect(workflowYaml).toMatch(
      /if:\s*>-\s*\n\s+github\.event_name\s*==\s*'workflow_dispatch'\s*&&\s*\n\s+github\.ref\s*==\s*'refs\/heads\/main'/,
    );

    // Initial validation step executes BEFORE checkout, npm ci, and verifier
    const guardIdx = workflowYaml.indexOf(
      'Verify manual workflow_dispatch trigger on main branch only',
    );
    const checkoutIdx = workflowYaml.indexOf('actions/checkout@v4');
    const installIdx = workflowYaml.indexOf('npm ci');
    const verifyIdx = workflowYaml.indexOf('npm run verify:forecast:prod');
    expect(guardIdx).toBeGreaterThan(-1);
    expect(checkoutIdx).toBeGreaterThan(guardIdx);
    expect(installIdx).toBeGreaterThan(checkoutIdx);
    expect(verifyIdx).toBeGreaterThan(installIdx);

    // Extract and run the exact bash guard script against allowed and rejected refs/events
    const runMatch = workflowYaml.match(
      /Verify manual workflow_dispatch trigger on main branch only[\s\S]*?run:\s*\|\s*\n([\s\S]*?)\n\s+- name:\s*Checkout repository/,
    );
    expect(runMatch?.[1]).toBeTruthy();
    const guardScript = runMatch![1]!.replace(/^          /gm, '');

    const runGuard = (env: {
      EVENT_NAME: string;
      GIT_REF: string;
      GIT_REF_NAME: string;
    }) =>
      spawnSync('bash', ['-c', guardScript], {
        env: { PATH: process.env.PATH ?? '/usr/bin:/bin', ...env },
        encoding: 'utf8',
      });

    // Reject non-main branches even with workflow_dispatch
    const arenaBranchRun = runGuard({
      EVENT_NAME: 'workflow_dispatch',
      GIT_REF: 'refs/heads/arena/12449f40-the-oracle',
      GIT_REF_NAME: 'arena/12449f40-the-oracle',
    });
    expect(arenaBranchRun.status).toBe(1);
    expect(arenaBranchRun.stdout + arenaBranchRun.stderr).toContain(
      'refs/heads/main',
    );

    const tagRun = runGuard({
      EVENT_NAME: 'workflow_dispatch',
      GIT_REF: 'refs/tags/v1.0.0',
      GIT_REF_NAME: 'v1.0.0',
    });
    expect(tagRun.status).toBe(1);

    // Reject non-workflow_dispatch events even on refs/heads/main
    const prRun = runGuard({
      EVENT_NAME: 'pull_request',
      GIT_REF: 'refs/heads/main',
      GIT_REF_NAME: 'main',
    });
    expect(prRun.status).toBe(1);
    expect(prRun.stdout + prRun.stderr).toContain('workflow_dispatch');

    // Allow ONLY workflow_dispatch on refs/heads/main
    const mainDispatchRun = runGuard({
      EVENT_NAME: 'workflow_dispatch',
      GIT_REF: 'refs/heads/main',
      GIT_REF_NAME: 'main',
    });
    expect(mainDispatchRun.status).toBe(0);
  });

  it('6. enforces Stage 2B-2C quota-safe CLI defaults (2 spaced Gemini probes), probeSpacingMs, and early abort on HTTP 429', async () => {
    expect(DEFAULT_REMOTE_PROBE_SPACING_MS).toBe(16_000);

    const cliDefaults = parseProductionVerificationCliArgs(
      ['--url', 'https://the-oracle-wiq1.onrender.com'],
      {},
    );
    expect(cliDefaults.includeSecondaryProbe).toBe(false);
    expect(cliDefaults.includeNonForecastableProbe).toBe(false);
    expect(cliDefaults.probeSpacingMs).toBe(16_000);

    const cliExtended = parseProductionVerificationCliArgs(
      [
        '--url',
        'https://the-oracle-wiq1.onrender.com',
        '--include-extended-probes',
        '--probe-spacing-ms',
        '18000',
      ],
      {},
    );
    expect(cliExtended.includeSecondaryProbe).toBe(true);
    expect(cliExtended.includeNonForecastableProbe).toBe(true);
    expect(cliExtended.probeSpacingMs).toBe(18_000);

    // 6a. Spaced 2-probe execution against real startOracleServer + PostgreSQL 16
    let geminiCalls = 0;
    const sleepCalls: number[] = [];
    const clientBase = buildQuestionAwareMockGeminiClient();
    const countedInterp = new GeminiQuestionInterpreter({
      apiKey: 'AIzaSyFakeStage2B2CVerifierSpacingKey1',
      model: DEFAULT_GEMINI_MODEL,
      now: () => FIXED_NOW,
      rateLimiter: createPassthroughGeminiRateLimiter(),
      client: {
        models: {
          generateContent: async (params) => {
            geminiCalls += 1;
            return clientBase.models.generateContent(params);
          },
        },
      },
    });
    const spacedSrv = await startOracleServer({
      databaseUrl: cluster.appConnectionString,
      host: '127.0.0.1',
      port: 0,
      staticDir: null,
      now: () => FIXED_NOW,
      questionInterpreter: countedInterp,
      forecastHarvestDefaults: {
        providers: ['openalex'],
        adapters: [createDocumentaryAdapter(FIXED_NOW)],
      },
    });
    activeServers.push(spacedSrv);

    const spacedReport = await verifyForecastProductionIntegration({
      baseUrl: `http://127.0.0.1:${spacedSrv.port}`,
      expectedModel: DEFAULT_GEMINI_MODEL,
      includeSecondaryProbe: false,
      includeNonForecastableProbe: false,
      probeSpacingMs: DEFAULT_REMOTE_PROBE_SPACING_MS,
      stopOnRateLimitOrPermanentFailure: true,
      sleep: async (ms) => {
        sleepCalls.push(ms);
      },
      now: () => FIXED_NOW,
    });
    expect(spacedReport.passed).toBe(true);
    expect(spacedReport.ledgerVerified).toBe(true);
    expect(spacedReport.ledgerBaseline.mutated).toBe(false);
    // Exactly 2 Gemini calls (primary quantitative + incomplete abstention) spaced by 16,000 ms!
    expect(geminiCalls).toBe(2);
    expect(sleepCalls).toEqual([16_000]);
    expect(
      spacedReport.checks.find(
        (c) => c.id === 'real-gemini-to-pipeline-non-quantitative',
      )?.status,
    ).toBe('skipped');
    expect(
      spacedReport.checks.find(
        (c) => c.id === 'real-gemini-non-forecastable-rejection',
      )?.status,
    ).toBe('skipped');

    // 6b. Early abort when Probe 1 returns HTTP 429 + Retry-After propagation -> saves Probe 2 quota!
    let abortCaseCalls = 0;
    const rateLimitedInterp = new GeminiQuestionInterpreter({
      apiKey: 'AIzaSyFakeStage2B2CVerifier429AbortKey1',
      model: DEFAULT_GEMINI_MODEL,
      maxAttempts: 1,
      now: () => FIXED_NOW,
      client: {
        models: {
          generateContent: async () => {
            abortCaseCalls += 1;
            throw new ApiError({
              status: 429,
              message: 'RESOURCE_EXHAUSTED "retryDelay": "45s"',
            });
          },
        },
      },
    });
    const abortSrv = await startOracleServer({
      databaseUrl: cluster.appConnectionString,
      host: '127.0.0.1',
      port: 0,
      staticDir: null,
      now: () => FIXED_NOW,
      questionInterpreter: rateLimitedInterp,
      forecastHarvestDefaults: { skipRemoteHarvest: true },
    });
    activeServers.push(abortSrv);

    const abortSleepCalls: number[] = [];
    const abortReport = await verifyForecastProductionIntegration({
      baseUrl: `http://127.0.0.1:${abortSrv.port}`,
      expectedModel: DEFAULT_GEMINI_MODEL,
      includeSecondaryProbe: false,
      includeNonForecastableProbe: false,
      probeSpacingMs: DEFAULT_REMOTE_PROBE_SPACING_MS,
      stopOnRateLimitOrPermanentFailure: true,
      sleep: async (ms) => {
        abortSleepCalls.push(ms);
      },
      now: () => FIXED_NOW,
    });
    expect(abortReport.passed).toBe(false);
    expect(abortReport.ledgerVerified).toBe(true);
    expect(abortReport.ledgerBaseline.mutated).toBe(false);
    expect(abortCaseCalls).toBe(1);
    expect(abortSleepCalls).toEqual([]);
    const primary429Check = abortReport.checks.find(
      (c) => c.id === 'real-gemini-to-pipeline-quantitative',
    );
    expect(primary429Check).toMatchObject({
      status: 'failed',
      httpStatus: 429,
      outcomeKind: 'provider-failure',
      details: {
        failureCategory: 'transient-provider-failure',
        error: 'provider_rate_limited',
        retryAfterSeconds: 45,
      },
    });
    const skippedAbig = abortReport.checks.find(
      (c) => c.id === 'real-gemini-incomplete-abstention',
    );
    expect(skippedAbig).toMatchObject({
      status: 'skipped',
      details: {
        abortedEarlyForQuota: true,
      },
    });
    expect(
      abortReport.checks.find((c) => c.id === 'ledger-immutability-post-run')
        ?.status,
    ).toBe('passed');
  });
});
