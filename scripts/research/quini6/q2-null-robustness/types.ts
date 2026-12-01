import type { Q2PrimaryFamily } from '../q2/types.ts';
import type { ExactCovarianceSpectrumSummary } from './spectral.ts';

export const Q2_NR_SCHEMA_VERSION = 'quini6-q2-null-robustness-v0.1.0' as const;
export const Q2_NR_PROTOCOL_VERSION = 'v0.1.0' as const;
export const Q2_NR_V011_SCHEMA_VERSION = 'quini6-q2-null-robustness-v0.1.1' as const;
export const Q2_NR_V011_PROTOCOL_VERSION = 'v0.1.1' as const;
export const Q2_NR_REFERENCE_Q2_PROTOCOL = 'quini6-q2-v1.0.3' as const;
export const Q2_NR_ROOT_SEED = 'quini6-q2-null-robustness-v0.1.0' as const;
export const Q2_NR_V011_SENSITIVITY_SEED = 'quini6-q2-null-robustness-v0.1.1' as const;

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
export const Q2_NR_V011_OUTPUT_DIR = 'research/quini6/q2-null-robustness/v0.1.1' as const;
export const Q2_NR_V010_JSON_REL = 'research/quini6/q2-null-robustness/q2-null-robustness-report.json' as const;
export const Q2_NR_V010_MD_REL = 'research/quini6/q2-null-robustness/Q2-NULL-ROBUSTNESS-REPORT.md' as const;

export const Q2_NR_V011_BLOCK_SIZES = [8, 16, 32, 64] as const;
export const Q2_NR_V011_BLOCK_SENSITIVITY_OUTER = 1500 as const;
export const Q2_NR_V011_BLOCK_SENSITIVITY_INNER = 199 as const;
export const Q2_NR_V011_WALLENIUS_FIT_REPS = 500 as const;

export type NullHypothesisClass =
  | 'iid_uniform'
  | 'iid_stationary_nonuniform'
  | 'stationary_serially_dependent'
  | 'temporally_changing_marginals';

export type EpistemicSizeStatus =
  | 'EVIDENCE_OF_ANTI_CONSERVATISM'
  | 'EVIDENCE_OF_CONSERVATISM'
  | 'COMPATIBLE_WITH_NOMINAL';

/** Etiqueta interna v0.1.0 mantenida únicamente para compatibilidad de lectura histórica. */
export type LegacySizeCalibrationClass = 'CONSERVATIVE' | 'NOMINAL' | 'ANTI_CONSERVATIVE';

export type EvaluationHypothesisRole =
  | 'NULL_CALIBRATION'
  | 'ALTERNATIVE_DETECTION_POWER'
  | 'STATIONARY_CONSISTENCY_DIAGNOSTIC';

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
  exactCovarianceSpectrum: ExactCovarianceSpectrumSummary;
  minExactInclusionProb: number;
  maxExactInclusionProb: number;
}

export interface FamilyNullCalibrationMetrics {
  family: Q2PrimaryFamily;
  evaluationRole: 'NULL_CALIBRATION';
  referenceModel: 'iid_uniform_q2_v1.0.3' | 'independent_scenario_specific';
  referenceReplicates: number;
  evaluatedSequences: number;
  rejectionsAt005: number;
  empiricalFprAt005: number;
  seAt005: number;
  ci95At005: [number, number];
  wilsonWidthAt005: number;
  epistemicStatusAt005: EpistemicSizeStatus;
  rejectionsAt000625: number;
  empiricalFprAt000625: number;
  seAt000625: number;
  ci95At000625: [number, number];
  wilsonWidthAt000625: number;
  epistemicStatusAt000625: EpistemicSizeStatus;
  observedStatSummary: {
    mean: number;
    sd: number;
    p95: number;
    p99375: number;
    max: number;
  };
  zeroVarianceOrUndefinedPairsTotal: number;
}

export interface FamilyBAlternativePowerMetrics {
  family: 'B_temporal_dependence';
  evaluationRole: 'ALTERNATIVE_DETECTION_POWER';
  referenceModel: 'iid_uniform_q2_v1.0.3';
  referenceReplicates: number;
  evaluatedSequences: number;
  detectionsAt005: number;
  detectionRateAt005: number;
  seAt005: number;
  ci95At005: [number, number];
  detectionsAt000625: number;
  detectionRateAt000625: number;
  seAt000625: number;
  ci95At000625: [number, number];
  classification: 'ALTERNATIVE_POWER';
  observedStatSummary: {
    mean: number;
    sd: number;
    p95: number;
    p99375: number;
    max: number;
  };
  zeroVarianceOrUndefinedPairsTotal: number;
  interpretationNote: string;
}

export interface FamilyBNullScenarioRow {
  spec: StationaryGeneratorSpec;
  evaluationSeed: string;
  scenarioSpecificRefSeed: string;
  vsUniformRef: FamilyNullCalibrationMetrics;
  vsScenarioSpecificRef: FamilyNullCalibrationMetrics;
}

