/**
 * THE ORACLE — Server-Side Gemini Provider Adapter (`@google/genai`) (Stage 2B-2A)
 *
 * Implements `QuestionInterpreterProvider` using Google's official `@google/genai`
 * SDK strictly on the Node.js server runtime.
 *
 * Security & Epistemological Guarantees:
 *   1. Server-only credentials: reads `GEMINI_API_KEY` and `GEMINI_MODEL` solely
 *      from `process.env` (or test-injected options). Never exposes keys to
 *      browser bundles, logs, errors, or API responses.
 *   2. Safe startup without API key: when `GEMINI_API_KEY` is unset/empty,
 *      the provider initializes cleanly in `status: 'unconfigured'`, reports
 *      AI-assisted question interpretation unavailable, and fails closed on calls.
 *   3. Strictly bounded single-layer resilience: enforces both a global
 *      call budget (`timeoutMs <= 30_000`) and a per-attempt deadline
 *      (`attemptTimeoutMs <= timeoutMs`) via per-attempt `AbortSignal.timeout`
 *      + SDK `httpOptions.timeout`, plus bounded single-layer exponential
 *      backoff with jitter (`maxAttempts <= 3`, SDK internal retries explicitly
 *      set to `attempts: 1` so retries never multiply across layers).
 *   4. No autonomous tools / URL fetching / evidence fabrication: calls Gemini
 *      with NO tools (`googleSearch`, `urlContext`, `codeExecution` omitted) and
 *      structured JSON Schema (`QUESTION_INTERPRETATION_JSON_SCHEMA`) validated
 *      by `validateQuestionInterpretationPayload`.
 */

import {
  ApiError,
  GoogleGenAI,
  ThinkingLevel,
  type GenerateContentConfig,
  type GenerateContentParameters,
} from '@google/genai';
import {
  DEFAULT_GEMINI_COOLDOWN_FALLBACK_MS,
  DEFAULT_GEMINI_MAX_RPM,
  DEFAULT_GEMINI_MIN_INTERVAL_MS,
  DEFAULT_GEMINI_RATE_LIMIT_WINDOW_MS,
  InMemoryGeminiRateLimiter,
  MAX_GEMINI_COOLDOWN_MS,
  MAX_GEMINI_MAX_RPM,
  MAX_GEMINI_MIN_INTERVAL_MS,
  MAX_GEMINI_RATE_LIMIT_WINDOW_MS,
  MIN_GEMINI_MAX_RPM,
  MIN_GEMINI_RATE_LIMIT_WINDOW_MS,
  readGeminiRateLimitConfigFromEnv,
  type GeminiRateLimitAcquireResult,
  type GeminiRateLimiter,
} from './gemini-rate-limiter.ts';
import {
  QUESTION_INTERPRETATION_JSON_SCHEMA,
  QUESTION_INTERPRETATION_SYSTEM_INSTRUCTION,
  QuestionInterpretationError,
  buildQuestionInterpretationUserPrompt,
  validateQuestionInterpretationPayload,
  type QuestionInterpretationErrorCode,
  type QuestionInterpretationProviderMetadata,
  type QuestionInterpretationRequest,
  type QuestionInterpretationResult,
  type QuestionInterpreterProvider,
} from './question-interpreter.ts';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite' as const;
export const DEFAULT_GEMINI_TIMEOUT_MS = 28_000 as const;
export const DEFAULT_GEMINI_ATTEMPT_TIMEOUT_MS = 18_200 as const;
export const MIN_GEMINI_TIMEOUT_MS = 1_000 as const;
export const MAX_GEMINI_TIMEOUT_MS = 30_000 as const;
export const DEFAULT_GEMINI_MAX_ATTEMPTS = 2 as const;
export const MAX_GEMINI_MAX_ATTEMPTS = 3 as const;
export const DEFAULT_GEMINI_RETRY_INITIAL_DELAY_MS = 600 as const;
export const DEFAULT_GEMINI_RETRY_MAX_DELAY_MS = 3_000 as const;
export const DEFAULT_GEMINI_RETRY_EXP_BASE = 2 as const;
export const MIN_GEMINI_MAX_OUTPUT_TOKENS = 256 as const;
export const DEFAULT_GEMINI_MAX_OUTPUT_TOKENS = 8_192 as const;
export const MAX_GEMINI_MAX_OUTPUT_TOKENS = 65_536 as const;
export const MAX_GEMINI_RESPONSE_CHARS = 65_536 as const;

export type GeminiThinkingLevelSetting =
  | 'low'
  | 'medium'
  | 'high'
  | 'minimal'
  | 'default';

export const DEFAULT_GEMINI_THINKING_LEVEL: GeminiThinkingLevelSetting = 'low';

const VALID_THINKING_LEVEL_SETTINGS: ReadonlySet<string> = new Set([
  'low',
  'medium',
  'high',
  'minimal',
  'default',
]);

const VALID_MODEL_PATTERN = /^[a-zA-Z0-9._:/-]{3,128}$/;

const TRANSIENT_NETWORK_ERROR_CODES: ReadonlySet<string> = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'EPIPE',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ECONNABORTED',
  'UND_ERR_SOCKET',
  'UND_ERR_CLOSED',
]);

const TIMEOUT_ERROR_CODES: ReadonlySet<string> = new Set([
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
]);

const RETRYABLE_PROVIDER_ERROR_CODES: ReadonlySet<QuestionInterpretationErrorCode> =
  new Set([
    'provider_timeout',
    'provider_rate_limited',
    'provider_network_error',
    'provider_upstream_error',
  ]);

export interface GeminiGenerateContentResultLike {
  readonly text?: string;
  readonly candidates?: ReadonlyArray<{
    readonly finishReason?: string;
  }>;
  readonly promptFeedback?: {
    readonly blockReason?: string;
    readonly blockReasonMessage?: string;
  };
  readonly usageMetadata?: {
    readonly promptTokenCount?: number;
    readonly candidatesTokenCount?: number;
    readonly thoughtsTokenCount?: number;
    readonly totalTokenCount?: number;
  };
}

export interface GeminiModelsClientLike {
  generateContent(
    params: GenerateContentParameters,
  ): Promise<GeminiGenerateContentResultLike>;
}

export interface GeminiClientLike {
  readonly models: GeminiModelsClientLike;
}

export interface GeminiProviderConfig {
  readonly apiKey: string;
  readonly model: string;
  readonly timeoutMs: number;
  readonly attemptTimeoutMs: number;
  readonly maxAttempts: number;
  readonly maxOutputTokens: number;
  readonly thinkingLevel: GeminiThinkingLevelSetting;
  readonly maxRpm: number;
  readonly minIntervalMs: number;
  readonly rateLimitWindowMs: number;
}

