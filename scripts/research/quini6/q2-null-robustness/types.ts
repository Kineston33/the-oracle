import type { Q2PrimaryFamily } from '../q2/types.ts';

export const Q2_NR_SCHEMA_VERSION = 'quini6-q2-null-robustness-v0.1.0' as const;
export const Q2_NR_PROTOCOL_VERSION = 'v0.1.0' as const;
export const Q2_NR_REFERENCE_Q2_PROTOCOL = 'quini6-q2-v1.0.3' as const;
export const Q2_NR_ROOT_SEED = 'quini6-q2-null-robustness-v0.1.0' as const;

export const Q2_NR_DRAW_COUNT = 1683 as const;
export const Q2_NR_MIN_SIDE_DRAWS = 250 as const;
export const Q2_NR_MAX_LAG = 10 as const;
export const Q2_NR_ALPHA_005 = 0.05 as const;
export const Q2_NR_ALPHA_CONSERVATIVE = Q2_NR_ALPHA_005 / 8; // 0.00625

export const Q2_NR_DEFAULT_EVAL_SEQUENCES = 5000 as const;
export const Q2_NR_DEFAULT_UNIFORM_REF_REPLICATES = 20_000 as const;
export const Q2_NR_DEFAULT_SCENARIO_REF_REPLICATES = 10_000 as const;
export const Q2_NR_DEFAULT_ALT_OUTER_DATASETS = 300 as const;
export const Q2_NR_DEFAULT_ALT_INNER_REPLICATES = 199 as const;
export const Q2_NR_DEFAULT_BLOCK_SIZE = 16 as const;
export const Q2_NR_DEFAULT_OUTPUT_DIR = 'research/quini6/q2-null-robustness' as const;

export type NullHypothesisClass =
  | 'iid_uniform'
  | 'iid_stationary_nonuniform'
  | 'stationary_serially_dependent'
  | 'temporally_changing_marginals';

export type SizeCalibrationClass = 'CONSERVATIVE' | 'NOMINAL' | 'ANTI_CONSERVATIVE';

export interface StationaryGeneratorSpec {
  scenarioId: string;
  hypothesisClass: Exclude<NullHypothesisClass, 'temporally_changing_marginals'>;
  label: string;
  parameterSummary: string;
  weights: number[]; // length 46, strictly positive
  serialDependence:
    | null
    | {
        mechanism: 'uniform_partial_refresh_keep2' | 'weighted_sticky_renewal';
        persistenceProbability: number;
        theoreticalLag1BallAutocorrelation: number;
      };
  walleniusInclusionProbs: number[]; // pi_j under fixed weights
  varianceTraceRatioVsUniform: number; // sum(pi_j*(1-pi_j)) / (46 * p0*(1-p0))
  eigenvalueDispersionProxyVsUniform: number; // sum((pi_j*(1-pi_j)/(p0*(1-p0)))^2) / 46
  minInclusionProb: number;
  maxInclusionProb: number;
}

export interface FamilyEmpiricalCalibrationMetrics {
  family: Q2PrimaryFamily;
  referenceModel: 'iid_uniform_q2_v1.0.3' | 'independent_scenario_specific';
  referenceReplicates: number;
  evaluatedSequences: number;
  rejectionsAt005: number;
  empiricalFprAt005: number;
  seAt005: number;
  ci95At005: [number, number];
  classificationAt005: SizeCalibrationClass;
  rejectionsAt000625: number;
  empiricalFprAt000625: number;
  seAt000625: number;
  ci95At000625: [number, number];
  classificationAt000625: SizeCalibrationClass;
  observedStatSummary: {
    mean: number;
    sd: number;
    p95: number;
    p99375: number;
    max: number;
  };
  zeroVarianceOrUndefinedPairsTotal: number;
}

