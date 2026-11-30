import type { CanonicalModality, NormalizedDataset } from '../types.ts';

export const Q1_SCHEMA_VERSION = 'quini6-q1-v0.1.1';
export const Q1_DEFAULT_SEED = 'quini6-q1-v0.1.0';
export const Q1_DEFAULT_REPLICATES = 5000;
export const Q1_DEFAULT_OUTPUT_DIR = 'research/quini6/q1';
export const Q1_DEFAULT_ALPHA = 0.05;
export const Q1_DEFAULT_FDR_Q = 0.05;
export const Q1_MIN_CONCLUSIVE_REPLICATES = 500;
export const Q1_MIN_CONCLUSIVE_DRAWS = 30;
export const Q1_EXPECTED_Q0_SCHEMA_VERSION = 'quini6-q0-v1.1.0';
export const Q1_EXPECTED_Q0_MANIFEST_VERSION = 'quini6-q0-manifest-v1.1.0';
export const Q1_CANONICAL_MANIFEST_SHA256 =
  'cc2eeb7460f088c5df725525fd94554f1a7c981cde830c650fafb1d07e5ad676';
export const Q1_CANONICAL_NORMALIZED_SHA256 =
  '87d7e2d2d34df8fed4acaa004971e544654d5796489f8ca5d202110aaf5359db';
export const Q1_SAMPLING_ALGORITHM =
  'partial-fisher-yates-without-replacement-modulo-rejection-v1' as const;

export type Q1Verdict = 'COMPATIBLE_CON_H0' | 'DESVIACION_DETECTADA' | 'INCONCLUSO';

export interface PrngMetadata {
  algorithm: 'xoshiro128**';
  version: 'xoshiro128**-splitmix32-sha256-v1';
  seed: string;
  samplingAlgorithm: typeof Q1_SAMPLING_ALGORITHM;
  moduloBiasFree: true;
  totalUint32Generated: number;
  rejectionSamplingRetries: number;
}

export interface Quini6NullModelSpec {
  universeMin: 0;
  universeMax: 45;
  universeSize: 46;
  drawSize: 6;
  totalCombinations: number;
  jackpotProbability: number;
  singleBallProbability: number;
  pairProbability: number;
  trioProbability: number;
  totalPairs: number;
  totalTrios: number;
  expectedConsecutiveIntersectionPerStep: number;
  consecutiveIntersectionVariancePerStep: number;
  expectedDrawSum: number;
  drawSumVariance: number;
  expectedEvenCount: number;
  evenCountVariance: number;
  expectedRange: number;
  expectedAdjacentPairsInDraw: number;
  perDrawCountExpectations: {
    draws: number;
    expectedBallCount: number;
    ballCountSd: number;
    expectedPairCount: number;
    pairCountSd: number;
    expectedTrioCount: number;
    trioCountSd: number;
    expectedConsecutiveIntersectionSum: number;
    consecutiveIntersectionSumSd: number;
  };
}

export interface MonteCarloPValueEstimate {
  replicates: number;
  exceedances: number;
  pValue: number;
  exceedanceRate: number;
  standardError: number;
  ci95: [number, number];
  ciMethod: 'wilson_95';
}

export interface BallFrequencyRow {
  ball: number;
  formatted: string;
  observed: number;
  expected: number;
  sd: number;
  deviation: number;
  zScore: number;
}

export interface MarginalFrequencySummary {
  pearsonX2: number;
  naiveChiSquareDf45MeanNote: string;
  exactHypergeometricX2Mean: number;
  maxAbsZ: number;
  maxAbsZBall: number;
  maxAbsZFormatted: string;
  balls: BallFrequencyRow[];
  mcPearsonX2: MonteCarloPValueEstimate;
  mcMaxAbsZ: MonteCarloPValueEstimate;
}

export interface PairFrequencyRow {
  pair: [number, number];
  formatted: string;
  observed: number;
  expected: number;
  sd: number;
  zScore: number;
}

export interface PairCooccurrenceSummary {
  totalPairsEvaluated: 1035;
  expectedCountPerPair: number;
  sdPerPair: number;
  pairDispersion: number;
  maxAbsZ: number;
  maxAbsZPair: string;
  noteNonPredictive: string;
  topObservedPairsDescriptiveOnly: PairFrequencyRow[];
  bottomObservedPairsDescriptiveOnly: PairFrequencyRow[];
  mcPairDispersion: MonteCarloPValueEstimate;
  mcMaxAbsZ: MonteCarloPValueEstimate;
}

export interface ShapeBinRow {
  label: string;
  observed: number;
  expected: number;
  observedProportion: number;
  expectedProportion: number;
}

export interface ShapeFeatureResult {
  feature: 'sum' | 'even_count' | 'range' | 'consecutive_pairs';
  labelEs: string;
  exploratory: true;
  observedMean: number;
  theoreticalMean: number;
  observedSd: number;
  theoreticalSd: number | null;
  distributionChi2: number;
  bins: ShapeBinRow[];
  mcMeanTwoSided: MonteCarloPValueEstimate;
  mcDistributionChi2: MonteCarloPValueEstimate;
}