export interface GeminiQuestionInterpreterOptions {
  readonly apiKey?: string;
  readonly model?: string;
  readonly timeoutMs?: number;
  readonly attemptTimeoutMs?: number;
  readonly maxAttempts?: number;
  readonly maxOutputTokens?: number;
  readonly thinkingLevel?: GeminiThinkingLevelSetting;
  readonly maxRpm?: number;
  readonly minIntervalMs?: number;
  readonly rateLimitWindowMs?: number;
  readonly rateLimiter?: GeminiRateLimiter;
  readonly retryInitialDelayMs?: number;
  readonly retryMaxDelayMs?: number;
  readonly client?: GeminiClientLike;
  readonly createClient?: (config: GeminiProviderConfig) => GeminiClientLike;
  readonly now?: () => string;
  readonly nowMs?: () => number;
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly random?: () => number;
}

function clampInt(
  raw: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  if (raw === undefined || raw === null || raw === '') {
    return fallback;
  }
  const num = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isFinite(num)) {
    return fallback;
  }
  const intVal = Math.trunc(num);
  return Math.max(min, Math.min(max, intVal));
}

function resolveAttemptTimeoutMs(
  timeoutMs: number,
  maxAttempts: number,
  rawAttemptTimeout: unknown,
): number {
  const ratio =
    maxAttempts <= 1 ? 1.0 : maxAttempts === 2 ? 0.65 : 0.45;
  const defaultPerAttempt = Math.max(
    MIN_GEMINI_TIMEOUT_MS,
    Math.min(timeoutMs, Math.round(timeoutMs * ratio)),
  );
  return clampInt(
    rawAttemptTimeout,
    defaultPerAttempt,
    MIN_GEMINI_TIMEOUT_MS,
    timeoutMs,
  );
}

function stripModelsPrefix(model: string): string {
  return model.replace(/^models\//i, '').trim();
}

export function supportsGeminiThinkingLevel(model: string): boolean {
  const bare = stripModelsPrefix(model);
  return /^gemini-(?:[3-9]|\d{2,})(?:[._-]|$)/i.test(bare);
}

export function isGemini38FlashModel(model: string): boolean {
  const bare = stripModelsPrefix(model);
  return /^gemini-3\.8(?:[._-]|$)/i.test(bare);
}

export function isGeminiDeprecatedSamplingModel(model: string): boolean {
  const bare = stripModelsPrefix(model);
  return /^gemini-(?:3\.5-flash-lite|3\.[6-9]|3\.\d{2,}|[4-9]|\d{2,})(?:[._-]|$)/i.test(bare);
}

export function normalizeGeminiThinkingLevel(
  rawThinkingLevel: string | undefined,
  model: string,
): GeminiThinkingLevelSetting {
  const trimmed = (rawThinkingLevel ?? '').trim().toLowerCase();
  if (!trimmed) {
    return supportsGeminiThinkingLevel(model)
      ? DEFAULT_GEMINI_THINKING_LEVEL
      : 'default';
  }
  if (!VALID_THINKING_LEVEL_SETTINGS.has(trimmed)) {
    throw new RangeError(
      `Invalid GEMINI_THINKING_LEVEL value '${trimmed}': expected one of [low, medium, high, minimal, default].`,
    );
  }
  const setting = trimmed as GeminiThinkingLevelSetting;
  if (setting === 'minimal' && isGemini38FlashModel(model)) {
    throw new RangeError(
      `Invalid GEMINI_THINKING_LEVEL='minimal' for model '${model}': gemini-3.8-flash supports only 'low', 'medium', 'high', or 'default'.`,
    );
  }
  return setting;
}

function toSdkThinkingLevel(
  setting: GeminiThinkingLevelSetting,
): ThinkingLevel | undefined {
  switch (setting) {
    case 'low':
      return ThinkingLevel.LOW;
    case 'medium':
      return ThinkingLevel.MEDIUM;
    case 'high':
      return ThinkingLevel.HIGH;
    case 'minimal':
      return ThinkingLevel.MINIMAL;
    case 'default':
    default:
      return undefined;
  }
}

export function normalizeGeminiModelName(
  rawModel: string | undefined,
  fallback: string = DEFAULT_GEMINI_MODEL,
): string {
  const trimmed = (rawModel ?? '').trim();
  if (!trimmed) {
    return fallback;
  }
  if (!VALID_MODEL_PATTERN.test(trimmed)) {
    throw new RangeError(
      'Invalid GEMINI_MODEL value: expected alphanumeric/dash/dot/slash model identifier (3-128 chars).',
    );
  }
  return trimmed;
}

/**
 * Scrubs API keys, bearer tokens, query-string keys, and database credentials
 * so provider failures can never leak secrets to logs, errors, or HTTP responses.
 */
export function redactProviderSecrets(
  input: string,
  extraSecret?: string,
): string {
  let out = input;
  if (extraSecret && extraSecret.length >= 6) {
    out = out.split(extraSecret).join('[REDACTED]');
  }
  return out
    .replace(/AIza[0-9A-Za-z_-]{16,}/g, '[REDACTED_GEMINI_KEY]')
    .replace(/([?&](?:key|api_key|apiKey)=)[^&\s'"]+/gi, '$1[REDACTED]')
    .replace(/(x-goog-api-key[:=]\s*)[^\s,;'"}\]]+/gi, '$1[REDACTED]')
    .replace(/(Authorization:\s*Bearer\s+)[^\s,;'"}\]]+/gi, '$1[REDACTED]')
    .replace(/postgres(?:ql)?:\/\/[^\s'")]+/gi, 'postgresql://[REDACTED]');
}

export function readGeminiConfigFromEnv(
  env: Readonly<Record<string, string | undefined>> = process.env,
): GeminiProviderConfig {
  const apiKey = (env.GEMINI_API_KEY ?? '').trim();
  const model = normalizeGeminiModelName(env.GEMINI_MODEL, DEFAULT_GEMINI_MODEL);
  const timeoutMs = clampInt(
    env.GEMINI_TIMEOUT_MS,
    DEFAULT_GEMINI_TIMEOUT_MS,
    MIN_GEMINI_TIMEOUT_MS,
    MAX_GEMINI_TIMEOUT_MS,
  );
  const maxAttempts = clampInt(
    env.GEMINI_MAX_ATTEMPTS,
    DEFAULT_GEMINI_MAX_ATTEMPTS,
    1,
    MAX_GEMINI_MAX_ATTEMPTS,
  );
  const attemptTimeoutMs = resolveAttemptTimeoutMs(
    timeoutMs,
    maxAttempts,
    env.GEMINI_ATTEMPT_TIMEOUT_MS,
  );
  const maxOutputTokens = clampInt(
    env.GEMINI_MAX_OUTPUT_TOKENS,
    DEFAULT_GEMINI_MAX_OUTPUT_TOKENS,
    MIN_GEMINI_MAX_OUTPUT_TOKENS,
    MAX_GEMINI_MAX_OUTPUT_TOKENS,
  );
  const thinkingLevel = normalizeGeminiThinkingLevel(
    env.GEMINI_THINKING_LEVEL,
    model,
  );
  const rateLimitCfg = readGeminiRateLimitConfigFromEnv(env);
  return Object.freeze({
    apiKey,
    model,
    timeoutMs,
    attemptTimeoutMs,
    maxAttempts,
    maxOutputTokens,
    thinkingLevel,
    maxRpm: rateLimitCfg.maxRpm,
    minIntervalMs: rateLimitCfg.minIntervalMs,
    rateLimitWindowMs: rateLimitCfg.windowMs,
  });
}

function defaultCreateGeminiClient(config: GeminiProviderConfig): GeminiClientLike {
  return new GoogleGenAI({
    apiKey: config.apiKey,
    httpOptions: {
      timeout: config.attemptTimeoutMs,
      // Single-layer retry ownership lives strictly in GeminiQuestionInterpreter
      // so SDK retries and application retries can never multiply across layers.
      retryOptions: {
        attempts: 1,
      },
    },
  });
}

function createSignalAbortError(signal: AbortSignal): Error {
  const reason: unknown = signal.reason;
  if (reason instanceof Error) {
    return reason;
  }
  const err = new Error(
    typeof reason === 'string' && reason.length > 0
      ? reason
      : 'The operation was aborted due to timeout',
  );
  err.name = 'AbortError';
  return err;
}

async function raceWithAbortSignal<T>(
  promise: Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  if (signal.aborted) {
    // Always observe rejections from the underlying call so an already-rejected
    // or synchronously-aborted promise never triggers unhandledRejection.
    void promise.catch(() => {});
    throw createSignalAbortError(signal);
  }
  return new Promise<T>((resolvePromise, rejectPromise) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      void promise.catch(() => {});
      rejectPromise(createSignalAbortError(signal));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        if (settled) return;
        settled = true;
        resolvePromise(value);
      },
      (err: unknown) => {
        signal.removeEventListener('abort', onAbort);
        if (settled) return;
        settled = true;
        rejectPromise(err);
      },
    );
  });
}

function defaultAbortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createSignalAbortError(signal));
  }
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise<void>((resolvePromise, rejectPromise) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      signal?.removeEventListener('abort', onAbort);
      rejectPromise(createSignalAbortError(signal!));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolvePromise();
    }, ms);
    if (typeof timer === 'object' && typeof timer.unref === 'function') {
      timer.unref();
    }
  });
}