export interface FamilyBPowerScenarioRow {
  spec: StationaryGeneratorSpec;
  evaluationSeed: string;
  scenarioSpecificRefSeed: string;
  powerVsUniformRef: FamilyBAlternativePowerMetrics;
  nullCalibrationUnderTrueDependentReference: FamilyNullCalibrationMetrics;
}

export interface FamilyAScenarioRow {
  spec: StationaryGeneratorSpec;
  evaluationSeed: string;
  scenarioSpecificRefSeed: string;
  vsUniformRef: FamilyNullCalibrationMetrics;
  vsScenarioSpecificRef: FamilyNullCalibrationMetrics;
}

export type AlternativeCalibrationMethodId =
  | 'parametric_stationary_bootstrap'
  | 'unrestricted_contest_permutation'
  | 'circular_block_bootstrap_famA'
  | 'circular_block_bootstrap_uncentered_famB'
  | 'rademacher_block_wild_multiplier_famA';

export interface PilotAlternativeCalibrationRow {
  methodId: AlternativeCalibrationMethodId;
  methodLabel: string;
  familyEvaluated: Q2PrimaryFamily;
  evaluationRole: EvaluationHypothesisRole;
  dgpId: string;
  dgpHypothesisClass: Exclude<NullHypothesisClass, 'temporally_changing_marginals'>;
  blockSize: number | null;
  outerDatasets: number;
  innerReplicates: number;
  alpha: number;
  rejections: number;
  empiricalRate: number;
  se: number;
  ci95: [number, number];
  wilsonWidth: number;
  epistemicOrPowerClassification: EpistemicSizeStatus | 'ALTERNATIVE_POWER' | 'DIAGNOSTIC_ONLY';
  exchangeabilityOrDependenceAssumptions: string;
  empiricalFinding: string;
}

export interface RademacherBlockSensitivityCell {
  dgpId: string;
  dgpHypothesisClass: Exclude<NullHypothesisClass, 'temporally_changing_marginals'>;
  blockSize: number;
  numBlocks: number;
  outerDatasets: number;
  innerReplicates: number;
  alpha: number;
  rejections: number;
  empiricalFpr: number;
  se: number;
  ci95: [number, number];
  wilsonWidth: number;
  epistemicStatus: EpistemicSizeStatus;
  seed: string;
  assumptions: string;
  theoreticalMechanismNote: string;
}

export interface WalleniusProfileValidationRow {
  scenarioId: string;
  profileCategory: 'uniform' | 'moderate' | 'broad_heterogeneity' | 'extreme';
  drawCount: number;
  replicates: number;
  trueWeightRatio_0_to_45: number;
  estimatedRatioMean: number;
  estimatedRatioSd: number;
  relativeRatioBiasPct: number;
  maxNormalizedWeightRelativeBiasPct: number;
  maxAbsExactVsEmpiricalPiDiff: number;
  maxAbsExactVsManlyPiDiff: number;
  clippingTriggeredCount: number;
  estimationNote: string;
}

export interface IndependenceDistinctionConcept {
  conceptId:
    | 'iid'
    | 'exchangeability'
    | 'stationarity'
    | 'zero_autocorrelation_specific_lags'
    | 'general_serial_independence';
  label: string;
  formalDefinition: string;
  relationToOtherConcepts: string;
  implicationForPermutationAndFamilyB: string;
}

export interface HypothesisDistinctionEntry {
  hypothesisId: NullHypothesisClass;
  title: string;
  definition: string;
  familyARole: 'NULL_HYPOTHESIS' | 'ALTERNATIVE_HYPOTHESIS';
  familyBRole: 'NULL_HYPOTHESIS' | 'ALTERNATIVE_HYPOTHESIS';
  familyAExpectedBehaviorUnderUniformNull: string;
  familyBExpectedBehaviorUnderUniformNull: string;
  keyDistinctionNote: string;
}

export interface ArtifactChecksumRecord {
  relativePath: string;
  sha256: string;
  role: 'immutable_q2_confirmatory' | 'immutable_q0_input' | 'immutable_v010_audit' | 'v011_deliverable';
}