export interface ScenarioRobustnessEvaluation {
  spec: StationaryGeneratorSpec;
  evaluationSeed: string;
  scenarioSpecificRefSeed: string;
  familyAVsUniformRef: FamilyEmpiricalCalibrationMetrics;
  familyAVsScenarioSpecificRef: FamilyEmpiricalCalibrationMetrics;
  familyBVsUniformRef: FamilyEmpiricalCalibrationMetrics;
  familyBVsScenarioSpecificRef: FamilyEmpiricalCalibrationMetrics;
}

export type AlternativeCalibrationMethodId =
  | 'parametric_stationary_bootstrap'
  | 'unrestricted_contest_permutation'
  | 'circular_block_bootstrap_famA'
  | 'circular_block_bootstrap_uncentered_famB'
  | 'rademacher_block_wild_multiplier_famA';

export interface AlternativeCalibrationEvaluationRow {
  methodId: AlternativeCalibrationMethodId;
  methodLabel: string;
  familyEvaluated: Q2PrimaryFamily;
  dgpId: string;
  dgpHypothesisClass: Exclude<NullHypothesisClass, 'temporally_changing_marginals'>;
  blockSize: number | null;
  outerDatasets: number;
  innerReplicates: number;
  alpha: number;
  rejections: number;
  empiricalFpr: number;
  se: number;
  ci95: [number, number];
  sizeClassification: SizeCalibrationClass;
  exchangeabilityOrDependenceAssumptions: string;
  empiricalFinding: string;
}

export interface HypothesisDistinctionEntry {
  hypothesisId: NullHypothesisClass;
  title: string;
  definition: string;
  familyAExpectedBehaviorUnderUniformNull: string;
  familyBExpectedBehaviorUnderUniformNull: string;
  keyDistinctionNote: string;
}

export interface Q2NullRobustnessReport {
  schemaVersion: typeof Q2_NR_SCHEMA_VERSION;
  protocolVersion: typeof Q2_NR_PROTOCOL_VERSION;
  referenceQ2Protocol: typeof Q2_NR_REFERENCE_Q2_PROTOCOL;
  generatedAt: string;
  studyKind: 'SUPPLEMENTARY_SYNTHETIC_ROBUSTNESS_AUDIT';
  historicalConfirmatoryRerun: false;
  originalQ2ArtifactsModified: false;
  predictionGenerated: false;
  numberRecommendationsGenerated: false;
  liveExternalHttpFetchesDuringRun: 0;
  runtimeEnvironment: {
    nodeVersion: string;
    platform: string;
    arch: string;
    totalRuntimeMs: number;
  };
  simulationConfig: {
    rootSeed: string;
    uniformReferenceSeed: string;
    drawCountPerSequence: number;
    familyAMinSideDraws: number;
    familyBMaxLag: number;
    evaluatedSequencesPerScenario: number;
    uniformReferenceReplicates: number;
    scenarioSpecificReferenceReplicates: number;
    alpha005: number;
    alphaConservative000625: number;
    alternativeCalibrationOuterDatasets: number;
    alternativeCalibrationInnerReplicates: number;
    blockSizeForDependenceMethods: number;
    sizeClassificationRule: string;
  };
  nullModelAudit: {
    inspectedModules: string[];
    implementedNullModelSummary: string;
    familyADenominatorConstantVariance: number;
    familyBStudentizationSummary: string;
    hypothesesDistinguished: HypothesisDistinctionEntry[];
    assumptionsSupported: string[];
    assumptionsViolatedOrSensitive: string[];
    assumptionsUntestedInThisStudy: string[];
  };
  uniformReferenceSummary: {
    replicates: number;
    familyAStatSummary: { mean: number; sd: number; q95: number; q99375: number };
    familyBStatSummary: { mean: number; sd: number; q95: number; q99375: number };
  };
  scenarioResults: ScenarioRobustnessEvaluation[];
  alternativeCalibrationStudy: {
    methodologyNote: string;
    evaluations: AlternativeCalibrationEvaluationRow[];
    recommendedCalibrationMethodology: {
      summary: string;
      familyARecommendation: string;
      familyBRecommendation: string;
      preregisteredProtocolAmendmentProposal: string;
    };
  };
  scientificConclusions: string[];
  limitations: string[];
}