function isModelUnavailableMessage(message: string): boolean {
  return (
    /model[^\n]*(?:not\s+found|deprecated|does\s+not\s+exist|not\s+supported|unsupported|permanently\s+unavailable)|(?:unsupported|unknown)\s+model|response_?(?:json_?)?schema[^\n]*(?:not\s+supported|unsupported)|structured\s+output[^\n]*(?:not\s+supported|unsupported)/i.test(
      message,
    )
  );
}

interface CollectedErrorDiagnostics {
  readonly names: ReadonlySet<string>;
  readonly codes: ReadonlySet<string>;
  readonly combinedSafeMessage: string;
}

function collectErrorDiagnostics(
  err: unknown,
  secretKey: string,
): CollectedErrorDiagnostics {
  const names = new Set<string>();
  const codes = new Set<string>();
  const fragments: string[] = [];
  const visited = new Set<unknown>();

  const visit = (node: unknown, depth: number): void => {
    if (node === null || node === undefined || depth > 5 || visited.has(node)) {
      return;
    }
    visited.add(node);

    if (typeof node === 'object') {
      const obj = node as {
        name?: unknown;
        code?: unknown;
        message?: unknown;
        cause?: unknown;
        errors?: unknown;
      };
      if (typeof obj.name === 'string' && obj.name.trim()) {
        names.add(obj.name.trim());
      }
      if (typeof obj.code === 'string' && obj.code.trim()) {
        const codeUpper = obj.code.trim().toUpperCase();
        codes.add(codeUpper);
      }
      if (typeof obj.message === 'string' && obj.message.trim()) {
        const safePart = redactProviderSecrets(obj.message.trim(), secretKey);
        if (!fragments.includes(safePart)) {
          fragments.push(safePart);
        }
      }
      if (obj.cause !== undefined) {
        visit(obj.cause, depth + 1);
      }
      if (Array.isArray(obj.errors)) {
        for (const inner of obj.errors.slice(0, 4)) {
          visit(inner, depth + 1);
        }
      }
      return;
    }

    const strVal = redactProviderSecrets(String(node), secretKey).trim();
    if (strVal && !fragments.includes(strVal)) {
      fragments.push(strVal);
    }
  };

  visit(err, 0);
  const codePrefix = codes.size > 0 ? `[${[...codes].join(', ')}] ` : '';
  return {
    names,
    codes,
    combinedSafeMessage: `${codePrefix}${fragments.join(' <- ')}`.trim(),
  };
}

function extractRetryAfterMs(err: unknown, nowMs: number = Date.now()): number | null {
  if (!err || typeof err !== 'object') {
    return null;
  }
  const maybeHeaders = (err as { headers?: unknown; response?: { headers?: unknown } })
    .headers ?? (err as { response?: { headers?: unknown } }).response?.headers;
  let rawRetryAfter: string | null = null;
  if (maybeHeaders && typeof (maybeHeaders as { get?: unknown }).get === 'function') {
    rawRetryAfter = (maybeHeaders as { get: (name: string) => string | null }).get(
      'retry-after',
    );
  } else if (maybeHeaders && typeof maybeHeaders === 'object') {
    for (const [k, v] of Object.entries(maybeHeaders as Record<string, unknown>)) {
      if (k.toLowerCase() === 'retry-after' && typeof v === 'string') {
        rawRetryAfter = v;
        break;
      }
    }
  }
  if (rawRetryAfter) {
    const numericSec = Number(rawRetryAfter.trim());
    if (Number.isFinite(numericSec) && numericSec > 0) {
      return Math.round(numericSec * 1_000);
    }
    const targetMs = Date.parse(rawRetryAfter);
    if (Number.isFinite(targetMs)) {
      const delta = targetMs - nowMs;
      return delta > 0 ? delta : null;
    }
  }
  const msg = err instanceof Error ? err.message : '';
  const match = /\\?"retryDelay\\?"\s*:\s*\\?"(\d+(?:\.\d+)?)s\\?"/i.exec(msg);
  if (match) {
    const sec = Number(match[1]);
    if (Number.isFinite(sec) && sec > 0) {
      return Math.round(sec * 1_000);
    }
  }
  return null;
}

function extractApiHttpStatus(err: unknown): number | null {
  if (err instanceof ApiError && Number.isInteger(err.status)) {
    return err.status;
  }
  if (err && typeof err === 'object') {
    const status = (err as { status?: unknown }).status;
    if (typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599) {
      return status;
    }
    const statusCode = (err as { statusCode?: unknown }).statusCode;
    if (
      typeof statusCode === 'number' &&
      Number.isInteger(statusCode) &&
      statusCode >= 100 &&
      statusCode <= 599
    ) {
      return statusCode;
    }
  }
  return null;
}

