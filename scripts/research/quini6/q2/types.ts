import type { CanonicalModality, NormalizedDataset } from '../types.ts';
import type { MonteCarloPValueEstimate, Q1InputVerification } from '../q1/types.ts';

export const Q2_SCHEMA_VERSION = 'quini6-q2-v1.0.3' as const;
export const Q2_PROTOCOL_VERSION = 'v1.0.3' as const;
export const Q2_DEFAULT_SEED = 'quini6-q2-v1.0.0' as const;
export const Q2_ALPHA = 0.05 as const;
export const Q2_SINGLE_CONTRAST_ALPHA = Q2_ALPHA / 8; // 0.00625
/** Objetivo convencional de diseño adoptado por este protocolo (1 - beta = 0.80, beta <= 0.20), no un umbral universalmente obligatorio. */
export const Q2_MIN_ACCEPTABLE_POWER = 0.8 as const;
export const Q2_KEY_POWER_GATE_SCENARIO_IDS = [
  'abrupt_cp421_w1.50',
  'abrupt_cp842_w1.50',
  'abrupt_cp1262_w1.50',
  'gradual_717_966_w1.50',
  'temporal_lag1_prev6_w1.50',
] as const;
export const Q2_DEFAULT_MC_REPLICATES = 20_000 as const;
export const Q2_DEFAULT_CALIBRATION_NULL_DATASETS = 2_000 as const;
export const Q2_DEFAULT_POWER_REPLICATES = 1_000 as const;
export const Q2_FAMILY_A_MIN_SIDE_DRAWS = 250 as const;
export const Q2_FAMILY_B_MAX_LAG = 10 as const;
export const Q2_DEFAULT_OUTPUT_DIR = 'research/quini6/q2' as const;
export const Q2_PILOT_OUTPUT_DIR = 'research/quini6/q2/pilot' as const;

export type ExtractionSeries = CanonicalModality;
export type Q2PrimaryFamily = 'A_marginal_break' | 'B_temporal_dependence';

export type Q2Verdict =
  | 'SIN_EVIDENCIA_DE_CAMBIO_DETECTABLE'
  | 'EVIDENCIA_DE_CAMBIO_ESTADISTICO'
  | 'INDETERMINADO_POR_POTENCIA'
  | 'INDETERMINADO_POR_CALIDAD'
  | 'ANALISIS_NO_CONFIRMATORIO';

export interface Q2SeriesSequence {
  series: ExtractionSeries;
  drawCount: number;
  /** Orden ascendente canonizado por concurso (N * 6 enteros en [0, 45]); NO es orden físico de extracción. */
  drawsFlat: Uint8Array;
  drawIds: Int32Array;
  dates: string[];
  years: Int32Array;
}

export interface Q2ValidatedData {
  q0Verification: Q1InputVerification;
  q0Dataset: NormalizedDataset;
  q0AuditPath: string;
  q0AuditSha256: string;
  seriesSequences: Record<ExtractionSeries, Q2SeriesSequence>;
}

export interface FamilyADescriptiveArgmax {
  cutpointLeftCount: number;
  cutpointRightCount: number;
  leftEndDrawId: number;
  rightStartDrawId: number;
  leftEndDate: string;
  rightStartDate: string;
  maxDValue: number;
  topContributingBall: number;
  topContributingBallFormatted: string;
  topBallContribution: number;
  noteDescriptiveOnly: string;
}

export interface FamilyASeriesObserved {
  series: ExtractionSeries;
  drawCount: number;
  minSideDraws: number;
  admissibleCutpoints: number;
  maxD: number;
  descriptiveArgmaxOnly: FamilyADescriptiveArgmax;
}

export interface FamilyBUndefinedCorrelationRecord {
  signal: string;
  lag: number;
  reason: 'zero_variance_left' | 'zero_variance_right' | 'zero_variance_both' | 'insufficient_pairs';
}