export interface TemporalDependenceResult {
  consecutiveTransitions: number;
  observedIntersectionSum: number;
  expectedIntersectionSum: number;
  expectedIntersectionSumSd: number;
  observedMeanIntersection: number;
  theoreticalMeanIntersection: number;
  overlapHistogram: Array<{ overlap: number; observed: number; expected: number }>;
  mcIntersectionSumTwoSided: MonteCarloPValueEstimate;
}

export interface TrioDescriptiveRow {
  trio: [number, number, number];
  formatted: string;
  observed: number;
  expected: number;
}

export interface TrioDescriptiveSummary {
  totalTriosEnumerated: 15180;
  expectedCountPerTrio: number;
  sdPerTrio: number;
  observedMeanCount: number;
  observedVarianceCount: number;
  maxCountObserved: number;
  minCountObserved: number;
  countHistogram: Array<{ count: number; triosWithCount: number; expectedTriosUnderPoissonApprox?: number }>;
  topObservedTriosDescriptiveOnly: TrioDescriptiveRow[];
  individualHypothesisTestsRun: 0;
  noteNonPredictive: string;
}

export interface ModalityQ1Result {
  modality: CanonicalModality;
  label: string;
  drawCount: number;
  seedUsed: string;
  prng: PrngMetadata;
  f1Marginal: MarginalFrequencySummary;
  f2Pairs: PairCooccurrenceSummary;
  f3ShapeExploratory: {
    sum: ShapeFeatureResult;
    evenCount: ShapeFeatureResult;
    range: ShapeFeatureResult;
    consecutivePairs: ShapeFeatureResult;
  };
  f4Temporal: TemporalDependenceResult;
  f5TriosDescriptive: TrioDescriptiveSummary;
}

export interface HolmFamilyEntry {
  familyId: PrimaryHolmFamilySummary['familyId'];
  modality: CanonicalModality;
  statisticName: string;
  observedValue: number;
  rawMcPValue: number;
  globalHolmAdjustedPValue: number;
  significantAtAlpha: boolean;
  mcEstimate: MonteCarloPValueEstimate;
}

export interface PrimaryHolmFamilySummary {
  familyId: 'F1_pearson_x2' | 'F1_max_abs_z' | 'F2_pair_dispersion' | 'F2_max_abs_z' | 'F4_temporal_intersection_sum';
  familyLabel: string;
  alpha: number;
  entries: HolmFamilyEntry[];
  anySignificantAfterHolm: boolean;
}

export interface BhSecondaryEntry {
  testId: string;
  modality: CanonicalModality;
  feature: ShapeFeatureResult['feature'];
  aspect: 'mean_two_sided' | 'distribution_chi2';
  exploratory: true;
  observedValue: number;
  rawMcPValue: number;
  bhAdjustedQValue: number;
  significantAtFdr: boolean;
  byAdjustedQValue: number;
  significantAtFdrBy: boolean;
  mcEstimate: MonteCarloPValueEstimate;
}

export interface SecondaryBhFdrSummary {
  fdrQ: number;
  totalSecondaryTests: number;
  exploratoryOnly: true;
  byNormalizationConstantCm: number;
  bhAssumptionNote: string;
  bySensitivityNote: string;
  entries: BhSecondaryEntry[];
  significantCountAfterBh: number;
  significantCountAfterBy: number;
}

export interface Q1InputVerification {
  q0SchemaVersion: string;
  q0ManifestSchemaVersion: string;
  normalizedDatasetPath: string;
  normalizedDatasetSha256: string;
  expectedNormalizedDatasetSha256: string | null;
  manifestPath: string;
  manifestSha256: string;
  expectedManifestSha256: string | null;
  rawCsvPath: string;
  rawCsvSha256FromManifest: string;
  rawCsvSha256Observed: string | null;
  rawCsvIntegrityChecked: boolean;
  totalDraws: number;
  drawIdSpan: { min: number; max: number };
  dateSpan: { min: string; max: string };
  canonicalModalities: CanonicalModality[];
  excludedModalitiesVerifiedAbsent: string[];
  zeroBallCountObserved: Record<CanonicalModality, number>;
  fortyFiveBallCountObserved: Record<CanonicalModality, number>;
}

export interface ValidatedQ0Input {
  dataset: NormalizedDataset;
  verification: Q1InputVerification;
}

export interface Q1AuditReport {
  schemaVersion: string;
  generatedAt: string;
  predictionGenerated: false;
  numberRecommendationsGenerated: false;
  scientificNotice: string;
  reproducibilityNote: string;
  inputs: Q1InputVerification;
  nullModel: Quini6NullModelSpec;
  simulationConfig: {
    algorithm: 'xoshiro128**';
    version: 'xoshiro128**-splitmix32-sha256-v1';
    samplingAlgorithm: typeof Q1_SAMPLING_ALGORITHM;
    rootSeed: string;
    replicatesPerModality: number;
    alpha: number;
    fdrQ: number;
    liveExternalHttpFetchesDuringRun: 0;
  };
  modalityResults: Record<CanonicalModality, ModalityQ1Result>;
  primaryMultiplicity: {
    method: 'holm_bonferroni_global_20_primary_tests';
    totalPrimaryTests: number;
    families: PrimaryHolmFamilySummary[];
    anyPrimaryDeviationAfterHolm: boolean;
  };
  secondaryExploratoryFdr: SecondaryBhFdrSummary;
  verdict: Q1Verdict;
  verdictRationale: string;
  limitations: string[];
}
