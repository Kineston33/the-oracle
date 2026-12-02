/** HTTP transport for POST /v1/forecasts; this is not the internal pipeline type. */
export type ForecastOutcome =
  | 'empirical-forecast'
  | 'structural-baseline-forecast'
  | 'partial-execution'
  | 'honest-abstention';

export type ForecastKind = 'empirical-forecast' | 'structural-baseline-only' | 'abstained';
const footingTiers = ['empirically-calibrated-high-evidence', 'methodologically-sound-moderate-evidence',
  'defensible-low-confidence-exploratory', 'structural-symmetry-baseline-only', 'insufficient-basis-abstain'] as const;
const calibrationStatuses = ['unverified-no-out-of-sample-evaluation', 'insufficient-resolved-history',
  'out-of-sample-evaluatable-not-calibrated', 'empirically-verified-out-of-sample'] as const;
export type ForecastFootingTier = typeof footingTiers[number];
export type ForecastCalibrationStatus = typeof calibrationStatuses[number];
export type ProbabilityStatus =
  | 'exact-zero' | 'underflow-to-zero' | 'subnormal-probability'
  | 'interior-normal' | 'saturated-to-one' | 'exact-one';

/** JSON.stringify serializes the infinite log of an exact zero or one as null. */
export interface ForecastProbability {
  readonly probability: number;
  readonly complementProbability: number;
  readonly logProbability: number | null;
  readonly logComplementProbability: number | null;
  readonly status: ProbabilityStatus;
}

export interface ForecastOutcomeSpace {
  readonly kind: string;
  readonly outcomeLabels: readonly string[];
  readonly horizonStartsAt: string;
  readonly horizonEndsAt: string;
  readonly eventDefinitionHash: string;
  readonly partitionThresholds?: readonly number[];
  readonly barrierLevel?: number;
  readonly barrierDirection?: 'up-and-in' | 'down-and-in';
}

/** Nested diagnostic data remains unknown until independently validated by a consumer. */
export interface ForecastPipelineSummary {
  readonly outcomeSpace: ForecastOutcomeSpace;
  readonly executedAt?: string;
  readonly referenceTime?: string;
  readonly evidenceCollection?: Readonly<Record<string, unknown>>;
  readonly methods?: Readonly<Record<string, unknown>>;
  readonly uncertaintyDecomposition?: unknown;
  readonly limitations?: readonly string[];
  readonly missingRequirements?: readonly string[];
  readonly missingRequirementsByMethod?: Readonly<Record<string, unknown>>;
}

export interface ForecastResult {
  readonly outcomeKind: ForecastOutcome;
  readonly forecastKind: ForecastKind;
  readonly isEmpiricalForecast: boolean;
  readonly partialExecution?: boolean;
  readonly pipelineInvoked: boolean;
  readonly pipelineStatus?: string;
  readonly pipelineVersion?: string;
  readonly footingTier: ForecastFootingTier;
  readonly calibrationStatus?: ForecastCalibrationStatus;
  readonly probabilityDistribution: readonly ForecastProbability[] | null;
  readonly abstentionReason?: string;
  readonly missingComponents?: readonly string[];
  readonly clarifyingQuestions?: readonly string[];
  readonly abstentionReasons?: readonly string[];
  readonly message?: string;
  readonly nonEmpiricalBaselineNotice?: string;
  readonly aiInterpretation?: Readonly<Record<string, unknown>>;
  readonly canonicalResolution?: Readonly<Record<string, unknown>>;
  readonly pipeline?: ForecastPipelineSummary;
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item: unknown) => typeof item === 'string');
}
function unit(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}
function finiteOrNull(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isFinite(value));
}
function optionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === 'string';
}
function optionalStrings(value: unknown): value is string[] | undefined {
  return value === undefined || strings(value);
}
function optionalObject(value: unknown): value is Record<string, unknown> | undefined {
  return value === undefined || object(value);
}
function isFootingTier(value: unknown): value is ForecastFootingTier {
  return footingTiers.some((tier) => tier === value);
}
function isOptionalCalibration(value: unknown): value is ForecastCalibrationStatus | undefined {
  return value === undefined || calibrationStatuses.some((status) => status === value);
}

const statuses: readonly ProbabilityStatus[] = [
  'exact-zero', 'underflow-to-zero', 'subnormal-probability',
  'interior-normal', 'saturated-to-one', 'exact-one',
];
const tolerance = 1e-12;