export interface FamilyBDescriptiveArgmax {
  signal: string;
  lag: number;
  pearsonR: number;
  zScore: number;
  absZ: number;
  samplePairs: number;
  noteDescriptiveOnly: string;
}

export interface FamilyBSeriesObserved {
  series: ExtractionSeries;
  drawCount: number;
  maxLag: number;
  signalsEvaluatedCount: number;
  signalLagPairsEvaluated: number;
  maxAbsZ: number;
  undefinedOrZeroVarianceCount: number;
  undefinedOrZeroVarianceRecords: FamilyBUndefinedCorrelationRecord[];
  descriptiveArgmaxOnly: FamilyBDescriptiveArgmax;
}

export interface Q2ContrastResult {
  contrastId: string;
  series: ExtractionSeries;
  family: Q2PrimaryFamily;
  familyLabel: string;
  subSeed: string;
  samplingAlgorithm: string;
  prngAlgorithm: 'xoshiro128**';
  totalUint32Generated: number;
  rejectionSamplingRetries: number;
  observedStatistic: number;
  mcEstimate: MonteCarloPValueEstimate;
  rawMcPValue: number;
  holmAdjustedPValue: number;
  significantAtGlobalHolmAlpha: boolean;
}

export interface BlockCSeriesPairOverlap {
  pairId: string;
  seriesA: ExtractionSeries;
  seriesB: ExtractionSeries;
  drawCount: number;
  meanOverlap: number;
  sdOverlap: number;
  minOverlap: number;
  maxOverlap: number;
  overlapHistogram: Array<{ overlap: number; observedDraws: number; proportion: number }>;
  pValuesComputed: false;
  independenceOrDependenceClaimed: false;
}

export interface BlockCDescriptiveSummary {
  totalPairs: 6;
  pValuesComputed: false;
  independenceOrDependenceClaimed: false;
  mathematicalUniformIndependenceReference: number;
  referenceInterpretationNote: string;
  pairs: BlockCSeriesPairOverlap[];
}

export interface FamilyDMetricSummary {
  mean: number;
  sd: number;
  min: number;
  max: number;
}

export interface FamilyDCalendarPeriodRow {
  year: number;
  drawCount: number;
  drawIdSpan: { min: number; max: number };
  sum: FamilyDMetricSummary;
  evenCount: FamilyDMetricSummary;
  range: FamilyDMetricSummary;
  consecutivePairs: FamilyDMetricSummary;
}

export interface FamilyDEffectSizeSummary {
  metric: 'sum' | 'even_count' | 'range' | 'consecutive_pairs';
  labelEs: string;
  globalMean: number;
  globalSd: number;
  etaSquaredAcrossYears: number;
  standardizedYearMeanSpan: number;
  minYearMean: { year: number; mean: number };
  maxYearMean: { year: number; mean: number };
}

export interface FamilyDSecondarySummary {
  groupingUnit: 'calendar_year';
  exploratoryDescriptiveOnly: true;
  confirmatory: false;
  postHocCutpointsPromoted: false;
  periodCount: number;
  periods: FamilyDCalendarPeriodRow[];
  effectSizes: FamilyDEffectSizeSummary[];
  methodologyNote: string;
}

export interface Q2SensitivityFindingSummary {
  totalFindings: number;
  fatalErrorCount: number;
  warningCount: number;
  infoCount: number;
  byCode: Record<string, number>;
  bySeverity: Record<string, number>;
  uniqueDrawIdsInFindings: number[];
  documentaryConflictsCount: number;
  documentaryConflictDrawIds: number[];
  corpusVsDatasetMismatchesCount: number;
}

export interface Q2SensitivityResult {
  status: 'EJECUTABLE' | 'NO_EJECUTABLE';
  primaryCorpusPreservedIntact: true;
  q0AuditPath: string;
  q0Verdict: string;
  q0IntegrityClean: boolean;
  findingsSummary: Q2SensitivityFindingSummary;
  excludedDrawIds: number[];
  reason: string;
  sensitivityContrasts: Q2ContrastResult[] | null;
}

