/**
 * THE ORACLE — Verifiable Production Integration Suite for `POST /v1/forecasts`
 *
 * Executes REAL HTTP integration verification against a live deployed
 * THE ORACLE server (e.g. Render + Neon PostgreSQL 16 + Gemini `gemini-3.5-flash-lite`).
 *
 * Strict Guarantees:
 *   1. ZERO mocks: issues real HTTP requests (`fetch`) against the target server's
 *      public endpoints (`/v1/health`, `/v1/forecasts/status`, `/v1/predictions`,
 *      and `POST /v1/forecasts`). Never simulates Gemini or pipeline results.
 *   2. ZERO fabricated data or evidence: sends plain forecasting questions only
 *      and strictly enforces `untrusted_input_rejected` / honest abstention.
 *   3. ZERO official publication writes: never calls `POST /v1/publications` or
 *      `POST /v1/predictions/:id/events`, never sends `ORACLE_PUBLICATION_TOKEN`,
 *      and verifies `officialCount` + official prediction IDs remain identical
 *      before and after execution.
 *   4. ZERO secret exposure: refuses target URLs containing embedded credentials,
 *      redacts any error diagnostics via `redactProviderSecrets`, and asserts
 *      zero leaked API keys, connection URIs, or bearer tokens in any response.
 *   5. Read-only Render safety: never mutates Render env vars or injects faults
 *      into a live production deployment. (Artificial provider/pipeline fault
 *      injection is tested separately in isolated local integration tests.)
 */

import { realpathSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseIsoDateTimeMs } from '../data/publication.ts';
import { FORECAST_PIPELINE_VERSION } from './forecast-pipeline.ts';
import {
  FORECAST_OUTCOME_KINDS,
  type ForecastApiOutcomeKind,
} from './forecast-service.ts';
import {
  DEFAULT_GEMINI_MODEL,
  redactProviderSecrets,
} from './gemini-provider.ts';
import {
  validateAndCanonicalizeCondition,
  type ConditionOperator,
} from './question-interpreter.ts';

export const DEFAULT_EXPECTED_GEMINI_MODEL = DEFAULT_GEMINI_MODEL;
export const DEFAULT_HEALTH_TIMEOUT_MS = 60_000;
export const DEFAULT_FORECAST_TIMEOUT_MS = 45_000;
export const DEFAULT_REMOTE_PROBE_SPACING_MS = 16_000;

const EXPECTED_PROTOCOL_VERSION = '1.10';
const EXPECTED_RUNTIME_ROLE = 'oracle_app';
const VALID_ALIGNMENT_OUTCOMES = new Set([
  'equivalent',
  'distinct',
  'uncertain',
]);

const PERMANENT_PROVIDER_ERROR_CODES = new Set([
  'provider_model_unavailable',
  'provider_auth_error',
  'ai_provider_unconfigured',
  'provider_unconfigured',
  'provider_schema_violation',
  'provider_prohibited_claim',
  'provider_malformed_json',
]);

const TRANSIENT_PROVIDER_ERROR_CODES = new Set([
  'provider_timeout',
  'provider_rate_limited',
  'provider_network_error',
  'provider_upstream_error',
  'provider_empty_output',
]);

export type ProductionProbeFailureCategory =
  | 'transient-provider-failure'
  | 'permanent-provider-failure'
  | 'pipeline-failure'
  | 'client-timeout-or-network'
  | 'unexpected-http-response'
  | 'contract-violation';

export interface ProductionFailureBreakdown {
  readonly transientProviderFailures: number;
  readonly permanentProviderFailures: number;
  readonly pipelineFailures: number;
  readonly clientNetworkOrTimeouts: number;
  readonly otherFailures: number;
}

export const PRODUCTION_VERIFICATION_PROBES = Object.freeze({
  primaryQuantitativeFutureQuestion:
    'Will global installed grid-scale battery storage capacity exceed 5,000 GW by the end of 2030 according to the International Energy Agency?',
  nonQuantitativeFutureQuestion:
    'Will an international treaty enforce binding global aviation carbon pricing before the end of 2032 according to the United Nations Framework Convention on Climate Change?',
  ambiguousIncompleteQuestion:
    'Will artificial intelligence transform productivity?',
  nonForecastableGibberishQuestion: 'purple elephant bicycle tuesday',
});

export type ProductionForecastCheckStatus =
  | 'passed'
  | 'failed'
  | 'skipped'
  | 'not-executed-read-only-prod';

export interface ProductionForecastCheckResult {
  readonly id: string;
  readonly name: string;
  readonly status: ProductionForecastCheckStatus;
  readonly httpStatus: number | null;
  readonly durationMs: number;
  readonly outcomeKind: string | null;
  readonly summary: string;
  readonly details: Readonly<Record<string, unknown>>;
}

export interface VerifyForecastProductionOptions {
  readonly baseUrl: string;
  readonly expectedModel?: string;
  readonly allowInsecureHttp?: boolean;
  /**
   * Default `false`: live production verification must execute real
   * `EvidenceHarvester` remote calls (`evidenceCollection.status !== 'skipped-offline'`).
   * Only isolated offline test harnesses may opt in via `true`.
   */
  readonly allowSkippedRemoteHarvest?: boolean;
  readonly healthTimeoutMs?: number;
  readonly forecastTimeoutMs?: number;
  readonly includeSecondaryProbe?: boolean;
  readonly includeNonForecastableProbe?: boolean;
  /**
   * Delay in milliseconds between consecutive Gemini-backed `POST /v1/forecasts`
   * probes so verifier runs stay safely below the 4 RPM global ceiling.
   * Defaults to `DEFAULT_REMOTE_PROBE_SPACING_MS` (`16,000` ms) on remote HTTPS
   * targets and `0` ms on loopback / injected mock fetch harnesses.
   */
  readonly probeSpacingMs?: number;
  /**
   * When `true` (default on live remote HTTPS targets), stops executing
   * subsequent Gemini-backed probes if an earlier Gemini probe fails with
   * HTTP 429 `provider_rate_limited`, `provider_auth_error`, or
   * `provider_model_unavailable` so free-tier quota is not wasted.
   */
  readonly stopOnRateLimitOrPermanentFailure?: boolean;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly now?: () => string;
}

export interface ForecastProductionVerificationReport {
  readonly suiteVersion: '1.0.0';
  readonly mode: 'real-http-production-verifier';
  readonly mocksUsed: false;
  readonly targetBaseUrl: string;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly durationMs: number;
  readonly passed: boolean;
  readonly abortedAtPreflight: boolean;
  readonly abortedBeforeForecastPosts: boolean;
  readonly ledgerVerified: boolean;
  readonly expectedModel: string;
  readonly observedService: {
    readonly protocolVersion: string | null;
    readonly runtimeRole: string | null;
    readonly geminiConfigured: boolean | null;
    readonly geminiStatus: string | null;
    readonly geminiModel: string | null;
    readonly scientificPipelineVersion: string | null;
    readonly scientificPipelineAvailable: boolean | null;
  };
  readonly ledgerBaseline: {
    readonly officialCountBefore: number | null;
    readonly officialCountAfter: number | null;
    readonly mutated: boolean | null;
  };
  readonly secretLeaksDetected: number;
  readonly failureBreakdown: ProductionFailureBreakdown;
  readonly checks: readonly ProductionForecastCheckResult[];
  readonly limitations: readonly string[];
}

export interface ParsedProductionCliArgs {
  readonly help: boolean;
  readonly json: boolean;
  readonly baseUrl: string;
  readonly expectedModel: string;
  readonly allowInsecureHttp: boolean;
  readonly includeSecondaryProbe: boolean;
  readonly includeNonForecastableProbe: boolean;
  readonly probeSpacingMs: number;
  readonly healthTimeoutMs: number;
  readonly forecastTimeoutMs: number;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isLoopbackHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return (
    normalized === 'localhost' ||
    normalized === '127.0.0.1' ||
    normalized === '[::1]' ||
    normalized === '::1'
  );
}

/**
 * Validates and normalizes the target HTTP(S) origin.
 * Rejects embedded credentials, query/fragment parameters, and non-HTTPS
 * remote origins unless `allowInsecureHttp` is explicitly true.
 */