function isProbability(value: unknown): value is ForecastProbability {
  if (!object(value) || !unit(value.probability) || !unit(value.complementProbability) ||
      !finiteOrNull(value.logProbability) || !finiteOrNull(value.logComplementProbability) ||
      typeof value.status !== 'string' || !statuses.some((status) => status === value.status)) return false;
  const p = value.probability;
  const q = value.complementProbability;
  if (Math.abs(p + q - 1) > tolerance) return false;
  // Null log channels are JSON's representation of -Infinity, not missing data.
  if (value.logProbability === null && !(value.status === 'exact-zero' && p === 0 && q === 1)) return false;
  if (value.logComplementProbability === null && !(value.status === 'exact-one' && p === 1 && q === 0)) return false;
  if (value.status === 'exact-zero' && value.logProbability !== null) return false;
  if (value.status === 'exact-one' && value.logComplementProbability !== null) return false;
  if (value.logProbability === null) return value.logComplementProbability === 0;
  if (value.logComplementProbability === null) return value.logProbability === 0;
  const lp = value.logProbability;
  const lq = value.logComplementProbability;
  if (lp > 0 || lq > 0) return false;
  const expectedStatus = lp <= -1075 * Math.LN2 ? 'underflow-to-zero'
    : lp < -1022 * Math.LN2 ? 'subnormal-probability'
      : lq <= -54 * Math.LN2 ? 'saturated-to-one' : 'interior-normal';
  if (value.status !== expectedStatus) return false;
  const expectedP = expectedStatus === 'underflow-to-zero' ? 0 : expectedStatus === 'saturated-to-one' ? 1
    : lp >= -Math.LN2 ? 1 - Math.exp(lq) : Math.exp(lp);
  const expectedQ = expectedStatus === 'underflow-to-zero' ? 1
    : lq >= -Math.LN2 ? 1 - Math.exp(lp) : Math.exp(lq);
  const close = (actual: number, expected: number) =>
    Math.abs(actual - expected) <= 2 * Number.MIN_VALUE + tolerance * Math.max(Math.abs(actual), Math.abs(expected));
  return close(p, expectedP) && close(q, expectedQ) &&
    Math.abs(Math.exp(lp) + Math.exp(lq) - 1) <= tolerance;
}

function isOutcomeSpace(value: unknown): value is ForecastOutcomeSpace {
  if (!object(value) || typeof value.kind !== 'string' || !strings(value.outcomeLabels) ||
      value.outcomeLabels.length < 2 || value.outcomeLabels.some((label) => !label.trim()) ||
      new Set(value.outcomeLabels).size !== value.outcomeLabels.length ||
      typeof value.horizonStartsAt !== 'string' || typeof value.horizonEndsAt !== 'string' ||
      typeof value.eventDefinitionHash !== 'string') return false;
  if (value.partitionThresholds !== undefined && (!Array.isArray(value.partitionThresholds) ||
      !value.partitionThresholds.every((n: unknown) => typeof n === 'number' && Number.isFinite(n)))) return false;
  if (value.barrierLevel !== undefined && (typeof value.barrierLevel !== 'number' || !Number.isFinite(value.barrierLevel))) return false;
  return value.barrierDirection === undefined || value.barrierDirection === 'up-and-in' || value.barrierDirection === 'down-and-in';
}

function isPipeline(value: unknown): value is ForecastPipelineSummary {
  return object(value) && isOutcomeSpace(value.outcomeSpace) &&
    optionalString(value.executedAt) && optionalString(value.referenceTime) &&
    optionalObject(value.evidenceCollection) && optionalObject(value.methods) &&
    optionalStrings(value.limitations) && optionalStrings(value.missingRequirements) &&
    optionalObject(value.missingRequirementsByMethod);
}

/**
 * Fail closed for unknown outcomes or malformed/inconsistent distributions.
 * Diagnostic subobjects are retained as unknown, not certified for rendering.
 */