export interface Q2CalibrationContrastRow {
  contrastId: string;
  series: ExtractionSeries;
  family: Q2PrimaryFamily;
  nullDatasetsEvaluated: number;
  referenceMcReplicates: number;
  falsePositivesAt005: number;
  empiricalFprAt005: number;
  fprSeAt005: number;
  fprCi95At005: [number, number];
  falsePositivesAt000625: number;
  empiricalFprAt000625: number;
  fprSeAt000625: number;
  fprCi95At000625: [number, number];
  referenceQuantileMcSeAt005: number;
  referenceQuantileMcSeAt000625: number;
}

export type Q2AlternativeFamily = 'abrupt_marginal' | 'gradual_marginal' | 'temporal_persistence';

export interface Q2PowerScenarioResult {
  scenarioId: string;
  alternativeType: Q2AlternativeFamily;
  evaluatedContrastFamily: Q2PrimaryFamily;
  weight: number;
  /** Primer concurso (1-based, en [2, N]) perteneciente al nuevo régimen ponderado; los concursos 1..(cp-1) siguen H0 uniforme. */
  changePointContest1Based: number | null;
  rampRangeContests1Based: [number, number] | null;
  replicates: number;
  referenceMcReplicates: number;
  rejectionsAt005: number;
  powerAt005: number;
  powerSeAt005: number;
  powerCi95At005: [number, number];
  rejectionsAt000625: number;
  powerAt000625: number;
  powerSeAt000625: number;
  powerCi95At000625: [number, number];
  noteInstrumentOnly: string;
}

export interface Q2CalibrationAndPowerSummary {
  calibrationMethodNote: string;
  referenceMcReplicatesPerContrast: number;
  nullDatasetsPerContrast: number;
  powerReplicatesPerScenario: number;
  singleFindingConservativeAlpha: number;
  marginalCalibration: Q2CalibrationContrastRow[];
  powerScenarios: Q2PowerScenarioResult[];
}

export interface Q2PowerGateScenarioCheck {
  scenarioId: string;
  alternativeType: Q2AlternativeFamily;
  evaluatedContrastFamily: Q2PrimaryFamily;
  weight: number;
  pointEstimateAt000625: number;
  wilsonLowerBound95At000625: number;
  wilsonUpperBound95At000625: number;
  requiredThreshold: number;
  passed: boolean;
}

export interface Q2PowerGateEvaluation {
  ruleId: 'all_five_w150_wilson_lb95_gte_0.80_at_alpha_over_8';
  threshold: number;
  thresholdMetric: 'wilson_95_lower_bound_at_alpha_over_8';
  thresholdRationale: string;
  requiredScenarioIds: readonly string[];
  missingScenarioIds: string[];
  allRequiredPresent: boolean;
  allRequiredPassed: boolean;
  minPointEstimate: number | null;
  minWilsonLowerBound95: number | null;
  checks: Q2PowerGateScenarioCheck[];
}