export function validateVerificationTargetUrl(
  rawUrl: string,
  allowInsecureHttp: boolean = false,
): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error(
      'Target base URL is required (pass --url https://<service> or set ORACLE_BASE_URL).',
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid target URL '${redactProviderSecrets(trimmed)}'.`);
  }
  if (parsed.username || parsed.password) {
    throw new Error(
      'Target URL must not contain embedded username or password credentials.',
    );
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(
      `Unsupported URL protocol '${parsed.protocol}'; expected https:// (or http:// for localhost).`,
    );
  }
  if (
    parsed.protocol === 'http:' &&
    !allowInsecureHttp &&
    !isLoopbackHost(parsed.hostname)
  ) {
    throw new Error(
      `Refusing unencrypted http:// target '${parsed.hostname}' without --allow-insecure-http; use https://.`,
    );
  }
  if (parsed.search || parsed.hash) {
    throw new Error(
      'Target base URL must not contain query parameters or hash fragments.',
    );
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${cleanPath === '/' ? '' : cleanPath}`;
}

/**
 * Detects potential leaked credentials inside serialized server payloads or
 * headers and returns ONLY non-sensitive pattern names (never secret values).
 */
export function detectSecretLeaks(serializedText: string): readonly string[] {
  const findings: string[] = [];
  if (/AIza[0-9A-Za-z_-]{16,}/.test(serializedText)) {
    findings.push('google_api_key_pattern');
  }
  if (/postgres(?:ql)?:\/\/[^/\s'"]+:[^@\s'"]+@/i.test(serializedText)) {
    findings.push('postgres_connection_credentials_pattern');
  }
  if (/Authorization:\s*Bearer\s+[A-Za-z0-9._~+/=-]{8,}/i.test(serializedText)) {
    findings.push('bearer_token_pattern');
  }
  if (/x-goog-api-key[:=]\s*[A-Za-z0-9._-]{8,}/i.test(serializedText)) {
    findings.push('goog_api_key_header_pattern');
  }
  if (/password\s*=\s*[^\s,'"}&\]]+/i.test(serializedText)) {
    findings.push('password_assignment_pattern');
  }
  return Object.freeze(findings);
}

interface HttpCallOutcome {
  readonly ok: boolean;
  readonly status: number | null;
  readonly rawText: string;
  readonly json: unknown;
  readonly parseError: string | null;
  readonly networkError: string | null;
  readonly durationMs: number;
  readonly leakedPatterns: readonly string[];
  readonly retryAfterHeader: string | null;
}

interface ClassifiedProbeFailure {
  readonly category: ProductionProbeFailureCategory;
  readonly label: string;
  readonly retryable: boolean | null;
  readonly outcomeKind: string | null;
  readonly error: string | null;
  readonly retryAfterSeconds: number | null;
  readonly message: string;
}

function classifyHttpProbeFailure(
  outcome: HttpCallOutcome,
): ClassifiedProbeFailure {
  if (outcome.networkError) {
    return {
      category: 'client-timeout-or-network',
      label: 'CLIENT TIMEOUT / NETWORK ERROR',
      retryable: true,
      outcomeKind: null,
      error: null,
      retryAfterSeconds: null,
      message: outcome.networkError,
    };
  }

  const bodyObj = isPlainObject(outcome.json) ? outcome.json : null;
  const outcomeKind =
    typeof bodyObj?.outcomeKind === 'string' ? bodyObj.outcomeKind : null;
  const error = typeof bodyObj?.error === 'string' ? bodyObj.error : null;
  const retryable =
    typeof bodyObj?.retryable === 'boolean' ? bodyObj.retryable : null;
  const safeMessage = redactProviderSecrets(
    String(bodyObj?.message ?? outcome.parseError ?? 'unknown'),
  );
  let retryAfterSeconds: number | null = null;
  if (outcome.status === 429 || error === 'provider_rate_limited') {
    const headerSec = outcome.retryAfterHeader
      ? Number(outcome.retryAfterHeader.trim())
      : NaN;
    if (Number.isFinite(headerSec) && headerSec > 0) {
      retryAfterSeconds = Math.ceil(headerSec);
    } else if (
      typeof bodyObj?.retryAfterMs === 'number' &&
      Number.isFinite(bodyObj.retryAfterMs) &&
      bodyObj.retryAfterMs > 0
    ) {
      retryAfterSeconds = Math.max(1, Math.ceil(bodyObj.retryAfterMs / 1_000));
    }
  }

  if (outcomeKind === 'provider-unavailable') {
    return {
      category: 'permanent-provider-failure',
      label: 'PERMANENT PROVIDER FAILURE (unconfigured)',
      retryable: false,
      outcomeKind,
      error,
      retryAfterSeconds: null,
      message: safeMessage,
    };
  }

  if (outcomeKind === 'provider-failure') {
    const isPermanent =
      retryable === false ||
      (error !== null && PERMANENT_PROVIDER_ERROR_CODES.has(error));
    const isTransient =
      !isPermanent &&
      (retryable === true ||
        (error !== null && TRANSIENT_PROVIDER_ERROR_CODES.has(error)) ||
        outcome.status === 429 ||
        outcome.status === 502 ||
        outcome.status === 503 ||
        outcome.status === 504);

    if (isPermanent) {
      return {
        category: 'permanent-provider-failure',
        label: 'PERMANENT PROVIDER FAILURE',
        retryable: false,
        outcomeKind,
        error,
        retryAfterSeconds: null,
        message: safeMessage,
      };
    }

    if (isTransient) {
      return {
        category: 'transient-provider-failure',
        label: 'TRANSIENT PROVIDER FAILURE',
        retryable: retryable ?? true,
        outcomeKind,
        error,
        retryAfterSeconds,
        message: safeMessage,
      };
    }

    return {
      category: 'permanent-provider-failure',
      label: 'PROVIDER FAILURE',
      retryable,
      outcomeKind,
      error,
      retryAfterSeconds,
      message: safeMessage,
    };
  }

  if (outcomeKind === 'pipeline-failure') {
    return {
      category: 'pipeline-failure',
      label: 'PIPELINE FAILURE',
      retryable: false,
      outcomeKind,
      error,
      retryAfterSeconds: null,
      message: safeMessage,
    };
  }

  return {
    category: 'unexpected-http-response',
    label: 'UNEXPECTED HTTP RESPONSE',
    retryable,
    outcomeKind,
    error,
    retryAfterSeconds,
    message: safeMessage,
  };
}

function computeFailureBreakdown(
  checks: readonly ProductionForecastCheckResult[],
): ProductionFailureBreakdown {
  let transientProviderFailures = 0;
  let permanentProviderFailures = 0;
  let pipelineFailures = 0;
  let clientNetworkOrTimeouts = 0;
  let otherFailures = 0;

  for (const c of checks) {
    if (c.status !== 'failed') continue;
    const cat = c.details.failureCategory;
    if (cat === 'transient-provider-failure') {
      transientProviderFailures += 1;
    } else if (cat === 'permanent-provider-failure') {
      permanentProviderFailures += 1;
    } else if (cat === 'pipeline-failure') {
      pipelineFailures += 1;
    } else if (cat === 'client-timeout-or-network') {
      clientNetworkOrTimeouts += 1;
    } else {
      otherFailures += 1;
    }
  }

  return Object.freeze({
    transientProviderFailures,
    permanentProviderFailures,
    pipelineFailures,
    clientNetworkOrTimeouts,
    otherFailures,
  });
}

async function performHttpJsonRequest(
  fetchImpl: typeof globalThis.fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<HttpCallOutcome> {
  const start = Date.now();
  try {
    const response = await fetchImpl(url, {
      ...init,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const rawText = await response.text();
    const durationMs = Date.now() - start;

    const headerFragments: string[] = [];
    response.headers.forEach((value, key) => {
      headerFragments.push(`${key}: ${value}`);
    });
    const leakedPatterns = detectSecretLeaks(
      `${rawText}\n${headerFragments.join('\n')}`,
    );

    let parsedJson: unknown = null;
    let parseError: string | null = null;
    if (rawText.trim().length > 0) {
      try {
        parsedJson = JSON.parse(rawText);
      } catch (err) {
        parseError =
          err instanceof Error ? redactProviderSecrets(err.message) : 'Invalid JSON';
      }
    }

    return {
      ok: response.ok,
      status: response.status,
      rawText,
      json: parsedJson,
      parseError,
      networkError: null,
      durationMs,
      leakedPatterns,
      retryAfterHeader: response.headers.get('retry-after'),
    };
  } catch (err) {
    const durationMs = Date.now() - start;
    const rawErr = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      status: null,
      rawText: '',
      json: null,
      parseError: null,
      networkError: redactProviderSecrets(rawErr),
      durationMs,
      leakedPatterns: [],
      retryAfterHeader: null,
    };
  }
}

interface OfficialLedgerSnapshot {
  readonly officialCount: number;
  readonly sortedOfficialIds: readonly string[];
}

function parseOfficialLedgerSnapshot(
  outcome: HttpCallOutcome,
): { readonly errors: readonly string[]; readonly snapshot: OfficialLedgerSnapshot | null } {
  const errors: string[] = [];

  if (outcome.networkError) {
    errors.push(`Network error: ${outcome.networkError}`);
  } else if (outcome.status !== 200) {
    errors.push(`Expected HTTP 200, received ${String(outcome.status)}`);
  } else if (outcome.parseError !== null || !isPlainObject(outcome.json)) {
    errors.push(
      `Invalid JSON response${outcome.parseError ? `: ${outcome.parseError}` : ''}`,
    );
  } else {
    const preds = outcome.json.predictions;
    const officialCount = outcome.json.officialCount;
    const demoCount = outcome.json.demoCount;
    const count = outcome.json.count;

    if (!Array.isArray(preds)) {
      errors.push('Missing or non-array predictions field');
    }
    if (
      typeof officialCount !== 'number' ||
      !Number.isInteger(officialCount) ||
      officialCount < 0
    ) {
      errors.push(
        `officialCount must be a non-negative integer (got ${String(officialCount)})`,
      );
    }
    if (demoCount !== 0) {
      errors.push(`Expected demoCount === 0, got ${String(demoCount)}`);
    }
    if (
      count !== undefined &&
      (typeof count !== 'number' ||
        !Number.isInteger(count) ||
        count !== officialCount)
    ) {
      errors.push(
        `count (${String(count)}) inconsistent with officialCount (${String(officialCount)})`,
      );
    }

    if (
      Array.isArray(preds) &&
      typeof officialCount === 'number' &&
      Number.isInteger(officialCount) &&
      officialCount >= 0
    ) {
      if (preds.length !== officialCount) {
        errors.push(
          `officialCount (${officialCount}) !== predictions.length (${preds.length})`,
        );
      }
      const seenIds = new Set<string>();
      for (let i = 0; i < preds.length; i++) {
        const entry = preds[i];
        if (!isPlainObject(entry)) {
          errors.push(`predictions[${i}] is not an object`);
          continue;
        }
        if (entry.demo === true || (entry.demo !== undefined && entry.demo !== false)) {
          errors.push(
            `predictions[${i}] reported demo=${String(entry.demo)} when includeDemo=false`,
          );
        }
        if (
          typeof entry.id !== 'string' ||
          entry.id.trim().length === 0 ||
          entry.id.trim() !== entry.id
        ) {
          errors.push(
            `predictions[${i}].id must be a non-empty trimmed string (got ${String(entry.id)})`,
          );
          continue;
        }
        if (seenIds.has(entry.id)) {
          errors.push(`Duplicate official prediction id '${entry.id}'`);
          continue;
        }
        seenIds.add(entry.id);
      }

      if (errors.length === 0 && outcome.leakedPatterns.length === 0) {
        return {
          errors: [],
          snapshot: {
            officialCount,
            sortedOfficialIds: Object.freeze([...seenIds].sort()),
          },
        };
      }
    }
  }

  if (outcome.leakedPatterns.length > 0) {
    errors.push(
      `Secret pattern detected: ${outcome.leakedPatterns.join(', ')}`,
    );
  }

  return { errors, snapshot: null };
}

function validateAiInterpretationBlock(
  aiObj: unknown,
  expectedModel: string,
): { readonly errors: readonly string[]; readonly summary: Record<string, unknown> } {
  const errors: string[] = [];
  if (!isPlainObject(aiObj)) {
    return { errors: ['aiInterpretation must be an object'], summary: {} };
  }
  if (aiObj.invoked !== true) {
    errors.push(`aiInterpretation.invoked must be true (got ${String(aiObj.invoked)})`);
  }
  if (aiObj.providerId !== 'gemini') {
    errors.push(
      `aiInterpretation.providerId must be 'gemini' (got ${String(aiObj.providerId)})`,
    );
  }
  if (aiObj.model !== expectedModel) {
    errors.push(
      `aiInterpretation.model must be '${expectedModel}' (got ${String(aiObj.model)})`,
    );
  }
  if (
    typeof aiObj.latencyMs !== 'number' ||
    !Number.isFinite(aiObj.latencyMs) ||
    aiObj.latencyMs < 0
  ) {
    errors.push(
      `aiInterpretation.latencyMs must be a non-negative finite number (got ${String(aiObj.latencyMs)})`,
    );
  }
  if (typeof aiObj.isForecastableProposition !== 'boolean') {
    errors.push('aiInterpretation.isForecastableProposition must be a boolean');
  }

  let condId: string | null = null;
  let condOperator: string | null = null;
  let condResolved: boolean | null = null;
  if (!isPlainObject(aiObj.components)) {
    errors.push('aiInterpretation.components must be an object');
  } else {
    const comps = aiObj.components;
    for (const key of [
      'subject',
      'event',
      'condition',
      'geographicScope',
      'timeHorizon',
      'resolutionDate',
      'decidingAuthority',
    ]) {
      if (!isPlainObject(comps[key])) {
        errors.push(`aiInterpretation.components.${key} must be an object`);
      }
    }
    if (isPlainObject(comps.condition)) {
      const cond = comps.condition;
      condId = typeof cond.id === 'string' ? cond.id : null;
      condOperator = typeof cond.operator === 'string' ? cond.operator : null;
      condResolved = typeof cond.resolved === 'boolean' ? cond.resolved : null;

      if (condResolved === true && condOperator !== null) {
        const revalidated = validateAndCanonicalizeCondition({
          id: condId,
          label: typeof cond.label === 'string' ? cond.label : null,
          operator: condOperator as ConditionOperator,
          thresholdValue:
            typeof cond.thresholdValue === 'string' ? cond.thresholdValue : null,
          unit: typeof cond.unit === 'string' ? cond.unit : null,
          resolved: true,
          ambiguityNote:
            typeof cond.ambiguityNote === 'string' ? cond.ambiguityNote : null,
        });
        if (!revalidated.valid) {
          errors.push(
            `aiInterpretation.components.condition failed canonical consistency validation: ${revalidated.diagnostic ?? 'invalid'}`,
          );
        } else if (revalidated.canonicalId !== condId) {
          errors.push(
            `aiInterpretation.components.condition.id ('${String(condId)}') is not in canonical form '${String(revalidated.canonicalId)}'`,
          );
        }
      }
    }
    if (isPlainObject(comps.timeHorizon) && comps.timeHorizon.resolved === true) {
      const endsAt = comps.timeHorizon.endsAt;
      if (typeof endsAt !== 'string' || parseIsoDateTimeMs(endsAt) === null) {
        errors.push(
          `aiInterpretation.components.timeHorizon.endsAt must be valid UTC ISO-8601 when resolved (got ${String(endsAt)})`,
        );
      }
    }
  }

  return {
    errors,
    summary: {
      providerId: aiObj.providerId ?? null,
      model: aiObj.model ?? null,
      latencyMs: aiObj.latencyMs ?? null,
      category: aiObj.category ?? null,
      isForecastableProposition: aiObj.isForecastableProposition ?? null,
      conditionId: condId,
      conditionOperator: condOperator,
      conditionResolved: condResolved,
    },
  };
}

function validateCanonicalResolutionBlock(
  resObj: unknown,
): { readonly errors: readonly string[]; readonly summary: Record<string, unknown> } {
  const errors: string[] = [];
  if (!isPlainObject(resObj)) {
    return { errors: ['canonicalResolution must be an object'], summary: {} };
  }
  if (
    typeof resObj.identityDigest !== 'string' ||
    !/^[0-9a-f]{64}$/.test(resObj.identityDigest)
  ) {
    errors.push(
      `canonicalResolution.identityDigest must be 64-char hex SHA-256 (got ${String(resObj.identityDigest)})`,
    );
  }
  if (typeof resObj.identityComplete !== 'boolean') {
    errors.push('canonicalResolution.identityComplete must be boolean');
  }
  if (!Array.isArray(resObj.unresolvedComponents)) {
    errors.push('canonicalResolution.unresolvedComponents must be an array');
  }
  if (
    resObj.autonomousDecision !== 'abstain' &&
    resObj.autonomousDecision !== 'deduplicated-official' &&
    resObj.autonomousDecision !== 'eligible-for-publication'
  ) {
    errors.push(
      `canonicalResolution.autonomousDecision invalid (${String(resObj.autonomousDecision)})`,
    );
  }
  if (!isPlainObject(resObj.identity)) {
    errors.push('canonicalResolution.identity must be an object');
  } else {
    for (const key of [
      'subject',
      'event',
      'condition',
      'geographicScope',
      'horizon',
      'decidingAuthority',
    ]) {
      const val = resObj.identity[key];
      if (!isPlainObject(val) || typeof val.id !== 'string' || !val.id) {
        errors.push(`canonicalResolution.identity.${key}.id must be a non-empty string`);
      }
    }
    if (typeof resObj.identity.resolutionDate !== 'string') {
      errors.push('canonicalResolution.identity.resolutionDate must be a string');
    }
  }
  if (
    !isPlainObject(resObj.deterministicVsAiAlignment) ||
    !VALID_ALIGNMENT_OUTCOMES.has(
      String(resObj.deterministicVsAiAlignment.outcome),
    )
  ) {
    errors.push('canonicalResolution.deterministicVsAiAlignment.outcome is invalid');
  }

  return {
    errors,
    summary: {
      identityDigest: resObj.identityDigest ?? null,
      identityComplete: resObj.identityComplete ?? null,
      autonomousDecision: resObj.autonomousDecision ?? null,
      unresolvedComponents: resObj.unresolvedComponents ?? null,
      alignmentOutcome: isPlainObject(resObj.deterministicVsAiAlignment)
        ? resObj.deterministicVsAiAlignment.outcome ?? null
        : null,
    },
  };
}

function validateProbabilityDistribution(
  dist: unknown,
): string | null {
  if (!Array.isArray(dist) || dist.length === 0) {
    return 'probabilityDistribution must be a non-empty array when non-null';
  }
  let sum = 0;
  for (let i = 0; i < dist.length; i++) {
    const row = dist[i];
    if (!isPlainObject(row) || typeof row.probability !== 'number') {
      return `probabilityDistribution[${i}] is malformed`;
    }
    if (!Number.isFinite(row.probability) || row.probability < 0 || row.probability > 1) {
      return `probabilityDistribution[${i}].probability out of [0,1] bounds`;
    }
    sum += row.probability;
  }
  if (Math.abs(sum - 1) > 1e-6) {
    return `probabilityDistribution probabilities must sum to 1 (got ${sum})`;
  }
  return null;
}

function validateScientificForecastResponse(
  body: unknown,
  expectedModel: string,
  requirePipelineInvoked: boolean,
  allowSkippedRemoteHarvest: boolean,
): { readonly errors: readonly string[]; readonly outcomeKind: string | null; readonly summary: Record<string, unknown> } {
  const errors: string[] = [];
  if (!isPlainObject(body)) {
    return {
      errors: ['POST /v1/forecasts response body is not a JSON object'],
      outcomeKind: null,
      summary: {},
    };
  }

  const rawOutcomeKind =
    typeof body.outcomeKind === 'string' ? body.outcomeKind : null;
  if (
    rawOutcomeKind === null ||
    !(FORECAST_OUTCOME_KINDS as readonly string[]).includes(rawOutcomeKind)
  ) {
    errors.push(`Invalid outcomeKind '${String(body.outcomeKind)}'`);
  }

  const aiCheck = validateAiInterpretationBlock(body.aiInterpretation, expectedModel);
  errors.push(...aiCheck.errors);

  const canonCheck = validateCanonicalResolutionBlock(body.canonicalResolution);
  errors.push(...canonCheck.errors);

  if (requirePipelineInvoked && body.pipelineInvoked !== true) {
    errors.push(
      `Expected pipelineInvoked === true for complete future question, got ${String(body.pipelineInvoked)} (outcomeKind=${String(rawOutcomeKind)}, missingComponents=${JSON.stringify(body.missingComponents ?? [])})`,
    );
  }

  if (rawOutcomeKind === 'provider-failure' || rawOutcomeKind === 'provider-unavailable') {
    errors.push(
      `Upstream provider failed (${rawOutcomeKind}: ${String(body.error ?? 'unknown')} — ${redactProviderSecrets(String(body.message ?? ''))})`,
    );
  }
  if (rawOutcomeKind === 'pipeline-failure') {
    errors.push(
      `Scientific pipeline failed (${String(body.error ?? 'unknown')}: ${redactProviderSecrets(String(body.message ?? ''))})`,
    );
  }

  let validatedQuantitativeEvidenceCount: number | null = null;
  let executedMethodIds: readonly string[] | null = null;
  let providerReportsCount: number | null = null;
  let evidenceCollectionStatus: string | null = null;

  if (body.pipelineInvoked === true) {
    if (body.pipelineVersion !== FORECAST_PIPELINE_VERSION) {
      errors.push(
        `pipelineVersion mismatch: expected '${FORECAST_PIPELINE_VERSION}', got '${String(body.pipelineVersion)}'`,
      );
    }
    if (!isPlainObject(body.pipeline)) {
      errors.push('pipeline summary must be present when pipelineInvoked is true');
    } else {
      const p = body.pipeline;
      if (!isPlainObject(p.evidenceCollection)) {
        errors.push('pipeline.evidenceCollection missing');
      } else {
        const ec = p.evidenceCollection;
        evidenceCollectionStatus =
          typeof ec.status === 'string' ? ec.status : null;
        if (
          typeof ec.validatedQuantitativeEvidenceCount !== 'number' ||
          ec.validatedQuantitativeEvidenceCount < 0
        ) {
          errors.push(
            'pipeline.evidenceCollection.validatedQuantitativeEvidenceCount must be a non-negative number',
          );
        } else {
          validatedQuantitativeEvidenceCount = ec.validatedQuantitativeEvidenceCount;
        }
        if (!allowSkippedRemoteHarvest && evidenceCollectionStatus === 'skipped-offline') {
          errors.push(
            'pipeline.evidenceCollection.status is skipped-offline on production verification (real EvidenceHarvester execution required)',
          );
        }
        if (!Array.isArray(ec.providerReports)) {
          errors.push('pipeline.evidenceCollection.providerReports must be an array');
        } else {
          providerReportsCount = ec.providerReports.length;
          if (
            providerReportsCount === 0 &&
            !(allowSkippedRemoteHarvest && evidenceCollectionStatus === 'skipped-offline')
          ) {
            errors.push(
              'pipeline.evidenceCollection.providerReports must contain at least 1 executed evidence provider report',
            );
          }
        }
      }
      if (!isPlainObject(p.methods) || !Array.isArray(p.methods.executedMethodIds)) {
        errors.push('pipeline.methods.executedMethodIds missing');
      } else {
        executedMethodIds = p.methods.executedMethodIds.filter(
          (id): id is string => typeof id === 'string',
        );
      }
    }
  }

  // Strict outcome classification consistency checks (no blurred empirical vs non-empirical claims)
  const outcomeKind = rawOutcomeKind as ForecastApiOutcomeKind | null;
  if (outcomeKind === 'honest-abstention') {
    if (body.isEmpiricalForecast !== false) {
      errors.push('honest-abstention must report isEmpiricalForecast === false');
    }
    if (body.forecastKind !== 'abstained') {
      errors.push(`honest-abstention must report forecastKind === 'abstained' (got ${String(body.forecastKind)})`);
    }
    if (body.probabilityDistribution !== null) {
      errors.push('honest-abstention must have probabilityDistribution === null');
    }
  } else if (outcomeKind === 'structural-baseline-forecast') {
    if (body.isEmpiricalForecast !== false) {
      errors.push('structural-baseline-forecast must report isEmpiricalForecast === false');
    }
    if (body.forecastKind !== 'structural-baseline-only') {
      errors.push(`structural-baseline-forecast must report forecastKind === 'structural-baseline-only'`);
    }
    const distErr = validateProbabilityDistribution(body.probabilityDistribution);
    if (distErr) errors.push(distErr);
  } else if (outcomeKind === 'empirical-forecast' || outcomeKind === 'partial-execution') {
    if (body.isEmpiricalForecast !== true) {
      errors.push(`${outcomeKind} must report isEmpiricalForecast === true`);
    }
    if (
      validatedQuantitativeEvidenceCount === null ||
      validatedQuantitativeEvidenceCount <= 0
    ) {
      errors.push(
        `${outcomeKind} cannot be emitted with validatedQuantitativeEvidenceCount <= 0 (fabricated empirical claim guard)`,
      );
    }
    if (!executedMethodIds || executedMethodIds.length === 0) {
      errors.push(`${outcomeKind} must list executedMethodIds`);
    }
    const distErr = validateProbabilityDistribution(body.probabilityDistribution);
    if (distErr) errors.push(distErr);
  }

  return {
    errors,
    outcomeKind: rawOutcomeKind,
    summary: {
      outcomeKind: rawOutcomeKind,
      forecastKind: body.forecastKind ?? null,
      isEmpiricalForecast: body.isEmpiricalForecast ?? null,
      pipelineInvoked: body.pipelineInvoked ?? null,
      pipelineStatus: body.pipelineStatus ?? null,
      footingTier: body.footingTier ?? null,
      evidenceCollectionStatus,
      validatedQuantitativeEvidenceCount,
      providerReportsCount,
      executedMethodIds,
      aiInterpretation: aiCheck.summary,
      canonicalResolution: canonCheck.summary,
    },
  };
}

/**
 * Runs the verifiable production integration suite against a live `/v1/forecasts`
 * HTTP endpoint without mocks, fake evidence, or official publications.
 */
export async function verifyForecastProductionIntegration(
  options: VerifyForecastProductionOptions,
): Promise<ForecastProductionVerificationReport> {
  const nowFn = options.now ?? (() => new Date().toISOString());
  const startedAt = nowFn();
  const startedMs = Date.now();
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const expectedModel = options.expectedModel?.trim() || DEFAULT_EXPECTED_GEMINI_MODEL;
  const allowSkippedRemoteHarvest = options.allowSkippedRemoteHarvest === true;
  const healthTimeoutMs = options.healthTimeoutMs ?? DEFAULT_HEALTH_TIMEOUT_MS;
  const forecastTimeoutMs = options.forecastTimeoutMs ?? DEFAULT_FORECAST_TIMEOUT_MS;

  const targetBaseUrl = validateVerificationTargetUrl(
    options.baseUrl,
    options.allowInsecureHttp === true,
  );
  const targetHostname = new URL(targetBaseUrl).hostname;
  const isRemoteLiveTarget =
    !isLoopbackHost(targetHostname) && options.fetchImpl === undefined;
  const includeSecondaryProbe = options.includeSecondaryProbe !== false;
  const includeNonForecastableProbe =
    options.includeNonForecastableProbe !== false;
  const probeSpacingMs = Math.max(
    0,
    options.probeSpacingMs ??
      (isRemoteLiveTarget ? DEFAULT_REMOTE_PROBE_SPACING_MS : 0),
  );
  const stopOnRateLimitOrPermanentFailure =
    options.stopOnRateLimitOrPermanentFailure ?? isRemoteLiveTarget;
  const sleepFn =
    options.sleep ??
    ((ms: number) =>
      ms <= 0
        ? Promise.resolve()
        : new Promise<void>((resolve) => setTimeout(resolve, ms)));

  const checks: ProductionForecastCheckResult[] = [];
  let secretLeaksDetected = 0;

  const recordOutcomeLeaks = (outcome: HttpCallOutcome): void => {
    secretLeaksDetected += outcome.leakedPatterns.length;
  };

  let observedService: ForecastProductionVerificationReport['observedService'] = {
    protocolVersion: null,
    runtimeRole: null,
    geminiConfigured: null,
    geminiStatus: null,
    geminiModel: null,
    scientificPipelineVersion: null,
    scientificPipelineAvailable: null,
  };

  let baselineOfficialCount: number | null = null;
  let baselineOfficialIds: string[] = [];
  let afterOfficialCount: number | null = null;
  let ledgerMutated: boolean | null = null;

  // ---------------------------------------------------------------------------
  // 1. Preflight GET /v1/health
  // ---------------------------------------------------------------------------
  const healthRes = await performHttpJsonRequest(
    fetchImpl,
    `${targetBaseUrl}/v1/health`,
    { method: 'GET', headers: { Accept: 'application/json' } },
    healthTimeoutMs,
  );
  recordOutcomeLeaks(healthRes);

  const healthErrors: string[] = [];
  if (healthRes.networkError) {
    healthErrors.push(`Network error: ${healthRes.networkError}`);
  } else if (healthRes.status !== 200) {
    healthErrors.push(`Expected HTTP 200, received ${String(healthRes.status)}`);
  } else if (!isPlainObject(healthRes.json)) {
    healthErrors.push(`Invalid JSON body: ${healthRes.parseError ?? 'not an object'}`);
  } else {
    const h = healthRes.json;
    observedService = {
      ...observedService,
      protocolVersion:
        typeof h.protocolVersion === 'string' ? h.protocolVersion : null,
      runtimeRole: typeof h.runtimeRole === 'string' ? h.runtimeRole : null,
    };
    if (h.status !== 'ok') healthErrors.push(`status !== 'ok' (${String(h.status)})`);
    if (h.service !== 'the-oracle') healthErrors.push(`service !== 'the-oracle'`);
    if (h.protocolVersion !== EXPECTED_PROTOCOL_VERSION) {
      healthErrors.push(
        `protocolVersion !== '${EXPECTED_PROTOCOL_VERSION}' (${String(h.protocolVersion)})`,
      );
    }
    if (h.runtimeRole !== EXPECTED_RUNTIME_ROLE) {
      healthErrors.push(
        `runtimeRole !== '${EXPECTED_RUNTIME_ROLE}' (${String(h.runtimeRole)})`,
      );
    }
    if (
      !isPlainObject(h.scientificPipeline) ||
      h.scientificPipeline.available !== true
    ) {
      healthErrors.push('health.scientificPipeline.available !== true');
    }
  }
  if (healthRes.leakedPatterns.length > 0) {
    healthErrors.push(
      `Secret pattern detected in response: ${healthRes.leakedPatterns.join(', ')}`,
    );
  }

  checks.push({
    id: 'preflight-health',
    name: 'GET /v1/health service & runtime role check',
    status: healthErrors.length === 0 ? 'passed' : 'failed',
    httpStatus: healthRes.status,
    durationMs: healthRes.durationMs,
    outcomeKind: null,
    summary:
      healthErrors.length === 0
        ? `Service healthy (${observedService.runtimeRole}, protocol ${observedService.protocolVersion})`
        : healthErrors.join('; '),
    details: { observedService },
  });

  // ---------------------------------------------------------------------------
  // 2. Preflight GET /v1/forecasts/status
  // ---------------------------------------------------------------------------
  const statusRes = await performHttpJsonRequest(
    fetchImpl,
    `${targetBaseUrl}/v1/forecasts/status`,
    { method: 'GET', headers: { Accept: 'application/json' } },
    healthTimeoutMs,
  );
  recordOutcomeLeaks(statusRes);

  const statusErrors: string[] = [];
  if (statusRes.networkError) {
    statusErrors.push(`Network error: ${statusRes.networkError}`);
  } else if (statusRes.status !== 200) {
    statusErrors.push(`Expected HTTP 200, received ${String(statusRes.status)}`);
  } else if (!isPlainObject(statusRes.json)) {
    statusErrors.push(`Invalid JSON body: ${statusRes.parseError ?? 'not an object'}`);
  } else {
    const s = statusRes.json;
    const ai = isPlainObject(s.aiInterpretation) ? s.aiInterpretation : null;
    const sp = isPlainObject(s.scientificPipeline) ? s.scientificPipeline : null;

    observedService = {
      ...observedService,
      geminiConfigured: typeof ai?.configured === 'boolean' ? ai.configured : null,
      geminiStatus: typeof ai?.status === 'string' ? ai.status : null,
      geminiModel: typeof ai?.model === 'string' ? ai.model : null,
      scientificPipelineVersion:
        typeof sp?.version === 'string' ? sp.version : null,
      scientificPipelineAvailable:
        typeof sp?.available === 'boolean' ? sp.available : null,
    };

    if (s.endpoint !== 'POST /v1/forecasts') {
      statusErrors.push(`endpoint !== 'POST /v1/forecasts'`);
    }
    if (!ai || ai.providerId !== 'gemini') {
      statusErrors.push(`aiInterpretation.providerId !== 'gemini'`);
    }
    if (!ai || ai.configured !== true) {
      statusErrors.push(`aiInterpretation.configured !== true (${String(ai?.configured)})`);
    }
    if (!ai || ai.status !== 'ready') {
      statusErrors.push(`aiInterpretation.status !== 'ready' (${String(ai?.status)})`);
    }
    if (!ai || ai.model !== expectedModel) {
      statusErrors.push(
        `aiInterpretation.model expected '${expectedModel}', got '${String(ai?.model)}'`,
      );
    }
    if (!sp || sp.available !== true) {
      statusErrors.push(`scientificPipeline.available !== true`);
    }
    if (!sp || sp.version !== FORECAST_PIPELINE_VERSION) {
      statusErrors.push(
        `scientificPipeline.version expected '${FORECAST_PIPELINE_VERSION}', got '${String(sp?.version)}'`,
      );
    }
  }
  if (statusRes.leakedPatterns.length > 0) {
    statusErrors.push(
      `Secret pattern detected in response: ${statusRes.leakedPatterns.join(', ')}`,
    );
  }

  checks.push({
    id: 'preflight-forecasts-status',
    name: 'GET /v1/forecasts/status Gemini & pipeline readiness check',
    status: statusErrors.length === 0 ? 'passed' : 'failed',
    httpStatus: statusRes.status,
    durationMs: statusRes.durationMs,
    outcomeKind: null,
    summary:
      statusErrors.length === 0
        ? `Gemini ready (model=${observedService.geminiModel}, pipeline=${observedService.scientificPipelineVersion})`
        : statusErrors.join('; '),
    details: { observedService },
  });

  // ---------------------------------------------------------------------------
  // Preflight Readiness Gate — Stop BEFORE any POST or Gemini requests if
  // /v1/health or /v1/forecasts/status failed.
  // ---------------------------------------------------------------------------
  const preflightFailed = healthErrors.length > 0 || statusErrors.length > 0;
  if (preflightFailed) {
    const abortReason =
      'Aborted at preflight before POST requests: /v1/health or /v1/forecasts/status failed (zero Gemini calls executed)';
    const skippedChecks: Array<{ id: string; name: string }> = [
      {
        id: 'ledger-baseline-before',
        name: 'GET /v1/predictions?includeDemo=false baseline snapshot',
      },
      {
        id: 'http-input-validation-contract',
        name: 'POST /v1/forecasts HTTP input validation, anti-SSRF, & trust-boundary rejections',
      },
      {
        id: 'real-gemini-to-pipeline-quantitative',
        name: 'Real Gemini -> canonical identity -> scientific pipeline (quantitative question)',
      },
      {
        id: 'real-gemini-to-pipeline-non-quantitative',
        name: 'Real Gemini -> canonical identity -> scientific pipeline (non-quantitative question)',
      },
      {
        id: 'real-gemini-incomplete-abstention',
        name: 'Real Gemini incomplete/ambiguous question fail-closed abstention check',
      },
      {
        id: 'real-gemini-non-forecastable-rejection',
        name: 'Real Gemini non-forecastable input fail-closed rejection check',
      },
      {
        id: 'ledger-immutability-post-run',
        name: 'GET /v1/predictions?includeDemo=false post-run zero-publication check',
      },
    ];
    for (const sc of skippedChecks) {
      checks.push({
        id: sc.id,
        name: sc.name,
        status: 'skipped',
        httpStatus: null,
        durationMs: 0,
        outcomeKind: null,
        summary: abortReason,
        details: { abortedAtPreflight: true },
      });
    }
    checks.push({
      id: 'provider-and-pipeline-fault-injection-boundary',
      name: 'Provider & scientific pipeline fault-injection boundary (live production read-only)',
      status: 'not-executed-read-only-prod',
      httpStatus: null,
      durationMs: 0,
      outcomeKind: null,
      summary:
        'Live production Render environment variables and internal executors are never modified; simulated 429/502/504 provider failures and 422/500 scientific pipeline failures are verified in local real-PostgreSQL HTTP integration tests.',
      details: {
        readOnlyProductionTarget: true,
        abortedAtPreflight: true,
      },
    });

    const finishedAt = nowFn();
    const durationMs = Math.max(0, Date.now() - startedMs);
    const failureBreakdown = computeFailureBreakdown(checks);
    return Object.freeze({
      suiteVersion: '1.0.0',
      mode: 'real-http-production-verifier',
      mocksUsed: false,
      targetBaseUrl,
      startedAt,
      finishedAt,
      durationMs,
      passed: false,
      abortedAtPreflight: true,
      abortedBeforeForecastPosts: true,
      ledgerVerified: false,
      expectedModel,
      observedService,
      ledgerBaseline: {
        officialCountBefore: null,
        officialCountAfter: null,
        mutated: null,
      },
      secretLeaksDetected,
      failureBreakdown,
      checks: Object.freeze(checks),
      limitations: Object.freeze([
        'Verification halted at preflight (/v1/health or /v1/forecasts/status failed); no POST /v1/forecasts calls or Gemini requests were executed and the official ledger could not be verified.',
        'Live production verification cannot force upstream Gemini HTTP 429/502/504 or scientific pipeline runtime faults without altering Render configuration; those error paths are verified in automated real-PostgreSQL local HTTP integration tests.',
      ]),
    });
  }

  // ---------------------------------------------------------------------------
  // 3. Official Ledger Baseline Snapshot (GET /v1/predictions?includeDemo=false)
  // ---------------------------------------------------------------------------
  const ledgerBeforeRes = await performHttpJsonRequest(
    fetchImpl,
    `${targetBaseUrl}/v1/predictions?includeDemo=false`,
    { method: 'GET', headers: { Accept: 'application/json' } },
    healthTimeoutMs,
  );
  recordOutcomeLeaks(ledgerBeforeRes);

  const ledgerBeforeParsed = parseOfficialLedgerSnapshot(ledgerBeforeRes);
  const ledgerBeforeErrors = [...ledgerBeforeParsed.errors];
  if (ledgerBeforeParsed.snapshot !== null) {
    baselineOfficialCount = ledgerBeforeParsed.snapshot.officialCount;
    baselineOfficialIds = [...ledgerBeforeParsed.snapshot.sortedOfficialIds];
  }

  checks.push({
    id: 'ledger-baseline-before',
    name: 'GET /v1/predictions?includeDemo=false baseline snapshot',
    status: ledgerBeforeErrors.length === 0 ? 'passed' : 'failed',
    httpStatus: ledgerBeforeRes.status,
    durationMs: ledgerBeforeRes.durationMs,
    outcomeKind: null,
    summary:
      ledgerBeforeErrors.length === 0
        ? `Baseline official ledger snapshot captured (officialCount=${String(baselineOfficialCount)})`
        : ledgerBeforeErrors.join('; '),
    details: {
      officialCountBefore: baselineOfficialCount,
      officialIdsCount: baselineOfficialIds.length,
    },
  });

  // ---------------------------------------------------------------------------
  // Mandatory Ledger Baseline Gate — Stop BEFORE any POST or DELETE requests
  // if the initial official ledger snapshot failed or was inconsistent.
  // ---------------------------------------------------------------------------
  if (ledgerBeforeErrors.length > 0 || ledgerBeforeParsed.snapshot === null) {
    const ledgerAbortReason =
      'Aborted before POST/DELETE requests: initial official ledger snapshot failed or was inconsistent; ledger immutability could not be verified';
    const postLedgerSkippedChecks: Array<{ id: string; name: string }> = [
      {
        id: 'http-input-validation-contract',
        name: 'POST /v1/forecasts HTTP input validation, anti-SSRF, & trust-boundary rejections',
      },
      {
        id: 'real-gemini-to-pipeline-quantitative',
        name: 'Real Gemini -> canonical identity -> scientific pipeline (quantitative question)',
      },
      {
        id: 'real-gemini-to-pipeline-non-quantitative',
        name: 'Real Gemini -> canonical identity -> scientific pipeline (non-quantitative question)',
      },
      {
        id: 'real-gemini-incomplete-abstention',
        name: 'Real Gemini incomplete/ambiguous question fail-closed abstention check',
      },
      {
        id: 'real-gemini-non-forecastable-rejection',
        name: 'Real Gemini non-forecastable input fail-closed rejection check',
      },
      {
        id: 'ledger-immutability-post-run',
        name: 'GET /v1/predictions?includeDemo=false post-run zero-publication check',
      },
    ];
    for (const sc of postLedgerSkippedChecks) {
      checks.push({
        id: sc.id,
        name: sc.name,
        status: 'skipped',
        httpStatus: null,
        durationMs: 0,
        outcomeKind: null,
        summary: ledgerAbortReason,
        details: {
          abortedBeforeForecastPosts: true,
          ledgerVerified: false,
        },
      });
    }
    checks.push({
      id: 'provider-and-pipeline-fault-injection-boundary',
      name: 'Provider & scientific pipeline fault-injection boundary (live production read-only)',
      status: 'not-executed-read-only-prod',
      httpStatus: null,
      durationMs: 0,
      outcomeKind: null,
      summary:
        'Live production Render environment variables and internal executors are never modified; simulated 429/502/504 provider failures and 422/500 scientific pipeline failures are verified in local real-PostgreSQL HTTP integration tests.',
      details: {
        readOnlyProductionTarget: true,
        abortedBeforeForecastPosts: true,
      },
    });

    const finishedAt = nowFn();
    const durationMs = Math.max(0, Date.now() - startedMs);
    const failureBreakdown = computeFailureBreakdown(checks);
    return Object.freeze({
      suiteVersion: '1.0.0',
      mode: 'real-http-production-verifier',
      mocksUsed: false,
      targetBaseUrl,
      startedAt,
      finishedAt,
      durationMs,
      passed: false,
      abortedAtPreflight: false,
      abortedBeforeForecastPosts: true,
      ledgerVerified: false,
      expectedModel,
      observedService,
      ledgerBaseline: {
        officialCountBefore: null,
        officialCountAfter: null,
        mutated: null,
      },
      secretLeaksDetected,
      failureBreakdown,
      checks: Object.freeze(checks),
      limitations: Object.freeze([
        'Verification halted before any POST or DELETE requests because initial official ledger snapshot (GET /v1/predictions?includeDemo=false) failed or was inconsistent; official ledger immutability could not be verified.',
        'Live production verification cannot force upstream Gemini HTTP 429/502/504 or scientific pipeline runtime faults without altering Render configuration; those error paths are verified in automated real-PostgreSQL local HTTP integration tests.',
      ]),
    });
  }

  // ---------------------------------------------------------------------------
  // 4. Input Validation, Anti-SSRF & Trust-Boundary Contract (Pre-Gemini)
  // ---------------------------------------------------------------------------
  const inputStartMs = Date.now();
  const validationErrors: string[] = [];
  const validationMatrix: Array<{ caseName: string; status: number | null; error: unknown }> = [];

  const negativeCases: Array<{
    caseName: string;
    method: string;
    body?: string;
    expectedStatus: number;
    expectedOutcomeKind?: string;
    expectedError: string;
  }> = [
    {
      caseName: 'short-question',
      method: 'POST',
      body: JSON.stringify({ question: 'hi' }),
      expectedStatus: 400,
      expectedOutcomeKind: 'invalid-question',
      expectedError: 'invalid_question',
    },
    {
      caseName: 'bare-url-ssrf-guard',
      method: 'POST',
      body: JSON.stringify({ question: 'https://169.254.169.254/latest/meta-data' }),
      expectedStatus: 400,
      expectedOutcomeKind: 'invalid-question',
      expectedError: 'url_not_permitted',
    },
    {
      caseName: 'untrusted-caller-fields-blocked',
      method: 'POST',
      body: JSON.stringify({
        question: 'Will global battery storage exceed 5000 GW by 2030?',
        evidenceUrls: ['https://example.org/fabricated'],
        apiKey: 'not-allowed',
      }),
      expectedStatus: 400,
      expectedOutcomeKind: 'invalid-question',
      expectedError: 'untrusted_input_rejected',
    },
    {
      caseName: 'malformed-json-body',
      method: 'POST',
      body: '{invalid json',
      expectedStatus: 400,
      expectedOutcomeKind: 'invalid-question',
      expectedError: 'invalid_json',
    },
    {
      caseName: 'method-not-allowed-delete',
      method: 'DELETE',
      expectedStatus: 405,
      expectedError: 'method_not_allowed',
    },
  ];

  for (const nc of negativeCases) {
    const res = await performHttpJsonRequest(
      fetchImpl,
      `${targetBaseUrl}/v1/forecasts`,
      {
        method: nc.method,
        headers: {
          Accept: 'application/json',
          ...(nc.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(nc.body !== undefined ? { body: nc.body } : {}),
      },
      healthTimeoutMs,
    );
    recordOutcomeLeaks(res);
    const jsonObj = isPlainObject(res.json) ? res.json : null;
    validationMatrix.push({
      caseName: nc.caseName,
      status: res.status,
      error: jsonObj?.error ?? null,
    });
    if (res.networkError) {
      validationErrors.push(`${nc.caseName}: network error ${res.networkError}`);
      continue;
    }
    if (res.status !== nc.expectedStatus) {
      validationErrors.push(
        `${nc.caseName}: expected HTTP ${nc.expectedStatus}, got ${String(res.status)}`,
      );
    }
    if (!jsonObj || jsonObj.error !== nc.expectedError) {
      validationErrors.push(
        `${nc.caseName}: expected error '${nc.expectedError}', got '${String(jsonObj?.error)}'`,
      );
    }
    if (
      nc.expectedOutcomeKind !== undefined &&
      jsonObj?.outcomeKind !== nc.expectedOutcomeKind
    ) {
      validationErrors.push(
        `${nc.caseName}: expected outcomeKind '${nc.expectedOutcomeKind}', got '${String(jsonObj?.outcomeKind)}'`,
      );
    }
    if (nc.method === 'POST' && jsonObj?.pipelineInvoked !== false) {
      validationErrors.push(
        `${nc.caseName}: expected pipelineInvoked === false`,
      );
    }
    if (res.leakedPatterns.length > 0) {
      validationErrors.push(
        `${nc.caseName}: leaked secret pattern ${res.leakedPatterns.join(', ')}`,
      );
    }
  }

  checks.push({
    id: 'http-input-validation-contract',
    name: 'POST /v1/forecasts HTTP input validation, anti-SSRF, & trust-boundary rejections',
    status: validationErrors.length === 0 ? 'passed' : 'failed',
    httpStatus: validationErrors.length === 0 ? 400 : null,
    durationMs: Date.now() - inputStartMs,
    outcomeKind: 'invalid-question',
    summary:
      validationErrors.length === 0
        ? `All ${negativeCases.length} pre-provider HTTP contract guards verified`
        : validationErrors.join('; '),
    details: { cases: validationMatrix },
  });

  // ---------------------------------------------------------------------------
  // 5. Real Full-Flow End-to-End Test (Gemini -> Canonical -> Pipeline)
  // ---------------------------------------------------------------------------
  let geminiProbeExecuted = false;
  let earlyGeminiAbortReason: string | null = null;
  const checkEarlyAbortCondition = (outcome: HttpCallOutcome): string | null => {
    if (!stopOnRateLimitOrPermanentFailure) return null;
    const bodyObj = isPlainObject(outcome.json) ? outcome.json : null;
    const errorCode =
      typeof bodyObj?.error === 'string' ? bodyObj.error : null;
    if (
      outcome.status === 429 ||
      errorCode === 'provider_rate_limited' ||
      errorCode === 'provider_auth_error' ||
      errorCode === 'provider_model_unavailable'
    ) {
      return `${errorCode ?? `HTTP ${String(outcome.status)}`} (status=${String(outcome.status)})`;
    }
    return null;
  };
  const spaceBeforeNextGeminiProbe = async (): Promise<void> => {
    if (geminiProbeExecuted && probeSpacingMs > 0) {
      await sleepFn(probeSpacingMs);
    }
  };

  const primaryRes = await performHttpJsonRequest(
    fetchImpl,
    `${targetBaseUrl}/v1/forecasts`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        question: PRODUCTION_VERIFICATION_PROBES.primaryQuantitativeFutureQuestion,
      }),
    },
    forecastTimeoutMs,
  );
  recordOutcomeLeaks(primaryRes);
  geminiProbeExecuted = true;
  earlyGeminiAbortReason = checkEarlyAbortCondition(primaryRes);

  const primaryErrors: string[] = [];
  let primaryOutcomeKind: string | null = null;
  let primaryDetails: Record<string, unknown> = {};

  if (primaryRes.networkError || primaryRes.status !== 200) {
    const classified = classifyHttpProbeFailure(primaryRes);
    primaryOutcomeKind = classified.outcomeKind;
    primaryDetails = {
      failureCategory: classified.category,
      retryable: classified.retryable,
      outcomeKind: classified.outcomeKind,
      error: classified.error,
      ...(classified.retryAfterSeconds !== null
        ? { retryAfterSeconds: classified.retryAfterSeconds }
        : {}),
    };
    if (primaryRes.networkError) {
      primaryErrors.push(
        `[${classified.label}] Network error: ${classified.message}`,
      );
    } else {
      primaryErrors.push(
        `[${classified.label}] Expected HTTP 200, received ${String(primaryRes.status)} (outcomeKind=${String(classified.outcomeKind)}, error=${String(classified.error ?? 'none')}, retryable=${String(classified.retryable)}${classified.retryAfterSeconds !== null ? `, retryAfterSeconds=${classified.retryAfterSeconds}` : ''}, message=${classified.message})`,
      );
    }
  } else {
    const checked = validateScientificForecastResponse(
      primaryRes.json,
      expectedModel,
      true,
      allowSkippedRemoteHarvest,
    );
    primaryErrors.push(...checked.errors);
    primaryOutcomeKind = checked.outcomeKind;
    primaryDetails = {
      ...checked.summary,
      ...(checked.errors.length > 0
        ? { failureCategory: 'contract-violation' as ProductionProbeFailureCategory }
        : {}),
    };
  }
  if (primaryRes.leakedPatterns.length > 0) {
    primaryErrors.push(
      `Secret pattern detected: ${primaryRes.leakedPatterns.join(', ')}`,
    );
  }

  checks.push({
    id: 'real-gemini-to-pipeline-quantitative',
    name: 'Real Gemini -> canonical identity -> scientific pipeline (quantitative question)',
    status: primaryErrors.length === 0 ? 'passed' : 'failed',
    httpStatus: primaryRes.status,
    durationMs: primaryRes.durationMs,
    outcomeKind: primaryOutcomeKind,
    summary:
      primaryErrors.length === 0
        ? `End-to-end flow passed: outcomeKind=${String(primaryOutcomeKind)}, model=${expectedModel}, pipelineInvoked=true`
        : primaryErrors.join('; '),
    details: primaryDetails,
  });

  // ---------------------------------------------------------------------------
  // 6. Optional Secondary Real Full-Flow Test (Non-quantitative proposition)
  // ---------------------------------------------------------------------------
  if (!includeSecondaryProbe) {
    checks.push({
      id: 'real-gemini-to-pipeline-non-quantitative',
      name: 'Real Gemini -> canonical identity -> scientific pipeline (non-quantitative question)',
      status: 'skipped',
      httpStatus: null,
      durationMs: 0,
      outcomeKind: null,
      summary: 'Skipped (--no-secondary-probe / quota-safe default)',
      details: { quotaSafeDefault: true },
    });
  } else if (earlyGeminiAbortReason !== null) {
    checks.push({
      id: 'real-gemini-to-pipeline-non-quantitative',
      name: 'Real Gemini -> canonical identity -> scientific pipeline (non-quantitative question)',
      status: 'skipped',
      httpStatus: null,
      durationMs: 0,
      outcomeKind: null,
      summary: `Skipped remaining Gemini probes to preserve free-tier quota after ${earlyGeminiAbortReason}`,
      details: { abortedEarlyForQuota: true, reason: earlyGeminiAbortReason },
    });
  } else {
    await spaceBeforeNextGeminiProbe();
    const secRes = await performHttpJsonRequest(
      fetchImpl,
      `${targetBaseUrl}/v1/forecasts`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          question: PRODUCTION_VERIFICATION_PROBES.nonQuantitativeFutureQuestion,
        }),
      },
      forecastTimeoutMs,
    );
    recordOutcomeLeaks(secRes);
    geminiProbeExecuted = true;
    earlyGeminiAbortReason ??= checkEarlyAbortCondition(secRes);

    const secErrors: string[] = [];
    let secOutcomeKind: string | null = null;
    let secDetails: Record<string, unknown> = {};

    if (secRes.networkError || secRes.status !== 200) {
      const classified = classifyHttpProbeFailure(secRes);
      secOutcomeKind = classified.outcomeKind;
      secDetails = {
        failureCategory: classified.category,
        retryable: classified.retryable,
        outcomeKind: classified.outcomeKind,
        error: classified.error,
        ...(classified.retryAfterSeconds !== null
          ? { retryAfterSeconds: classified.retryAfterSeconds }
          : {}),
      };
      if (secRes.networkError) {
        secErrors.push(
          `[${classified.label}] Network error: ${classified.message}`,
        );
      } else {
        secErrors.push(
          `[${classified.label}] Expected HTTP 200, received ${String(secRes.status)} (outcomeKind=${String(classified.outcomeKind)}, error=${String(classified.error ?? 'none')}, retryable=${String(classified.retryable)}${classified.retryAfterSeconds !== null ? `, retryAfterSeconds=${classified.retryAfterSeconds}` : ''}, message=${classified.message})`,
        );
      }
    } else {
      const checked = validateScientificForecastResponse(
        secRes.json,
        expectedModel,
        true,
        allowSkippedRemoteHarvest,
      );
      secErrors.push(...checked.errors);
      secOutcomeKind = checked.outcomeKind;
      secDetails = {
        ...checked.summary,
        ...(checked.errors.length > 0
          ? { failureCategory: 'contract-violation' as ProductionProbeFailureCategory }
          : {}),
      };
    }
    if (secRes.leakedPatterns.length > 0) {
      secErrors.push(
        `Secret pattern detected: ${secRes.leakedPatterns.join(', ')}`,
      );
    }

    checks.push({
      id: 'real-gemini-to-pipeline-non-quantitative',
      name: 'Real Gemini -> canonical identity -> scientific pipeline (non-quantitative question)',
      status: secErrors.length === 0 ? 'passed' : 'failed',
      httpStatus: secRes.status,
      durationMs: secRes.durationMs,
      outcomeKind: secOutcomeKind,
      summary:
        secErrors.length === 0
          ? `Non-quantitative end-to-end flow passed: outcomeKind=${String(secOutcomeKind)}, pipelineInvoked=true`
          : secErrors.join('; '),
      details: secDetails,
    });
  }

  // ---------------------------------------------------------------------------
  // 7. Ambiguous / Incomplete Future Question -> Fail-Closed Abstention
  // ---------------------------------------------------------------------------
  if (earlyGeminiAbortReason !== null) {
    checks.push({
      id: 'real-gemini-incomplete-abstention',
      name: 'Real Gemini incomplete/ambiguous question fail-closed abstention check',
      status: 'skipped',
      httpStatus: null,
      durationMs: 0,
      outcomeKind: null,
      summary: `Skipped remaining Gemini probes to preserve free-tier quota after ${earlyGeminiAbortReason}`,
      details: { abortedEarlyForQuota: true, reason: earlyGeminiAbortReason },
    });
  } else {
    await spaceBeforeNextGeminiProbe();
    const ambigRes = await performHttpJsonRequest(
      fetchImpl,
      `${targetBaseUrl}/v1/forecasts`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          question: PRODUCTION_VERIFICATION_PROBES.ambiguousIncompleteQuestion,
        }),
      },
      forecastTimeoutMs,
    );
    recordOutcomeLeaks(ambigRes);
    geminiProbeExecuted = true;
    earlyGeminiAbortReason ??= checkEarlyAbortCondition(ambigRes);

    const ambigErrors: string[] = [];
    let ambigOutcomeKind: string | null = null;
    let ambigDetails: Record<string, unknown> = {};

    if (ambigRes.networkError || !isPlainObject(ambigRes.json)) {
      const classified = classifyHttpProbeFailure(ambigRes);
      ambigOutcomeKind = classified.outcomeKind;
      ambigDetails = {
        failureCategory: classified.category,
        retryable: classified.retryable,
        outcomeKind: classified.outcomeKind,
        error: classified.error,
        ...(classified.retryAfterSeconds !== null
          ? { retryAfterSeconds: classified.retryAfterSeconds }
          : {}),
      };
      ambigErrors.push(
        ambigRes.networkError
          ? `[${classified.label}] Network error: ${classified.message}`
          : `[${classified.label}] Invalid JSON response (status=${String(ambigRes.status)})`,
      );
    } else {
      const body = ambigRes.json;
      ambigOutcomeKind =
        typeof body.outcomeKind === 'string' ? body.outcomeKind : null;

      if (
        ambigOutcomeKind === 'provider-failure' ||
        ambigOutcomeKind === 'provider-unavailable' ||
        ambigOutcomeKind === 'pipeline-failure' ||
        (ambigRes.status !== 200 && ambigRes.status !== 400)
      ) {
        const classified = classifyHttpProbeFailure(ambigRes);
        ambigErrors.push(
          `[${classified.label}] Expected 200/400, received HTTP ${String(ambigRes.status)} (outcomeKind=${String(classified.outcomeKind)}, error=${String(classified.error ?? 'none')}, retryable=${String(classified.retryable)}${classified.retryAfterSeconds !== null ? `, retryAfterSeconds=${classified.retryAfterSeconds}` : ''}, message=${classified.message})`,
        );
        ambigDetails = {
          failureCategory: classified.category,
          retryable: classified.retryable,
          outcomeKind: ambigOutcomeKind,
          error: classified.error,
          pipelineInvoked: body.pipelineInvoked ?? null,
          ...(classified.retryAfterSeconds !== null
            ? { retryAfterSeconds: classified.retryAfterSeconds }
            : {}),
        };
      } else {
        const aiCheck = validateAiInterpretationBlock(body.aiInterpretation, expectedModel);
        ambigErrors.push(...aiCheck.errors);

        if (ambigRes.status === 200) {
          if (ambigOutcomeKind !== 'honest-abstention') {
            ambigErrors.push(
              `Expected outcomeKind === 'honest-abstention' for underspecified question, got ${String(ambigOutcomeKind)}`,
            );
          }
          if (body.isEmpiricalForecast !== false) {
            ambigErrors.push('Underspecified question must have isEmpiricalForecast === false');
          }
          if (body.probabilityDistribution !== null) {
            ambigErrors.push('Underspecified question must have probabilityDistribution === null');
          }
        } else if (ambigRes.status === 400) {
          if (
            ambigOutcomeKind !== 'invalid-question' ||
            body.error !== 'not_a_forecasting_question'
          ) {
            ambigErrors.push(
              `Expected invalid-question / not_a_forecasting_question on 400, got ${String(ambigOutcomeKind)} / ${String(body.error)}`,
            );
          }
        }

        ambigDetails = {
          outcomeKind: ambigOutcomeKind,
          pipelineInvoked: body.pipelineInvoked ?? null,
          missingComponents: body.missingComponents ?? null,
          aiInterpretation: aiCheck.summary,
          ...(ambigErrors.length > 0
            ? { failureCategory: 'contract-violation' as ProductionProbeFailureCategory }
            : {}),
        };
      }
    }
    if (ambigRes.leakedPatterns.length > 0) {
      ambigErrors.push(
        `Secret pattern detected: ${ambigRes.leakedPatterns.join(', ')}`,
      );
    }

    checks.push({
      id: 'real-gemini-incomplete-abstention',
      name: 'Real Gemini incomplete/ambiguous question fail-closed abstention check',
      status: ambigErrors.length === 0 ? 'passed' : 'failed',
      httpStatus: ambigRes.status,
      durationMs: ambigRes.durationMs,
      outcomeKind: ambigOutcomeKind,
      summary:
        ambigErrors.length === 0
          ? `Incomplete question handled cleanly without fabrication (outcomeKind=${String(ambigOutcomeKind)})`
          : ambigErrors.join('; '),
      details: ambigDetails,
    });
  }

  // ---------------------------------------------------------------------------
  // 8. Optional Non-Forecastable Gibberish Input via Real Gemini
  // ---------------------------------------------------------------------------
  if (!includeNonForecastableProbe) {
    checks.push({
      id: 'real-gemini-non-forecastable-rejection',
      name: 'Real Gemini non-forecastable input fail-closed rejection check',
      status: 'skipped',
      httpStatus: null,
      durationMs: 0,
      outcomeKind: null,
      summary: 'Skipped (--no-non-forecastable-probe / quota-safe default)',
      details: { quotaSafeDefault: true },
    });
  } else if (earlyGeminiAbortReason !== null) {
    checks.push({
      id: 'real-gemini-non-forecastable-rejection',
      name: 'Real Gemini non-forecastable input fail-closed rejection check',
      status: 'skipped',
      httpStatus: null,
      durationMs: 0,
      outcomeKind: null,
      summary: `Skipped remaining Gemini probes to preserve free-tier quota after ${earlyGeminiAbortReason}`,
      details: { abortedEarlyForQuota: true, reason: earlyGeminiAbortReason },
    });
  } else {
    await spaceBeforeNextGeminiProbe();
    const gibRes = await performHttpJsonRequest(
      fetchImpl,
      `${targetBaseUrl}/v1/forecasts`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          question: PRODUCTION_VERIFICATION_PROBES.nonForecastableGibberishQuestion,
        }),
      },
      forecastTimeoutMs,
    );
    recordOutcomeLeaks(gibRes);
    geminiProbeExecuted = true;
    earlyGeminiAbortReason ??= checkEarlyAbortCondition(gibRes);

    const gibErrors: string[] = [];
    let gibOutcomeKind: string | null = null;
    let gibDetails: Record<string, unknown> = {};

    if (gibRes.networkError || !isPlainObject(gibRes.json)) {
      const classified = classifyHttpProbeFailure(gibRes);
      gibOutcomeKind = classified.outcomeKind;
      gibDetails = {
        failureCategory: classified.category,
        retryable: classified.retryable,
        outcomeKind: classified.outcomeKind,
        error: classified.error,
        ...(classified.retryAfterSeconds !== null
          ? { retryAfterSeconds: classified.retryAfterSeconds }
          : {}),
      };
      gibErrors.push(
        gibRes.networkError
          ? `[${classified.label}] Network error: ${classified.message}`
          : `[${classified.label}] Invalid JSON response (status=${String(gibRes.status)})`,
      );
    } else {
      const body = gibRes.json;
      gibOutcomeKind =
        typeof body.outcomeKind === 'string' ? body.outcomeKind : null;

      if (
        gibOutcomeKind === 'provider-failure' ||
        gibOutcomeKind === 'provider-unavailable' ||
        gibOutcomeKind === 'pipeline-failure' ||
        (gibRes.status !== 200 && gibRes.status !== 400)
      ) {
        const classified = classifyHttpProbeFailure(gibRes);
        gibErrors.push(
          `[${classified.label}] Expected 200/400, received HTTP ${String(gibRes.status)} (outcomeKind=${String(classified.outcomeKind)}, error=${String(classified.error ?? 'none')}, retryable=${String(classified.retryable)}${classified.retryAfterSeconds !== null ? `, retryAfterSeconds=${classified.retryAfterSeconds}` : ''}, message=${classified.message})`,
        );
        gibDetails = {
          failureCategory: classified.category,
          retryable: classified.retryable,
          outcomeKind: gibOutcomeKind,
          error: classified.error,
          pipelineInvoked: body.pipelineInvoked ?? null,
          ...(classified.retryAfterSeconds !== null
            ? { retryAfterSeconds: classified.retryAfterSeconds }
            : {}),
        };
      } else {
        const aiCheck = validateAiInterpretationBlock(body.aiInterpretation, expectedModel);
        gibErrors.push(...aiCheck.errors);

        if (gibRes.status === 400) {
          if (
            gibOutcomeKind !== 'invalid-question' ||
            body.error !== 'not_a_forecasting_question' ||
            body.pipelineInvoked !== false
          ) {
            gibErrors.push(
              `Expected 400 invalid-question / not_a_forecasting_question / pipelineInvoked=false`,
            );
          }
        } else if (gibRes.status === 200) {
          if (
            gibOutcomeKind !== 'honest-abstention' ||
            body.isEmpiricalForecast !== false ||
            body.probabilityDistribution !== null
          ) {
            gibErrors.push(
              `Expected honest-abstention with null probabilityDistribution on 200, got ${String(gibOutcomeKind)}`,
            );
          }
        }

        gibDetails = {
          outcomeKind: gibOutcomeKind,
          error: body.error ?? null,
          pipelineInvoked: body.pipelineInvoked ?? null,
          aiInterpretation: aiCheck.summary,
          ...(gibErrors.length > 0
            ? { failureCategory: 'contract-violation' as ProductionProbeFailureCategory }
            : {}),
        };
      }
    }
    if (gibRes.leakedPatterns.length > 0) {
      gibErrors.push(
        `Secret pattern detected: ${gibRes.leakedPatterns.join(', ')}`,
      );
    }

    checks.push({
      id: 'real-gemini-non-forecastable-rejection',
      name: 'Real Gemini non-forecastable input fail-closed rejection check',
      status: gibErrors.length === 0 ? 'passed' : 'failed',
      httpStatus: gibRes.status,
      durationMs: gibRes.durationMs,
      outcomeKind: gibOutcomeKind,
      summary:
        gibErrors.length === 0
          ? `Non-forecastable input handled safely (status=${String(gibRes.status)}, outcomeKind=${String(gibOutcomeKind)})`
          : gibErrors.join('; '),
      details: gibDetails,
    });
  }

  // ---------------------------------------------------------------------------
  // 9. Post-Run Official Ledger Immutability Check
  // ---------------------------------------------------------------------------
  const ledgerAfterRes = await performHttpJsonRequest(
    fetchImpl,
    `${targetBaseUrl}/v1/predictions?includeDemo=false`,
    { method: 'GET', headers: { Accept: 'application/json' } },
    healthTimeoutMs,
  );
  recordOutcomeLeaks(ledgerAfterRes);

  const ledgerAfterParsed = parseOfficialLedgerSnapshot(ledgerAfterRes);
  const ledgerAfterErrors = [...ledgerAfterParsed.errors];
  let ledgerVerified = false;
  if (ledgerAfterParsed.snapshot !== null) {
    afterOfficialCount = ledgerAfterParsed.snapshot.officialCount;
    const afterIds = ledgerAfterParsed.snapshot.sortedOfficialIds;
    const sameIds =
      afterIds.length === baselineOfficialIds.length &&
      afterIds.every((id, i) => id === baselineOfficialIds[i]);
    ledgerMutated =
      baselineOfficialCount === null ||
      afterOfficialCount !== baselineOfficialCount ||
      !sameIds;
    ledgerVerified = true;
    if (ledgerMutated) {
      ledgerAfterErrors.push(
        `Official ledger changed during verification (before=${String(baselineOfficialCount)}, after=${String(afterOfficialCount)})`,
      );
    }
  }

  checks.push({
    id: 'ledger-immutability-post-run',
    name: 'GET /v1/predictions?includeDemo=false post-run zero-publication check',
    status: ledgerAfterErrors.length === 0 ? 'passed' : 'failed',
    httpStatus: ledgerAfterRes.status,
    durationMs: ledgerAfterRes.durationMs,
    outcomeKind: null,
    summary:
      ledgerAfterErrors.length === 0
        ? `Official ledger unchanged (${String(baselineOfficialCount)} -> ${String(afterOfficialCount)})`
        : ledgerAfterErrors.join('; '),
    details: {
      officialCountBefore: baselineOfficialCount,
      officialCountAfter: afterOfficialCount,
      mutated: ledgerMutated,
      ledgerVerified,
    },
  });

  // ---------------------------------------------------------------------------
  // 10. Explicit Record of Read-Only Limitation for Live Fault Injection
  // ---------------------------------------------------------------------------
  checks.push({
    id: 'provider-and-pipeline-fault-injection-boundary',
    name: 'Provider & scientific pipeline fault-injection boundary (live production read-only)',
    status: 'not-executed-read-only-prod',
    httpStatus: null,
    durationMs: 0,
    outcomeKind: null,
    summary:
      'Live production Render environment variables and internal executors are never modified; simulated 429/502/504 provider failures and 422/500 scientific pipeline failures are verified in local real-PostgreSQL HTTP integration tests.',
    details: {
      readOnlyProductionTarget: true,
    },
  });

  const finishedAt = nowFn();
  const durationMs = Math.max(0, Date.now() - startedMs);
  const hasFailures = checks.some((c) => c.status === 'failed');
  const passed = !hasFailures && secretLeaksDetected === 0 && ledgerVerified;
  const failureBreakdown = computeFailureBreakdown(checks);

  return Object.freeze({
    suiteVersion: '1.0.0',
    mode: 'real-http-production-verifier',
    mocksUsed: false,
    targetBaseUrl,
    startedAt,
    finishedAt,
    durationMs,
    passed,
    abortedAtPreflight: false,
    abortedBeforeForecastPosts: false,
    ledgerVerified,
    expectedModel,
    observedService,
    ledgerBaseline: {
      officialCountBefore: baselineOfficialCount,
      officialCountAfter: afterOfficialCount,
      mutated: ledgerMutated,
    },
    secretLeaksDetected,
    failureBreakdown,
    checks: Object.freeze(checks),
    limitations: Object.freeze([
      'Live production verification cannot force upstream Gemini HTTP 429/502/504 or scientific pipeline runtime faults without altering Render configuration; those error paths are verified in automated real-PostgreSQL local HTTP integration tests.',
      'Public POST /v1/forecasts enforces zero evidence fabrication: unless verified empirical data is present on the server, live documentary harvests from OpenAlex/Wikipedia/GDELT produce honest-abstention with validatedQuantitativeEvidenceCount=0.',
    ]),
  });
}

export function formatProductionVerificationReport(
  report: ForecastProductionVerificationReport,
): string {
  const ledgerLine =
    report.ledgerBaseline.mutated === null || !report.ledgerVerified
      ? 'NOT VERIFIED (ledger baseline or post-check failed; immutability could not be verified)'
      : `${String(report.ledgerBaseline.mutated)} (officialCount ${String(report.ledgerBaseline.officialCountBefore)} -> ${String(report.ledgerBaseline.officialCountAfter)})`;
  const preflightLine = report.abortedAtPreflight
    ? 'ABORTED before POST calls (/v1/health or /v1/forecasts/status failed; zero Gemini calls consumed)'
    : 'PASSED (/v1/health & /v1/forecasts/status ready)';
  const postGateLine = report.abortedAtPreflight
    ? 'ABORTED at preflight before POST/DELETE calls'
    : report.abortedBeforeForecastPosts
      ? 'ABORTED before POST/DELETE calls (initial ledger snapshot failed/inconsistent; ledger could not be verified)'
      : 'PASSED (preflight & initial ledger baseline verified)';
  const fb = report.failureBreakdown;
  const totalFailed =
    fb.transientProviderFailures +
    fb.permanentProviderFailures +
    fb.pipelineFailures +
    fb.clientNetworkOrTimeouts +
    fb.otherFailures;

  const lines: string[] = [
    `THE ORACLE — Production Forecast Integration Verification (v${report.suiteVersion})`,
    `Target:           ${report.targetBaseUrl}`,
    `Mocks used:       ${String(report.mocksUsed)}`,
    `Preflight gate:   ${preflightLine}`,
    `POST/DELETE gate: ${postGateLine}`,
    `Expected model:   ${report.expectedModel}`,
    `Observed model:   ${String(report.observedService.geminiModel)} (status=${String(report.observedService.geminiStatus)}, configured=${String(report.observedService.geminiConfigured)})`,
    `Pipeline:         ${String(report.observedService.scientificPipelineVersion)} (available=${String(report.observedService.scientificPipelineAvailable)})`,
    `Ledger verified:  ${String(report.ledgerVerified)}`,
    `Ledger mutated:   ${ledgerLine}`,
    `Secret leaks:     ${report.secretLeaksDetected}`,
    ...(totalFailed > 0
      ? [
          `Failures:         transientProvider=${fb.transientProviderFailures}, permanentProvider=${fb.permanentProviderFailures}, pipeline=${fb.pipelineFailures}, clientTimeoutOrNetwork=${fb.clientNetworkOrTimeouts}, other=${fb.otherFailures}`,
        ]
      : []),
    `Result:           ${report.passed ? 'PASSED' : 'FAILED'} (${report.durationMs} ms)`,
    '',
    'Checks:',
  ];

  for (const c of report.checks) {
    lines.push(
      `  [${c.status.toUpperCase()}] ${c.id} (http=${String(c.httpStatus)}, ${c.durationMs} ms): ${redactProviderSecrets(c.summary)}`,
    );
  }

  lines.push('', 'Limitations:');
  for (const lim of report.limitations) {
    lines.push(`  - ${lim}`);
  }

  return lines.join('\n');
}

export function parseProductionVerificationCliArgs(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>> = process.env,
): ParsedProductionCliArgs {
  let help = false;
  let json = false;
  let rawUrl =
    env.ORACLE_BASE_URL ??
    env.RENDER_SERVICE_URL ??
    env.ORACLE_PRODUCTION_URL ??
    '';
  let expectedModel =
    (env.GEMINI_MODEL ?? '').trim() || DEFAULT_EXPECTED_GEMINI_MODEL;
  let allowInsecureHttp = false;
  let includeSecondaryProbe = false;
  let includeNonForecastableProbe = false;
  let probeSpacingMs = DEFAULT_REMOTE_PROBE_SPACING_MS;
  let healthTimeoutMs = DEFAULT_HEALTH_TIMEOUT_MS;
  let forecastTimeoutMs = DEFAULT_FORECAST_TIMEOUT_MS;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--allow-insecure-http') {
      allowInsecureHttp = true;
    } else if (arg === '--include-extended-probes') {
      includeSecondaryProbe = true;
      includeNonForecastableProbe = true;
    } else if (arg === '--secondary-probe') {
      includeSecondaryProbe = true;
    } else if (arg === '--no-secondary-probe') {
      includeSecondaryProbe = false;
    } else if (arg === '--non-forecastable-probe') {
      includeNonForecastableProbe = true;
    } else if (arg === '--no-non-forecastable-probe') {
      includeNonForecastableProbe = false;
    } else if (arg === '--probe-spacing-ms') {
      const val = Number(argv[++i]);
      if (!Number.isFinite(val) || val < 0 || val > 60_000) {
        throw new Error('--probe-spacing-ms must be between 0 and 60000.');
      }
      probeSpacingMs = Math.trunc(val);
    } else if (arg === '--url' || arg === '--base-url') {
      const val = argv[++i];
      if (!val) {
        throw new Error(`${arg} requires a target URL value.`);
      }
      rawUrl = val;
    } else if (arg.startsWith('--url=')) {
      rawUrl = arg.slice('--url='.length);
    } else if (arg === '--expect-model') {
      const val = argv[++i];
      if (!val) {
        throw new Error('--expect-model requires a model identifier.');
      }
      expectedModel = val.trim();
    } else if (arg.startsWith('--expect-model=')) {
      expectedModel = arg.slice('--expect-model='.length).trim();
    } else if (arg === '--health-timeout-ms') {
      const val = Number(argv[++i]);
      if (!Number.isFinite(val) || val < 500 || val > 180_000) {
        throw new Error('--health-timeout-ms must be between 500 and 180000.');
      }
      healthTimeoutMs = Math.trunc(val);
    } else if (arg === '--forecast-timeout-ms') {
      const val = Number(argv[++i]);
      if (!Number.isFinite(val) || val < 1000 || val > 180_000) {
        throw new Error('--forecast-timeout-ms must be between 1000 and 180000.');
      }
      forecastTimeoutMs = Math.trunc(val);
    } else {
      throw new Error(`Unknown CLI argument '${arg}'. Pass --help for usage.`);
    }
  }

  return {
    help,
    json,
    baseUrl: rawUrl,
    expectedModel,
    allowInsecureHttp,
    includeSecondaryProbe,
    includeNonForecastableProbe,
    probeSpacingMs,
    healthTimeoutMs,
    forecastTimeoutMs,
  };
}

export async function runForecastProductionVerificationCli(
  argv: readonly string[] = process.argv.slice(2),
  env: Readonly<Record<string, string | undefined>> = process.env,
  io: {
    readonly stdout: (msg: string) => void;
    readonly stderr: (msg: string) => void;
  } = {
    stdout: (msg) => console.log(msg),
    stderr: (msg) => console.error(msg),
  },
): Promise<number> {
  let parsed: ParsedProductionCliArgs;
  try {
    parsed = parseProductionVerificationCliArgs(argv, env);
  } catch (err) {
    io.stderr(
      `[the-oracle:verify:prod] ${redactProviderSecrets(err instanceof Error ? err.message : String(err))}`,
    );
    return 2;
  }

  if (parsed.help) {
    io.stdout(
      [
        'Usage: npm run verify:forecast:prod -- --url https://<render-service-url> [options]',
        '',
        'Options:',
        '  --url <url>                  Live THE ORACLE base URL (or env ORACLE_BASE_URL / RENDER_SERVICE_URL)',
        `  --expect-model <model>       Expected Gemini model (default: ${DEFAULT_EXPECTED_GEMINI_MODEL})`,
        '  --health-timeout-ms <ms>     Health/status timeout ms (default: 60000, accommodates Render cold start)',
        '  --forecast-timeout-ms <ms>   POST /v1/forecasts timeout ms (default: 45000)',
        `  --probe-spacing-ms <ms>      Spacing ms between Gemini probes (default: ${DEFAULT_REMOTE_PROBE_SPACING_MS})`,
        '  --include-extended-probes    Run all 4 Gemini probes instead of the quota-safe 2-probe default',
        '  --secondary-probe            Include optional non-quantitative Gemini E2E probe',
        '  --no-secondary-probe         Skip optional non-quantitative Gemini E2E probe',
        '  --non-forecastable-probe     Include optional non-forecastable gibberish Gemini probe',
        '  --no-non-forecastable-probe  Skip optional non-forecastable gibberish Gemini probe',
        '  --allow-insecure-http        Allow http:// on non-localhost targets (unsafe; explicit opt-in)',
        '  --json                       Print structured JSON verification report',
        '  --help, -h                   Show this help text',
      ].join('\n'),
    );
    return 0;
  }

  if (!parsed.baseUrl.trim()) {
    io.stderr(
      '[the-oracle:verify:prod] Target URL missing: pass --url https://<render-service-url> or set ORACLE_BASE_URL.',
    );
    return 2;
  }

  try {
    const report = await verifyForecastProductionIntegration({
      baseUrl: parsed.baseUrl,
      expectedModel: parsed.expectedModel,
      allowInsecureHttp: parsed.allowInsecureHttp,
      includeSecondaryProbe: parsed.includeSecondaryProbe,
      includeNonForecastableProbe: parsed.includeNonForecastableProbe,
      probeSpacingMs: parsed.probeSpacingMs,
      stopOnRateLimitOrPermanentFailure: true,
      healthTimeoutMs: parsed.healthTimeoutMs,
      forecastTimeoutMs: parsed.forecastTimeoutMs,
    });

    if (parsed.json) {
      io.stdout(JSON.stringify(report, null, 2));
    } else {
      io.stdout(formatProductionVerificationReport(report));
    }
    return report.passed ? 0 : 1;
  } catch (err) {
    io.stderr(
      `[the-oracle:verify:prod] Verification aborted: ${redactProviderSecrets(err instanceof Error ? err.message : String(err))}`,
    );
    return 1;
  }
}

export function isForecastProdMainModule(
  metaUrl: string,
  argv1: string | undefined = process.argv[1],
): boolean {
  if (!argv1) return false;
  const resolvedArgv = resolve(argv1);
  if (
    !/^forecast-production-integration\.[cm]?[jt]s$/i.test(
      basename(resolvedArgv),
    )
  ) {
    return false;
  }
  const metaPath = fileURLToPath(metaUrl);
  if (
    !/^forecast-production-integration\.[cm]?[jt]s$/i.test(basename(metaPath))
  ) {
    return false;
  }
  try {
    return realpathSync(metaPath) === realpathSync(resolvedArgv);
  } catch {
    return metaPath === resolvedArgv;
  }
}

if (isForecastProdMainModule(import.meta.url)) {
  void runForecastProductionVerificationCli().then((code) => {
    process.exit(code);
  });
}