function mapProviderFailure(
  err: unknown,
  providerId: string,
  secretKey: string,
  configuredModel: string,
  meta?: {
    readonly attempt?: number;
    readonly maxAttempts?: number;
    readonly callerAborted?: boolean;
    readonly nowMs?: number;
  },
): QuestionInterpretationError {
  if (err instanceof QuestionInterpretationError) {
    return err;
  }

  const diag = collectErrorDiagnostics(err, secretKey);
  const safeMsg = diag.combinedSafeMessage || redactProviderSecrets(String(err), secretKey);
  const attemptNote =
    meta?.attempt !== undefined && meta?.maxAttempts !== undefined
      ? `attempts=${meta.attempt}/${meta.maxAttempts}`
      : null;
  const withAttempt = (details: string[]): string[] =>
    attemptNote ? [...details, attemptNote] : details;

  if (meta?.callerAborted) {
    return new QuestionInterpretationError({
      code: 'provider_timeout',
      providerId,
      message: 'Gemini question interpretation request was aborted by caller.',
      retryable: false,
      httpStatus: 504,
      details: withAttempt([safeMsg || 'caller_aborted']),
    });
  }

  const hasTimeoutCode = [...diag.codes].some((c) => TIMEOUT_ERROR_CODES.has(c));
  const hasNetworkCode = [...diag.codes].some((c) =>
    TRANSIENT_NETWORK_ERROR_CODES.has(c),
  );
  const apiStatus = extractApiHttpStatus(err);

  if (
    apiStatus === null &&
    (diag.names.has('AbortError') || diag.names.has('TimeoutError') || hasTimeoutCode)
  ) {
    return new QuestionInterpretationError({
      code: 'provider_timeout',
      providerId,
      message: 'Gemini question interpretation request timed out.',
      retryable: true,
      httpStatus: 504,
      details: withAttempt([safeMsg || 'Request timed out']),
    });
  }

  if (apiStatus !== null) {
    if (apiStatus === 408 || apiStatus === 504) {
      return new QuestionInterpretationError({
        code: 'provider_timeout',
        providerId,
        message: 'Gemini upstream request timed out.',
        retryable: true,
        httpStatus: 504,
        details: withAttempt([`HTTP ${apiStatus}: ${safeMsg}`]),
      });
    }
    if (apiStatus === 429) {
      const retryAfterMs = extractRetryAfterMs(err, meta?.nowMs);
      return new QuestionInterpretationError({
        code: 'provider_rate_limited',
        providerId,
        message: 'Gemini rate limit or quota exceeded.',
        retryable: true,
        httpStatus: 429,
        ...(retryAfterMs !== null ? { retryAfterMs } : {}),
        details: withAttempt([`HTTP 429: ${safeMsg}`]),
      });
    }
    if (apiStatus === 401 || apiStatus === 403) {
      return new QuestionInterpretationError({
        code: 'provider_auth_error',
        providerId,
        message:
          'Upstream Gemini provider rejected server credentials or permissions.',
        retryable: false,
        httpStatus: 502,
        details: withAttempt([`HTTP ${apiStatus}`]),
      });
    }
    if (
      apiStatus === 404 ||
      apiStatus === 410 ||
      (apiStatus === 400 && isModelUnavailableMessage(safeMsg))
    ) {
      return new QuestionInterpretationError({
        code: 'provider_model_unavailable',
        providerId,
        message: `Configured Gemini model '${configuredModel}' is unavailable or does not support generateContent structured JSON schema output (HTTP ${apiStatus}); no fallback model was used.`,
        retryable: false,
        httpStatus: 502,
        details: withAttempt([`model=${configuredModel}`, `HTTP ${apiStatus}: ${safeMsg}`]),
      });
    }
    if (apiStatus === 400) {
      return new QuestionInterpretationError({
        code: 'provider_upstream_error',
        providerId,
        message: 'Gemini rejected upstream request parameters (HTTP 400).',
        retryable: false,
        httpStatus: 502,
        details: withAttempt([`HTTP 400: ${safeMsg}`]),
      });
    }
    if (apiStatus === 503) {
      return new QuestionInterpretationError({
        code: 'provider_upstream_error',
        providerId,
        message: 'Gemini upstream service temporarily unavailable (HTTP 503).',
        retryable: true,
        httpStatus: 503,
        details: withAttempt([`HTTP 503: ${safeMsg}`]),
      });
    }
    return new QuestionInterpretationError({
      code: 'provider_upstream_error',
      providerId,
      message: `Gemini upstream error (HTTP ${apiStatus}).`,
      retryable: apiStatus >= 500,
      httpStatus: 502,
      details: withAttempt([`HTTP ${apiStatus}: ${safeMsg}`]),
    });
  }

  if (isModelUnavailableMessage(safeMsg)) {
    return new QuestionInterpretationError({
      code: 'provider_model_unavailable',
      providerId,
      message: `Configured Gemini model '${configuredModel}' is unavailable or unsupported; no fallback model was used.`,
      retryable: false,
      httpStatus: 502,
      details: withAttempt([`model=${configuredModel}`, safeMsg]),
    });
  }

  if (/resource_exhausted|quota|rate limit/i.test(safeMsg)) {
    return new QuestionInterpretationError({
      code: 'provider_rate_limited',
      providerId,
      message: 'Gemini rate limit or quota exceeded.',
      retryable: true,
      httpStatus: 429,
      details: withAttempt([safeMsg]),
    });
  }

  if (/api[ _-]?key|unauthenticated|permission[ _-]?denied/i.test(safeMsg)) {
    return new QuestionInterpretationError({
      code: 'provider_auth_error',
      providerId,
      message: 'Upstream Gemini authentication failed.',
      retryable: false,
      httpStatus: 502,
      details: withAttempt(['Upstream authentication/permission rejection.']),
    });
  }

  if (
    hasNetworkCode ||
    /econnreset|econnrefused|enotfound|etimedout|eai_again|epipe|ehostunreach|enetunreach|network|fetch failed|socket/i.test(
      safeMsg,
    )
  ) {
    return new QuestionInterpretationError({
      code: 'provider_network_error',
      providerId,
      message: 'Network error while communicating with Gemini API.',
      retryable: true,
      httpStatus: 502,
      details: withAttempt([safeMsg]),
    });
  }

  if (/timed?\s*out|timeout|aborted/i.test(safeMsg)) {
    return new QuestionInterpretationError({
      code: 'provider_timeout',
      providerId,
      message: 'Gemini question interpretation request timed out.',
      retryable: true,
      httpStatus: 504,
      details: withAttempt([safeMsg]),
    });
  }

  return new QuestionInterpretationError({
    code: 'provider_upstream_error',
    providerId,
    message: `Gemini request failed: ${safeMsg}`,
    retryable: false,
    httpStatus: 502,
    details: withAttempt([safeMsg]),
  });
}