export function parseForecastResult(value: unknown): ForecastResult | null {
  if (!object(value) ||
      (value.outcomeKind !== 'empirical-forecast' && value.outcomeKind !== 'structural-baseline-forecast' &&
       value.outcomeKind !== 'partial-execution' && value.outcomeKind !== 'honest-abstention') ||
      (value.forecastKind !== 'empirical-forecast' && value.forecastKind !== 'structural-baseline-only' && value.forecastKind !== 'abstained') ||
      typeof value.isEmpiricalForecast !== 'boolean' || typeof value.pipelineInvoked !== 'boolean' ||
      !isFootingTier(value.footingTier) || !isOptionalCalibration(value.calibrationStatus) ||
      !optionalString(value.pipelineStatus) || !optionalString(value.pipelineVersion) ||
      !optionalString(value.abstentionReason) || !optionalString(value.message) ||
      !optionalString(value.nonEmpiricalBaselineNotice) || !optionalStrings(value.missingComponents) ||
      !optionalStrings(value.clarifyingQuestions) || !optionalStrings(value.abstentionReasons) ||
      !optionalObject(value.aiInterpretation) || !optionalObject(value.canonicalResolution) ||
      (value.partialExecution !== undefined && typeof value.partialExecution !== 'boolean')) return null;

  const abstained = value.outcomeKind === 'honest-abstention';
  if (value.footingTier === 'empirically-calibrated-high-evidence' && value.calibrationStatus !== 'empirically-verified-out-of-sample') return null;
  if ((value.forecastKind === 'empirical-forecast') !== value.isEmpiricalForecast ||
      (abstained !== (value.forecastKind === 'abstained')) ||
      (value.outcomeKind === 'empirical-forecast' && value.forecastKind !== 'empirical-forecast') ||
      (value.outcomeKind === 'structural-baseline-forecast' && value.forecastKind !== 'structural-baseline-only') ||
      (value.outcomeKind === 'partial-execution' && value.partialExecution !== true) ||
      (value.outcomeKind !== 'partial-execution' && value.partialExecution === true)) return null;

  if (value.pipelineInvoked) {
    if (!isPipeline(value.pipeline)) return null;
    const expectedStatus = value.outcomeKind === 'empirical-forecast' ? 'successful-empirical-forecast' : value.outcomeKind;
    if (value.pipelineStatus !== expectedStatus || value.partialExecution !== (value.outcomeKind === 'partial-execution')) return null;
  } else if (!abstained || value.pipeline !== undefined || value.pipelineStatus !== undefined || value.partialExecution !== undefined) {
    return null;
  }

  let distribution: readonly ForecastProbability[] | null;
  if (abstained) {
    if (value.probabilityDistribution !== null) return null;
    distribution = null;
  } else {
    if (!value.pipelineInvoked || !isPipeline(value.pipeline) || !Array.isArray(value.probabilityDistribution) ||
        value.probabilityDistribution.length !== value.pipeline.outcomeSpace.outcomeLabels.length ||
        !value.probabilityDistribution.every(isProbability)) return null;
    distribution = value.probabilityDistribution;
    if (Math.abs(distribution.reduce((sum, entry) => sum + entry.probability, 0) - 1) > tolerance) return null;
    if (distribution.length === 2 &&
        (Math.abs(distribution[0].probability - distribution[1].complementProbability) > tolerance ||
         Math.abs(distribution[1].probability - distribution[0].complementProbability) > tolerance)) return null;
  }
  // Validate the duplicated pipeline distribution if present; it is not exposed as a second probability source.
  if (value.pipelineInvoked && object(value.pipeline) && value.pipeline.probabilityDistribution !== undefined &&
      JSON.stringify(value.pipeline.probabilityDistribution) !== JSON.stringify(value.probabilityDistribution)) return null;

  // All public fields used below were checked above. Construct explicitly rather than casting the response.
  const pipeline = isPipeline(value.pipeline) ? {
    outcomeSpace: value.pipeline.outcomeSpace,
    ...(value.pipeline.executedAt !== undefined ? { executedAt: value.pipeline.executedAt } : {}),
    ...(value.pipeline.referenceTime !== undefined ? { referenceTime: value.pipeline.referenceTime } : {}),
    ...(value.pipeline.evidenceCollection !== undefined ? { evidenceCollection: value.pipeline.evidenceCollection } : {}),
    ...(value.pipeline.methods !== undefined ? { methods: value.pipeline.methods } : {}),
    ...(value.pipeline.uncertaintyDecomposition !== undefined ? { uncertaintyDecomposition: value.pipeline.uncertaintyDecomposition } : {}),
    ...(value.pipeline.limitations !== undefined ? { limitations: value.pipeline.limitations } : {}),
    ...(value.pipeline.missingRequirements !== undefined ? { missingRequirements: value.pipeline.missingRequirements } : {}),
    ...(value.pipeline.missingRequirementsByMethod !== undefined ? { missingRequirementsByMethod: value.pipeline.missingRequirementsByMethod } : {}),
  } : undefined;
  return {
    outcomeKind: value.outcomeKind, forecastKind: value.forecastKind,
    isEmpiricalForecast: value.isEmpiricalForecast, pipelineInvoked: value.pipelineInvoked,
    footingTier: value.footingTier,
    probabilityDistribution: distribution,
    ...(value.partialExecution !== undefined ? { partialExecution: value.partialExecution } : {}),
    ...(value.pipelineStatus !== undefined ? { pipelineStatus: value.pipelineStatus } : {}),
    ...(value.pipelineVersion !== undefined ? { pipelineVersion: value.pipelineVersion } : {}),
    ...(value.calibrationStatus !== undefined ? { calibrationStatus: value.calibrationStatus } : {}),
    ...(value.abstentionReason !== undefined ? { abstentionReason: value.abstentionReason } : {}),
    ...(value.missingComponents !== undefined ? { missingComponents: value.missingComponents } : {}),
    ...(value.clarifyingQuestions !== undefined ? { clarifyingQuestions: value.clarifyingQuestions } : {}),
    ...(value.abstentionReasons !== undefined ? { abstentionReasons: value.abstentionReasons } : {}),
    ...(value.message !== undefined ? { message: value.message } : {}),
    ...(value.nonEmpiricalBaselineNotice !== undefined ? { nonEmpiricalBaselineNotice: value.nonEmpiricalBaselineNotice } : {}),
    ...(value.aiInterpretation !== undefined ? { aiInterpretation: value.aiInterpretation } : {}),
    ...(value.canonicalResolution !== undefined ? { canonicalResolution: value.canonicalResolution } : {}),
    ...(pipeline !== undefined ? { pipeline } : {}),
  };
}