export interface Q2AuditReport {
  schemaVersion: typeof Q2_SCHEMA_VERSION;
  protocolVersion: typeof Q2_PROTOCOL_VERSION;
  protocolAmendmentNote: string;
  generatedAt: string;
  runMode: 'FULL_CONFIRMATORY';
  confirmatory: true;
  predictionGenerated: false;
  numberRecommendationsGenerated: false;
  liveExternalHttpFetchesDuringRun: 0;
  scientificNotice: string;
  normalizationAndOrderNote: string;
  inputs: {
    q0SchemaVersion: string;
    q0ManifestSchemaVersion: string;
    manifestPath: string;
    manifestSha256: string;
    expectedManifestSha256: string | null;
    normalizedDatasetPath: string;
    normalizedDatasetSha256: string;
    expectedNormalizedDatasetSha256: string | null;
    rawCsvPath: string;
    rawCsvSha256FromManifest: string;
    rawCsvSha256Observed: string | null;
    rawCsvIntegrityChecked: boolean;
    q0AuditPath: string;
    q0AuditSha256: string;
    totalDraws: number;
    drawIdSpan: { min: number; max: number };
    dateSpan: { min: string; max: string };
    extractionSeries: ExtractionSeries[];
    excludedDerivedSeriesVerifiedAbsent: string[];
    zeroBallCountObserved: Record<ExtractionSeries, number>;
    fortyFiveBallCountObserved: Record<ExtractionSeries, number>;
  };
  simulationConfig: {
    rootSeed: string;
    confirmatorySeedLocked: true;
    prngAlgorithm: 'xoshiro128**';
    prngVersion: string;
    samplingAlgorithm: string;
    alpha: number;
    singleContrastBonferroniReferenceAlpha: number;
    mcReplicatesPerContrast: number;
    calibrationNullDatasetsPerContrast: number;
    powerReplicatesPerScenario: number;
    familyAMinSideDraws: number;
    familyBMaxLag: number;
    globalMultiplicityMethod: 'holm_bonferroni_global_8_contrasts';
  };
  familyAObserved: Record<ExtractionSeries, FamilyASeriesObserved>;
  familyBObserved: Record<ExtractionSeries, FamilyBSeriesObserved>;
  primaryMultiplicity: {
    method: 'holm_bonferroni_global_8_contrasts';
    alpha: number;
    totalContrasts: 8;
    contrasts: Q2ContrastResult[];
    anySignificantAfterGlobalHolm: boolean;
  };
  calibrationAndPower: Q2CalibrationAndPowerSummary;
  powerGateEvaluation: Q2PowerGateEvaluation;
  blockCInterSeriesDescriptive: BlockCDescriptiveSummary;
  familyDCalendarSecondary: FamilyDSecondarySummary;
  sensitivity: Q2SensitivityResult;
  verdict: Q2Verdict;
  verdictRationale: string;
  limitations: string[];
}

export interface Q2PilotBenchmarkReport {
  schemaVersion: typeof Q2_SCHEMA_VERSION;
  protocolVersion: typeof Q2_PROTOCOL_VERSION;
  generatedAt: string;
  runMode: 'PILOT_TECHNICAL_BENCHMARK_ONLY';
  confirmatory: false;
  historicalConfirmatoryExecuted: false;
  verdict: 'ANALISIS_NO_CONFIRMATORIO';
  predictionGenerated: false;
  numberRecommendationsGenerated: false;
  liveExternalHttpFetchesDuringRun: 0;
  pilotNotice: string;
  q0IntegrityVerified: {
    manifestSha256: string;
    normalizedDatasetSha256: string;
    rawCsvSha256Observed: string | null;
    q0AuditSha256: string;
    totalDraws: number;
    drawIdSpan: { min: number; max: number };
    dateSpan: { min: string; max: string };
    sensitivityPrecheckStatus: Q2SensitivityResult['status'];
  };
  pilotConfig: {
    drawLengthPerSyntheticSeries: number;
    pilotMcReplicatesPerFamily: number;
    pilotNullCalibrationDraws: number;
    pilotPowerReplicatesPerScenario: number;
    pilotSeed: string;
  };
  measuredTimingsMs: {
    q0LoadAndValidationMs: number;
    familyAPilotTotalMs: number;
    familyAMsPerReplicate: number;
    familyBPilotTotalMs: number;
    familyBMsPerReplicate: number;
    calibrationAndPowerPilotMs: number;
    totalPilotRuntimeMs: number;
  };
  projectedFullRunEstimate: {
    fullMcReplicates8ContrastsTotal: 160_000;
    fullCalibrationNullDatasetsTotal: 16_000;
    fullPowerReplicates15ScenariosTotal: 15_000;
    estimatedPrimary8x20kSeconds: number;
    estimatedSection7CalibrationAndPowerSeconds: number;
    estimatedTotalFullRunSeconds: number;
    estimatedTotalFullRunMinutes: number;
    hardwareNote: string;
  };
}