function isTransientRetryableFailure(
  mapped: QuestionInterpretationError,
  callerAborted: boolean,
): boolean {
  if (callerAborted || !mapped.retryable) {
    return false;
  }
  return RETRYABLE_PROVIDER_ERROR_CODES.has(mapped.code);
}

function mapRateLimitRejectionToError(
  slot: Extract<GeminiRateLimitAcquireResult, { readonly granted: false }>,
  providerId: string,
  attemptsSoFar: number,
  maxAttempts: number,
): QuestionInterpretationError {
  const retryAfterMs = Math.max(1_000, slot.retryAfterMs);
  const retryAfterSec = Math.ceil(retryAfterMs / 1_000);
  const message =
    slot.reason === 'upstream_cooldown_active'
      ? `Gemini upstream Retry-After cooldown is active (${retryAfterSec}s remaining); request aborted without aggressive retry.`
      : slot.reason === 'rpm_window_exhausted'
        ? `Global Gemini rate limit (${slot.maxRpm} RPM) reached (${slot.activeInWindow}/${slot.maxRpm} active requests in window); retry after ${retryAfterSec}s.`
        : `Global Gemini pacing (${slot.maxRpm} RPM) delay exceeds remaining request budget; retry after ${retryAfterSec}s.`;
  return new QuestionInterpretationError({
    code: 'provider_rate_limited',
    providerId,
    message,
    retryable: true,
    httpStatus: 429,
    retryAfterMs,
    details: [
      `rateLimiter=${slot.backend}`,
      `reason=${slot.reason}`,
      `maxRpm=${slot.maxRpm}`,
      `activeInWindow=${slot.activeInWindow}`,
      `retryAfterMs=${retryAfterMs}`,
      `attempts=${attemptsSoFar}/${maxAttempts}`,
    ],
  });
}

export class GeminiQuestionInterpreter implements QuestionInterpreterProvider {
  readonly providerId = 'gemini' as const;
  private readonly config: GeminiProviderConfig;
  private readonly retryInitialDelayMs: number;
  private readonly retryMaxDelayMs: number;
  private readonly injectedClient: GeminiClientLike | undefined;
  private readonly createClientFn: (config: GeminiProviderConfig) => GeminiClientLike;
  private readonly nowFn: () => string;
  private readonly nowMsFn: () => number;
  private readonly sleepFn: (ms: number, signal?: AbortSignal) => Promise<void>;
  private readonly randomFn: () => number;
  private readonly rateLimiter: GeminiRateLimiter;
  private cachedClient: GeminiClientLike | null = null;