export interface Q2NullRobustnessV011Report {
  schemaVersion: typeof Q2_NR_V011_SCHEMA_VERSION;
  protocolVersion: typeof Q2_NR_V011_PROTOCOL_VERSION;
  predecessorVersion: typeof Q2_NR_PROTOCOL_VERSION;
  referenceQ2Protocol: typeof Q2_NR_REFERENCE_Q2_PROTOCOL;
  generatedAt: string;
  studyKind: 'SUPPLEMENTARY_METHODOLOGICAL_AND_ROBUSTNESS_REVISION';
  historicalConfirmatoryRerun: false;
  originalQ2ArtifactsModified: false;
  v010ArtifactsModified: false;
  predictionGenerated: false;
  numberRecommendationsGenerated: false;
  liveExternalHttpFetchesDuringRun: 0;
  runtimeEnvironment: {
    nodeVersion: string;
    platform: string;
    arch: string;
    v011ComputationRuntimeMs: number;
    v010HistoricalRuntimeMs: number;
  };
  provenanceAndImmutability: {
    v010SourceJsonPath: string;
    v010SourceJsonSha256: string;
    v010SourceMdSha256: string;
    preservedArtifacts: ArtifactChecksumRecord[];
  };
  familyHypothesisDefinitions: {
    familyA: {
      statistic: string;
      nullHypothesisH0A: string;
      alternativeHypothesisH1A: string;
      statusOfStationarySeriallyDependentDraws: string;
    };
    familyB: {
      statistic: string;
      nullHypothesisH0B: string;
      alternativeHypothesisH1B: string;
      statusOfStationarySeriallyDependentDraws: string;
    };
    hypothesesDistinguished: HypothesisDistinctionEntry[];
  };
  exchangeabilityAndPermutationLimits: {
    exactFiniteSampleCondition: string;
    conceptualDistinctions: IndependenceDistinctionConcept[];
    alternativesDetectedByPermutationAndFamilyB: string[];
    alternativesNotCoveredByExchangeabilityOrLag1To10: string[];
    familyBScopeStatement: string;
  };
  epistemicInferenceAndWilsonLimitations: {
    epistemicClassificationRule: string;
    whyWilsonInclusionDoesNotProveEquivalence: string;
    pilotPrecisionIllustrationAtM300: string;
    postHocEquivalenceMarginPolicy: string;
  };
  spectralCovarianceMethodology: {
    optionChosen: 'OPTION_B_EXACT_46X46_COVARIANCE_EIGENVALUES';
    mathematicalFormulation: string;
    uniformReferenceSpectrum: {
      sumInclusionProbs: number;
      covarianceTrace: number;
      nonZeroEigenvalueCount: number;
      uniformNonZeroEigenvalue: number;
      zeroEigenvalueCheck: number;
    };
  };
  primarySimulationPreservedFromV010: {
    rootSeed: string;
    uniformReferenceSeed: string;
    drawCountPerSequence: number;
    evaluatedSequencesPerScenario: number;
    uniformReferenceReplicates: number;
    scenarioSpecificReferenceReplicates: number;
    uniformReferenceSummary: {
      replicates: number;
      familyAStatSummary: { mean: number; sd: number; q95: number; q99375: number };
      familyBStatSummary: { mean: number; sd: number; q95: number; q99375: number };
    };
    familyANullCalibrationResults: FamilyAScenarioRow[];
    familyBNullCalibrationResults: FamilyBNullScenarioRow[];
    familyBSerialDependencePowerResults: FamilyBPowerScenarioRow[];
  };
  alternativeCalibrationPilotFromV010: {
    studyStatus: 'PILOT_STUDY';
    methodologyNote: string;
    nullCalibrationRows: PilotAlternativeCalibrationRow[];
    powerUnderSerialDependenceRows: PilotAlternativeCalibrationRow[];
    stationaryConsistencyDiagnosticRows: PilotAlternativeCalibrationRow[];
  };
  rademacherBlockSizeSensitivityStudy: {
    studyStatus: 'EXPLORATORY_SENSITIVITY_STUDY';
    methodologyNote: string;
    seedPrefix: string;
    blockSizesEvaluated: readonly number[];
    outerDatasetsPerCell: number;
    innerReplicatesPerDataset: number;
    cells: RademacherBlockSensitivityCell[];
    findingsAndTheoreticalTradeoff: string[];
    computationalAndPrecisionLimitations: string[];
  };
  walleniusWeightEstimationValidation: {
    estimatorFormula: string;
    identifiabilityProperty: string;
    isExactFiniteSampleMle: false;
    approximationNote: string;
    universalBootstrapValidityClaimed: false;
    nonUniversalityConditions: string[];
    syntheticValidationRows: WalleniusProfileValidationRow[];
  };
  holmBonferroniJointScope: {
    singleContrastDoesNotImplyGlobalFwerControl: true;
    explicitLimitationStatement: string;
    requiredJointSimulationBeforeQ2V2: {
      targetProtocol: string;
      jointDataGeneratingRequirements: string[];
      simultaneousCalibrationMechanics: string[];
      acceptanceCriteriaBeforeConfirmatoryExecution: string[];
    };
  };
  recommendations: {
    summary: string;
    familyARecommendation: string;
    familyBRecommendation: string;
    preregisteredProtocolAmendmentProposal: string;
  };
  scientificSummary: {
    demonstratedConclusions: string[];
    exploratoryConclusions: string[];
    unresolvedQuestions: string[];
  };
}