  constructor(options: GeminiQuestionInterpreterOptions = {}) {
    const apiKey = (options.apiKey ?? '').trim();
    const model = normalizeGeminiModelName(options.model, DEFAULT_GEMINI_MODEL);
    const timeoutMs = clampInt(
      options.timeoutMs,
      DEFAULT_GEMINI_TIMEOUT_MS,
      MIN_GEMINI_TIMEOUT_MS,
      MAX_GEMINI_TIMEOUT_MS,
    );
    const maxAttempts = clampInt(
      options.maxAttempts,
      DEFAULT_GEMINI_MAX_ATTEMPTS,
      1,
      MAX_GEMINI_MAX_ATTEMPTS,
    );
    const attemptTimeoutMs = resolveAttemptTimeoutMs(
      timeoutMs,
      maxAttempts,
      options.attemptTimeoutMs,
    );
    const maxOutputTokens = clampInt(
      options.maxOutputTokens,
      DEFAULT_GEMINI_MAX_OUTPUT_TOKENS,
      MIN_GEMINI_MAX_OUTPUT_TOKENS,
      MAX_GEMINI_MAX_OUTPUT_TOKENS,
    );
    const thinkingLevel = normalizeGeminiThinkingLevel(
      options.thinkingLevel,
      model,
    );
    const retryInitialDelayMs = clampInt(
      options.retryInitialDelayMs,
      DEFAULT_GEMINI_RETRY_INITIAL_DELAY_MS,
      0,
      10_000,
    );
    const retryMaxDelayMs = clampInt(
      options.retryMaxDelayMs,
      Math.max(retryInitialDelayMs, DEFAULT_GEMINI_RETRY_MAX_DELAY_MS),
      retryInitialDelayMs,
      15_000,
    );

    const maxRpm = clampInt(
      options.maxRpm ?? options.rateLimiter?.maxRpm,
      DEFAULT_GEMINI_MAX_RPM,
      MIN_GEMINI_MAX_RPM,
      MAX_GEMINI_MAX_RPM,
    );
    const minIntervalMs = clampInt(
      options.minIntervalMs ?? options.rateLimiter?.minIntervalMs,
      DEFAULT_GEMINI_MIN_INTERVAL_MS,
      0,
      MAX_GEMINI_MIN_INTERVAL_MS,
    );
    const rateLimitWindowMs = clampInt(
      options.rateLimitWindowMs ?? options.rateLimiter?.windowMs,
      DEFAULT_GEMINI_RATE_LIMIT_WINDOW_MS,
      MIN_GEMINI_RATE_LIMIT_WINDOW_MS,
      MAX_GEMINI_RATE_LIMIT_WINDOW_MS,
    );

    this.config = Object.freeze({
      apiKey,
      model,
      timeoutMs,
      attemptTimeoutMs,
      maxAttempts,
      maxOutputTokens,
      thinkingLevel,
      maxRpm,
      minIntervalMs,
      rateLimitWindowMs,
    });
    this.retryInitialDelayMs = retryInitialDelayMs;
    this.retryMaxDelayMs = retryMaxDelayMs;
    this.injectedClient = options.client;
    this.createClientFn = options.createClient ?? defaultCreateGeminiClient;
    this.nowFn =
      options.now ?? (() => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'));
    this.nowMsFn = options.nowMs ?? (() => Date.now());
    this.sleepFn = options.sleep ?? defaultAbortableSleep;
    this.randomFn = options.random ?? Math.random;
    this.rateLimiter =
      options.rateLimiter ??
      new InMemoryGeminiRateLimiter({
        maxRpm,
        minIntervalMs,
        windowMs: rateLimitWindowMs,
        nowMs: this.nowMsFn,
        sleep: this.sleepFn,
        random: this.randomFn,
      });
  }

  get model(): string | null {
    return this.isConfigured() ? this.config.model : null;
  }

  isConfigured(): boolean {
    return this.injectedClient !== undefined || this.config.apiKey.length > 0;
  }

  getStatus(): QuestionInterpretationProviderMetadata {
    const configured = this.isConfigured();
    if (!configured) {
      return Object.freeze({
        providerId: this.providerId,
        model: null,
        configured: false,
        status: 'unconfigured',
        reason:
          'GEMINI_API_KEY is not configured on the server; AI-assisted question interpretation is unavailable.',
      });
    }
    return Object.freeze({
      providerId: this.providerId,
      model: this.config.model,
      configured: true,
      status: 'ready',
      rateLimit: Object.freeze({
        maxRpm: this.rateLimiter.maxRpm,
        minIntervalMs: this.rateLimiter.minIntervalMs,
        windowMs: this.rateLimiter.windowMs,
        backend: this.rateLimiter.backend,
      }),
    });
  }

  private resolveClient(): GeminiClientLike {
    if (this.injectedClient) {
      return this.injectedClient;
    }
    if (!this.config.apiKey) {
      throw new QuestionInterpretationError({
        code: 'provider_unconfigured',
        providerId: this.providerId,
        message:
          'AI-assisted forecasting is unavailable because GEMINI_API_KEY is not configured on the server.',
        retryable: false,
        httpStatus: 503,
      });
    }
    if (!this.cachedClient) {
      this.cachedClient = this.createClientFn(this.config);
    }
    return this.cachedClient;
  }

  private computeRetryDelayMs(attempt: number): number {
    const expCap = Math.min(
      this.retryMaxDelayMs,
      Math.round(
        this.retryInitialDelayMs *
          Math.pow(DEFAULT_GEMINI_RETRY_EXP_BASE, Math.max(0, attempt - 1)),
      ),
    );
    const rand = Math.max(0, Math.min(1, this.randomFn()));
    return expCap <= 0 ? 0 : Math.round(expCap * (0.5 + 0.5 * rand));
  }

  async interpretQuestion(
    request: QuestionInterpretationRequest,
  ): Promise<QuestionInterpretationResult> {
    if (!this.isConfigured()) {
      throw new QuestionInterpretationError({
        code: 'provider_unconfigured',
        providerId: this.providerId,
        message:
          'AI-assisted forecasting is unavailable because GEMINI_API_KEY is not configured on the server.',
        retryable: false,
        httpStatus: 503,
      });
    }

    const trimmedQuestion = request.question.trim();
    if (trimmedQuestion.length < 3 || trimmedQuestion.length > 1000) {
      throw new QuestionInterpretationError({
        code: 'invalid_request',
        providerId: this.providerId,
        message: 'Question must be between 3 and 1000 characters.',
        retryable: false,
        httpStatus: 400,
      });
    }

    if (request.signal?.aborted) {
      throw mapProviderFailure(
        createSignalAbortError(request.signal),
        this.providerId,
        this.config.apiKey,
        this.config.model,
        {
          attempt: 0,
          maxAttempts: this.config.maxAttempts,
          callerAborted: true,
          nowMs: this.nowMsFn(),
        },
      );
    }

    const client = this.resolveClient();
    const startedMs = this.nowMsFn();
    const totalDeadlineMs = startedMs + this.config.timeoutMs;
    const minAttemptWindowMs = Math.min(
      250,
      Math.max(1, Math.floor(this.config.timeoutMs * 0.1)),
    );

    let rawResponse: GeminiGenerateContentResultLike | undefined;
    let currentMaxOutputTokens = this.config.maxOutputTokens;
    let currentThinkingLevel: GeminiThinkingLevelSetting = this.config.thinkingLevel;
    let maxTokensEscalated = false;
    let lastTransientError: QuestionInterpretationError | null = null;

    for (let attempt = 1; attempt <= this.config.maxAttempts; attempt++) {
      const remainingBeforeLimiterMs = totalDeadlineMs - this.nowMsFn();
      if (remainingBeforeLimiterMs <= 0) {
        if (lastTransientError && lastTransientError.code !== 'provider_rate_limited') {
          throw lastTransientError;
        }
        throw new QuestionInterpretationError({
          code: 'provider_timeout',
          providerId: this.providerId,
          message: `Gemini question interpretation exceeded total timeout budget (${this.config.timeoutMs} ms).`,
          retryable: true,
          httpStatus: 504,
          details: [
            `timeoutMs=${this.config.timeoutMs}`,
            `attempts=${attempt - 1}/${this.config.maxAttempts}`,
          ],
        });
      }

      const maxWaitMs = Math.max(0, remainingBeforeLimiterMs - minAttemptWindowMs);
      const slot = await this.rateLimiter.acquireSlot({
        maxWaitMs,
        signal: request.signal,
        failFastOnCooldown: true,
      });

      if (!slot.granted) {
        if (slot.reason === 'aborted' || request.signal?.aborted) {
          throw mapProviderFailure(
            request.signal ? createSignalAbortError(request.signal) : new Error('Aborted'),
            this.providerId,
            this.config.apiKey,
            this.config.model,
            {
              attempt: attempt - 1,
              maxAttempts: this.config.maxAttempts,
              callerAborted: true,
              nowMs: this.nowMsFn(),
            },
          );
        }

        // Preserve concrete non-429 upstream errors (e.g. HTTP 503 or 504 from an
        // earlier attempt) rather than disguising them as RPM rate limiting.
        if (lastTransientError && lastTransientError.code !== 'provider_rate_limited') {
          throw new QuestionInterpretationError({
            code: lastTransientError.code,
            providerId: lastTransientError.providerId,
            message: lastTransientError.message,
            retryable: lastTransientError.retryable,
            httpStatus: lastTransientError.httpStatus,
            details: [
              ...lastTransientError.details,
              `retryBlockedByRateLimiter=${slot.reason}`,
            ],
          });
        }

        throw mapRateLimitRejectionToError(
          slot,
          this.providerId,
          attempt - 1,
          this.config.maxAttempts,
        );
      }

      const remainingBudgetMs = totalDeadlineMs - this.nowMsFn();
      if (remainingBudgetMs <= 0) {
        await slot.release?.();
        if (lastTransientError && lastTransientError.code !== 'provider_rate_limited') {
          throw lastTransientError;
        }
        throw new QuestionInterpretationError({
          code: 'provider_timeout',
          providerId: this.providerId,
          message: `Gemini question interpretation exceeded total timeout budget (${this.config.timeoutMs} ms).`,
          retryable: true,
          httpStatus: 504,
          details: [
            `timeoutMs=${this.config.timeoutMs}`,
            `attempts=${attempt - 1}/${this.config.maxAttempts}`,
          ],
        });
      }

      const effectiveAttemptTimeoutMs = Math.max(
        1,
        Math.min(this.config.attemptTimeoutMs, remainingBudgetMs),
      );
      const attemptTimeoutSignal = AbortSignal.timeout(effectiveAttemptTimeoutMs);
      const attemptSignal = request.signal
        ? AbortSignal.any([request.signal, attemptTimeoutSignal])
        : attemptTimeoutSignal;

      const sdkThinkingLevel = toSdkThinkingLevel(currentThinkingLevel);
      const requestConfig: GenerateContentConfig = {
        systemInstruction: QUESTION_INTERPRETATION_SYSTEM_INSTRUCTION,
        ...(isGeminiDeprecatedSamplingModel(this.config.model)
          ? {}
          : { temperature: 0 }),
        maxOutputTokens: currentMaxOutputTokens,
        ...(sdkThinkingLevel !== undefined
          ? { thinkingConfig: { thinkingLevel: sdkThinkingLevel } }
          : {}),
        responseMimeType: 'application/json',
        responseJsonSchema: QUESTION_INTERPRETATION_JSON_SCHEMA,
        abortSignal: attemptSignal,
        httpOptions: {
          timeout: effectiveAttemptTimeoutMs,
          retryOptions: {
            attempts: 1,
          },
        },
      };

      let candidateResponse: GeminiGenerateContentResultLike;
      try {
        try {
          candidateResponse = await raceWithAbortSignal(
            client.models.generateContent({
              model: this.config.model,
              contents: buildQuestionInterpretationUserPrompt(
                trimmedQuestion,
                request.referenceTime,
              ),
              config: requestConfig,
            }),
            attemptSignal,
          );
        } finally {
          await slot.release?.();
        }
      } catch (err) {
        const callerAborted = Boolean(request.signal?.aborted);
        const nowMs = this.nowMsFn();
        const mapped = mapProviderFailure(
          err,
          this.providerId,
          this.config.apiKey,
          this.config.model,
          {
            attempt,
            maxAttempts: this.config.maxAttempts,
            callerAborted,
            nowMs,
          },
        );

        // HTTP 429 handling: always propagate Retry-After cooldown globally and
        // never hammer upstream aggressively or truncate long Retry-After delays.
        if (mapped.code === 'provider_rate_limited') {
          const explicitRetryAfterMs =
            extractRetryAfterMs(err, nowMs) ?? mapped.retryAfterMs ?? null;
          const cooldownMs = Math.min(
            MAX_GEMINI_COOLDOWN_MS,
            Math.max(
              explicitRetryAfterMs ?? DEFAULT_GEMINI_COOLDOWN_FALLBACK_MS,
              this.rateLimiter.minIntervalMs,
            ),
          );
          await this.rateLimiter.recordUpstreamRateLimitCooldown(cooldownMs);

          const remainingBeforeSleepMs = totalDeadlineMs - this.nowMsFn();
          const canRetry429 =
            !callerAborted &&
            attempt < this.config.maxAttempts &&
            explicitRetryAfterMs !== null &&
            remainingBeforeSleepMs >
              Math.max(this.computeRetryDelayMs(attempt), explicitRetryAfterMs) +
                minAttemptWindowMs;

          if (!canRetry429) {
            const effectiveRetryAfterMs = explicitRetryAfterMs ?? cooldownMs;
            throw new QuestionInterpretationError({
              code: 'provider_rate_limited',
              providerId: this.providerId,
              message: mapped.message,
              retryable: true,
              httpStatus: 429,
              retryAfterMs: effectiveRetryAfterMs,
              details: [...mapped.details, `cooldownMs=${cooldownMs}`],
            });
          }

          const delay429Ms = Math.max(
            this.computeRetryDelayMs(attempt),
            explicitRetryAfterMs,
          );
          try {
            await this.sleepFn(delay429Ms, request.signal);
          } catch (sleepErr) {
            throw mapProviderFailure(
              sleepErr,
              this.providerId,
              this.config.apiKey,
              this.config.model,
              {
                attempt,
                maxAttempts: this.config.maxAttempts,
                callerAborted: Boolean(request.signal?.aborted),
                nowMs: this.nowMsFn(),
              },
            );
          }
          continue;
        }

        const canRetry =
          attempt < this.config.maxAttempts &&
          isTransientRetryableFailure(mapped, callerAborted);

        if (!canRetry) {
          throw mapped;
        }

        lastTransientError = mapped;

        const delayMs = this.computeRetryDelayMs(attempt);
        const remainingBeforeSleepMs = totalDeadlineMs - this.nowMsFn();
        if (remainingBeforeSleepMs <= 0) {
          if (mapped.code === 'provider_timeout') {
            throw mapped;
          }
          throw new QuestionInterpretationError({
            code: 'provider_timeout',
            providerId: this.providerId,
            message: `Gemini question interpretation exceeded total timeout budget (${this.config.timeoutMs} ms).`,
            retryable: true,
            httpStatus: 504,
            details: [...mapped.details, `lastErrorCode=${mapped.code}`],
          });
        }

        if (remainingBeforeSleepMs <= delayMs + minAttemptWindowMs) {
          // Do not sleep past the configured total timeout budget; fail with the
          // concrete upstream failure observed so far.
          throw mapped;
        }

        try {
          await this.sleepFn(delayMs, request.signal);
        } catch (sleepErr) {
          throw mapProviderFailure(
            sleepErr,
            this.providerId,
            this.config.apiKey,
            this.config.model,
            {
              attempt,
              maxAttempts: this.config.maxAttempts,
              callerAborted: Boolean(request.signal?.aborted),
              nowMs: this.nowMsFn(),
            },
          );
        }

        if (totalDeadlineMs - this.nowMsFn() <= 0) {
          throw mapped.code === 'provider_timeout'
            ? mapped
            : new QuestionInterpretationError({
                code: 'provider_timeout',
                providerId: this.providerId,
                message: `Gemini question interpretation exceeded total timeout budget (${this.config.timeoutMs} ms).`,
                retryable: true,
                httpStatus: 504,
                details: [...mapped.details, `lastErrorCode=${mapped.code}`],
              });
        }
        continue;
      }

      if (candidateResponse.promptFeedback?.blockReason) {
        throw new QuestionInterpretationError({
          code: 'provider_upstream_error',
          providerId: this.providerId,
          message: `Gemini blocked prompt evaluation (${candidateResponse.promptFeedback.blockReason}).`,
          retryable: false,
          httpStatus: 502,
          details: candidateResponse.promptFeedback.blockReasonMessage
            ? [
                redactProviderSecrets(
                  candidateResponse.promptFeedback.blockReasonMessage,
                  this.config.apiKey,
                ),
              ]
            : [],
        });
      }

      const finishReason = candidateResponse.candidates?.[0]?.finishReason;
      if (finishReason === 'MAX_TOKENS') {
        // NEVER parse or accept truncated JSON from a MAX_TOKENS completion.
        const nextMaxOutputTokens = Math.min(
          MAX_GEMINI_MAX_OUTPUT_TOKENS,
          currentMaxOutputTokens * 2,
        );
        const canLowerThinking =
          supportsGeminiThinkingLevel(this.config.model) &&
          (currentThinkingLevel === 'medium' ||
            currentThinkingLevel === 'high' ||
            currentThinkingLevel === 'default');
        const hasEscalationHeadroom =
          nextMaxOutputTokens > currentMaxOutputTokens || canLowerThinking;
        const remainingForRetryMs = totalDeadlineMs - this.nowMsFn();

        if (
          !maxTokensEscalated &&
          attempt < this.config.maxAttempts &&
          !request.signal?.aborted &&
          hasEscalationHeadroom &&
          remainingForRetryMs > minAttemptWindowMs
        ) {
          maxTokensEscalated = true;
          currentMaxOutputTokens = nextMaxOutputTokens;
          if (canLowerThinking) {
            currentThinkingLevel = 'low';
          }
          continue;
        }

        const usage = candidateResponse.usageMetadata;
        throw new QuestionInterpretationError({
          code: 'provider_malformed_json',
          providerId: this.providerId,
          message: `Gemini did not complete structured generation cleanly (finishReason='MAX_TOKENS', maxOutputTokens=${currentMaxOutputTokens}).`,
          retryable: false,
          httpStatus: 502,
          details: [
            'finishReason=MAX_TOKENS',
            `maxOutputTokens=${currentMaxOutputTokens}`,
            `attempts=${attempt}/${this.config.maxAttempts}`,
            ...(usage?.thoughtsTokenCount !== undefined
              ? [`thoughtsTokens=${usage.thoughtsTokenCount}`]
              : []),
            ...(usage?.candidatesTokenCount !== undefined
              ? [`outputTokens=${usage.candidatesTokenCount}`]
              : []),
            ...(maxTokensEscalated ? ['maxTokensRecovery=exhausted'] : []),
          ],
        });
      }

      if (
        finishReason !== undefined &&
        finishReason !== 'STOP' &&
        finishReason !== 'FINISH_REASON_UNSPECIFIED'
      ) {
        throw new QuestionInterpretationError({
          code: 'provider_upstream_error',
          providerId: this.providerId,
          message: `Gemini did not complete structured generation cleanly (finishReason='${finishReason}').`,
          retryable: false,
          httpStatus: 502,
          details: [`finishReason=${finishReason}`],
        });
      }

      rawResponse = candidateResponse;
      break;
    }

    if (!rawResponse) {
      throw new QuestionInterpretationError({
        code: 'provider_upstream_error',
        providerId: this.providerId,
        message: 'Gemini request did not produce a response.',
        retryable: true,
        httpStatus: 502,
      });
    }

    const latencyMs = Math.max(0, this.nowMsFn() - startedMs);

    const rawText = typeof rawResponse.text === 'string' ? rawResponse.text.trim() : '';
    if (!rawText) {
      throw new QuestionInterpretationError({
        code: 'provider_empty_output',
        providerId: this.providerId,
        message: 'Gemini returned an empty response body.',
        retryable: true,
        httpStatus: 502,
      });
    }

    if (rawText.length > MAX_GEMINI_RESPONSE_CHARS) {
      throw new QuestionInterpretationError({
        code: 'provider_schema_violation',
        providerId: this.providerId,
        message: `Gemini response exceeded maximum allowed payload length (${MAX_GEMINI_RESPONSE_CHARS} chars).`,
        retryable: false,
        httpStatus: 502,
      });
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      throw new QuestionInterpretationError({
        code: 'provider_malformed_json',
        providerId: this.providerId,
        message: 'Gemini returned non-JSON or malformed JSON output.',
        retryable: false,
        httpStatus: 502,
      });
    }

    const interpretation = validateQuestionInterpretationPayload(parsedJson, {
      question: trimmedQuestion,
      referenceTime: request.referenceTime,
      providerId: this.providerId,
    });

    const usage = rawResponse.usageMetadata;
    return Object.freeze({
      providerId: this.providerId,
      model: this.config.model,
      interpretedAt: this.nowFn(),
      latencyMs,
      interpretation,
      ...(usage
        ? {
            tokenUsage: Object.freeze({
              ...(usage.promptTokenCount !== undefined
                ? { promptTokens: usage.promptTokenCount }
                : {}),
              ...(usage.candidatesTokenCount !== undefined
                ? { outputTokens: usage.candidatesTokenCount }
                : {}),
              ...(usage.thoughtsTokenCount !== undefined
                ? { thoughtsTokens: usage.thoughtsTokenCount }
                : {}),
              ...(usage.totalTokenCount !== undefined
                ? { totalTokens: usage.totalTokenCount }
                : {}),
            }),
          }
        : {}),
    });
  }
}

export function createGeminiQuestionInterpreterFromEnv(
  env: Readonly<Record<string, string | undefined>> = process.env,
  overrides: Partial<GeminiQuestionInterpreterOptions> = {},
): GeminiQuestionInterpreter {
  const envConfig = readGeminiConfigFromEnv(env);
  const explicitAttemptOverride =
    overrides.attemptTimeoutMs !== undefined
      ? overrides.attemptTimeoutMs
      : (env.GEMINI_ATTEMPT_TIMEOUT_MS ?? '').trim().length > 0
        ? envConfig.attemptTimeoutMs
        : undefined;
  return new GeminiQuestionInterpreter({
    apiKey: overrides.apiKey ?? envConfig.apiKey,
    model: overrides.model ?? envConfig.model,
    timeoutMs: overrides.timeoutMs ?? envConfig.timeoutMs,
    maxAttempts: overrides.maxAttempts ?? envConfig.maxAttempts,
    maxOutputTokens: overrides.maxOutputTokens ?? envConfig.maxOutputTokens,
    thinkingLevel: overrides.thinkingLevel ?? envConfig.thinkingLevel,
    maxRpm: overrides.maxRpm ?? overrides.rateLimiter?.maxRpm ?? envConfig.maxRpm,
    minIntervalMs:
      overrides.minIntervalMs ??
      overrides.rateLimiter?.minIntervalMs ??
      envConfig.minIntervalMs,
    rateLimitWindowMs:
      overrides.rateLimitWindowMs ??
      overrides.rateLimiter?.windowMs ??
      envConfig.rateLimitWindowMs,
    ...(overrides.rateLimiter !== undefined
      ? { rateLimiter: overrides.rateLimiter }
      : {}),
    ...(explicitAttemptOverride !== undefined
      ? { attemptTimeoutMs: explicitAttemptOverride }
      : {}),
    ...(overrides.retryInitialDelayMs !== undefined
      ? { retryInitialDelayMs: overrides.retryInitialDelayMs }
      : {}),
    ...(overrides.retryMaxDelayMs !== undefined
      ? { retryMaxDelayMs: overrides.retryMaxDelayMs }
      : {}),
    ...(overrides.client !== undefined ? { client: overrides.client } : {}),
    ...(overrides.createClient !== undefined
      ? { createClient: overrides.createClient }
      : {}),
    ...(overrides.now !== undefined ? { now: overrides.now } : {}),
    ...(overrides.nowMs !== undefined ? { nowMs: overrides.nowMs } : {}),
    ...(overrides.sleep !== undefined ? { sleep: overrides.sleep } : {}),
    ...(overrides.random !== undefined ? { random: overrides.random } : {}),
  });
}
