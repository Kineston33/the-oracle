import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

import {
  runRademacherBlockSizeSensitivityStudy,
  runWalleniusWeightEstimationValidation,
} from './alternative-calibration.ts';
import {
  buildQ2NullRobustnessV011Report,
  renderQ2NullRobustnessV011Markdown,
} from './report.ts';
import {
  buildStationaryRobustnessScenarios,
  classifyEpistemicSizeStatus,
} from './simulator.ts';
import type {
  ArtifactChecksumRecord,
  FamilyAScenarioRow,
  FamilyBAlternativePowerMetrics,
  FamilyBNullScenarioRow,
  FamilyBPowerScenarioRow,
  FamilyNullCalibrationMetrics,
  LegacySizeCalibrationClass,
  PilotAlternativeCalibrationRow,
  Q2NullRobustnessV011Report,
  StationaryGeneratorSpec,
} from './types.ts';
import {
  Q2_NR_ALPHA_005,
  Q2_NR_ALPHA_CONSERVATIVE,
  Q2_NR_DRAW_COUNT,
  Q2_NR_V010_JSON_REL,
  Q2_NR_V010_MD_REL,
  Q2_NR_V011_BLOCK_SENSITIVITY_INNER,
  Q2_NR_V011_BLOCK_SENSITIVITY_OUTER,
  Q2_NR_V011_BLOCK_SIZES,
  Q2_NR_V011_OUTPUT_DIR,
  Q2_NR_V011_SENSITIVITY_SEED,
  Q2_NR_V011_WALLENIUS_FIT_REPS,
} from './types.ts';

interface LegacyV010Metrics {
  family: 'A_marginal_break' | 'B_temporal_dependence';
  referenceModel: 'iid_uniform_q2_v1.0.3' | 'independent_scenario_specific';
  referenceReplicates: number;
  evaluatedSequences: number;
  rejectionsAt005: number;
  empiricalFprAt005: number;
  seAt005: number;
  ci95At005: [number, number];
  classificationAt005: LegacySizeCalibrationClass;
  rejectionsAt000625: number;
  empiricalFprAt000625: number;
  seAt000625: number;
  ci95At000625: [number, number];
  classificationAt000625: LegacySizeCalibrationClass;
  observedStatSummary: {
    mean: number;
    sd: number;
    p95: number;
    p99375: number;
    max: number;
  };
  zeroVarianceOrUndefinedPairsTotal: number;
}

interface LegacyV010Report {
  schemaVersion: string;
  runtimeEnvironment: { totalRuntimeMs: number };
  simulationConfig: {
    rootSeed: string;
    uniformReferenceSeed: string;
    drawCountPerSequence: number;
    evaluatedSequencesPerScenario: number;
    uniformReferenceReplicates: number;
    scenarioSpecificReferenceReplicates: number;
  };
  uniformReferenceSummary: {
    replicates: number;
    familyAStatSummary: { mean: number; sd: number; q95: number; q99375: number };
    familyBStatSummary: { mean: number; sd: number; q95: number; q99375: number };
  };
  scenarioResults: Array<{
    spec: { scenarioId: string };
    evaluationSeed: string;
    scenarioSpecificRefSeed: string;
    familyAVsUniformRef: LegacyV010Metrics;
    familyAVsScenarioSpecificRef: LegacyV010Metrics;
    familyBVsUniformRef: LegacyV010Metrics;
    familyBVsScenarioSpecificRef: LegacyV010Metrics;
  }>;
  alternativeCalibrationStudy: {
    evaluations: Array<{
      methodId: PilotAlternativeCalibrationRow['methodId'];
      methodLabel: string;
      familyEvaluated: 'A_marginal_break' | 'B_temporal_dependence';
      dgpId: string;
      dgpHypothesisClass: StationaryGeneratorSpec['hypothesisClass'];
      blockSize: number | null;
      outerDatasets: number;
      innerReplicates: number;
      alpha: number;
      rejections: number;
      empiricalFpr: number;
      se: number;
      ci95: [number, number];
      sizeClassification: LegacySizeCalibrationClass;
      exchangeabilityOrDependenceAssumptions: string;
      empiricalFinding: string;
    }>;
  };
}

function sha256OfBuffer(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

async function hashFileIfExists(
  repoRoot: string,
  relativePath: string,
  role: ArtifactChecksumRecord['role'],
): Promise<ArtifactChecksumRecord | null> {
  const abs = path.resolve(repoRoot, relativePath);
  if (!existsSync(abs)) return null;
  const buf = await readFile(abs);
  return { relativePath, sha256: sha256OfBuffer(buf), role };
}

export function convertLegacyToNullMetrics(m: LegacyV010Metrics): FamilyNullCalibrationMetrics {
  return {
    family: m.family,
    evaluationRole: 'NULL_CALIBRATION',
    referenceModel: m.referenceModel,
    referenceReplicates: m.referenceReplicates,
    evaluatedSequences: m.evaluatedSequences,
    rejectionsAt005: m.rejectionsAt005,
    empiricalFprAt005: m.empiricalFprAt005,
    seAt005: m.seAt005,
    ci95At005: m.ci95At005,
    wilsonWidthAt005: m.ci95At005[1] - m.ci95At005[0],
    epistemicStatusAt005: classifyEpistemicSizeStatus(m.ci95At005, Q2_NR_ALPHA_005),
    rejectionsAt000625: m.rejectionsAt000625,
    empiricalFprAt000625: m.empiricalFprAt000625,
    seAt000625: m.seAt000625,
    ci95At000625: m.ci95At000625,
    wilsonWidthAt000625: m.ci95At000625[1] - m.ci95At000625[0],
    epistemicStatusAt000625: classifyEpistemicSizeStatus(m.ci95At000625, Q2_NR_ALPHA_CONSERVATIVE),
    observedStatSummary: m.observedStatSummary,
    zeroVarianceOrUndefinedPairsTotal: m.zeroVarianceOrUndefinedPairsTotal,
  };
}

export function convertLegacyFamilyBDependentToPower(
  m: LegacyV010Metrics,
): FamilyBAlternativePowerMetrics {
  return {
    family: 'B_temporal_dependence',
    evaluationRole: 'ALTERNATIVE_DETECTION_POWER',
    referenceModel: 'iid_uniform_q2_v1.0.3',
    referenceReplicates: m.referenceReplicates,
    evaluatedSequences: m.evaluatedSequences,
    detectionsAt005: m.rejectionsAt005,
    detectionRateAt005: m.empiricalFprAt005,
    seAt005: m.seAt005,
    ci95At005: m.ci95At005,
    detectionsAt000625: m.rejectionsAt000625,
    detectionRateAt000625: m.empiricalFprAt000625,
    seAt000625: m.seAt000625,
    ci95At000625: m.ci95At000625,
    classification: 'ALTERNATIVE_POWER',
    observedStatSummary: m.observedStatSummary,
    zeroVarianceOrUndefinedPairsTotal: m.zeroVarianceOrUndefinedPairsTotal,
    interpretationNote:
      'Escenario perteneciente a H1_B (dependencia serial deliberada); la tasa mide potencia de detección frente a la alternativa temporal, nunca falsos positivos ni anticonservadurismo.',
  };
}

export function reclassifyLegacyPilotEvaluations(
  evaluations: LegacyV010Report['alternativeCalibrationStudy']['evaluations'],
): {
  nullCalibrationRows: PilotAlternativeCalibrationRow[];
  powerUnderSerialDependenceRows: PilotAlternativeCalibrationRow[];
  stationaryConsistencyDiagnosticRows: PilotAlternativeCalibrationRow[];
} {
  const nullCalibrationRows: PilotAlternativeCalibrationRow[] = [];
  const powerUnderSerialDependenceRows: PilotAlternativeCalibrationRow[] = [];
  const stationaryConsistencyDiagnosticRows: PilotAlternativeCalibrationRow[] = [];

  for (const row of evaluations) {
    const width = row.ci95[1] - row.ci95[0];
    if (row.methodId === 'circular_block_bootstrap_uncentered_famB') {
      stationaryConsistencyDiagnosticRows.push({
        methodId: row.methodId,
        methodLabel: row.methodLabel,
        familyEvaluated: row.familyEvaluated,
        evaluationRole: 'STATIONARY_CONSISTENCY_DIAGNOSTIC',
        dgpId: row.dgpId,
        dgpHypothesisClass: row.dgpHypothesisClass,
        blockSize: row.blockSize,
        outerDatasets: row.outerDatasets,
        innerReplicates: row.innerReplicates,
        alpha: row.alpha,
        rejections: row.rejections,
        empiricalRate: row.empiricalFpr,
        se: row.se,
        ci95: row.ci95,
        wilsonWidth: width,
        epistemicOrPowerClassification: 'DIAGNOSTIC_ONLY',
        exchangeabilityOrDependenceAssumptions: row.exchangeabilityOrDependenceAssumptions,
        empiricalFinding:
          'Diagnóstico metodológico: al remuestrear bloques sin centrar en r_hat, conserva rho_k intrabloque y no contrasta H0_B: rho_k = 0.',
      });
      continue;
    }

    const isFamBAlternative =
      row.familyEvaluated === 'B_temporal_dependence' &&
      row.dgpHypothesisClass === 'stationary_serially_dependent';

    if (isFamBAlternative) {
      powerUnderSerialDependenceRows.push({
        methodId: row.methodId,
        methodLabel: row.methodLabel,
        familyEvaluated: row.familyEvaluated,
        evaluationRole: 'ALTERNATIVE_DETECTION_POWER',
        dgpId: row.dgpId,
        dgpHypothesisClass: row.dgpHypothesisClass,
        blockSize: row.blockSize,
        outerDatasets: row.outerDatasets,
        innerReplicates: row.innerReplicates,
        alpha: row.alpha,
        rejections: row.rejections,
        empiricalRate: row.empiricalFpr,
        se: row.se,
        ci95: row.ci95,
        wilsonWidth: width,
        epistemicOrPowerClassification: 'ALTERNATIVE_POWER',
        exchangeabilityOrDependenceAssumptions: row.exchangeabilityOrDependenceAssumptions,
        empiricalFinding:
          'Potencia de detección bajo H1_B (dependencia serial real): tasa de rechazo observada frente a su alternativa temporal.',
      });
      continue;
    }

    const epistemic = classifyEpistemicSizeStatus(row.ci95, row.alpha);
    const updatedFinding =
      epistemic === 'EVIDENCE_OF_ANTI_CONSERVATISM'
        ? `Evidencia estadística de anticonservadurismo (${row.empiricalFpr.toFixed(4)} > alpha=${row.alpha}): el método falla bajo este régimen.`
        : epistemic === 'EVIDENCE_OF_CONSERVATISM'
          ? `Evidencia estadística de conservadurismo (${row.empiricalFpr.toFixed(4)} < alpha=${row.alpha}): subrechazo sistemático.`
          : `Piloto M=${row.outerDatasets} compatible con alpha=${row.alpha} (IC ancho ${width.toFixed(4)}), insuficiente para demostrar equivalencia estadística.`;

    const updatedAssumptions =
      row.methodId === 'unrestricted_contest_permutation'
        ? 'Exactitud finita estricta bajo intercambiabilidad de concursos completos condicionada al multiconjunto observado; inválida bajo estacionariedad no intercambiable.'
        : row.exchangeabilityOrDependenceAssumptions;

    nullCalibrationRows.push({
      methodId: row.methodId,
      methodLabel: row.methodLabel,
      familyEvaluated: row.familyEvaluated,
      evaluationRole: 'NULL_CALIBRATION',
      dgpId: row.dgpId,
      dgpHypothesisClass: row.dgpHypothesisClass,
      blockSize: row.blockSize,
      outerDatasets: row.outerDatasets,
      innerReplicates: row.innerReplicates,
      alpha: row.alpha,
      rejections: row.rejections,
      empiricalRate: row.empiricalFpr,
      se: row.se,
      ci95: row.ci95,
      wilsonWidth: width,
      epistemicOrPowerClassification: epistemic,
      exchangeabilityOrDependenceAssumptions: updatedAssumptions,
      empiricalFinding: updatedFinding,
    });
  }

  return {
    nullCalibrationRows,
    powerUnderSerialDependenceRows,
    stationaryConsistencyDiagnosticRows,
  };
}

export interface RunQ2NullRobustnessV011Options {
  repoRoot: string;
  outputDir?: string;
  sensitivitySeed?: string;
  blockSensitivityOuter?: number;
  blockSensitivityInner?: number;
  blockSizes?: readonly number[];
  walleniusFitReps?: number;
  writeArtifacts?: boolean;
  onProgress?: (msg: string) => void;
}

export async function runQ2NullRobustnessV011(
  options: RunQ2NullRobustnessV011Options,
): Promise<{ report: Q2NullRobustnessV011Report; jsonPath: string; mdPath: string }> {
  const {
    repoRoot,
    outputDir = Q2_NR_V011_OUTPUT_DIR,
    sensitivitySeed = Q2_NR_V011_SENSITIVITY_SEED,
    blockSensitivityOuter = Q2_NR_V011_BLOCK_SENSITIVITY_OUTER,
    blockSensitivityInner = Q2_NR_V011_BLOCK_SENSITIVITY_INNER,
    blockSizes = Q2_NR_V011_BLOCK_SIZES,
    walleniusFitReps = Q2_NR_V011_WALLENIUS_FIT_REPS,
    writeArtifacts = true,
    onProgress,
  } = options;

  const t0 = performance.now();

  const v010JsonPath = path.resolve(repoRoot, Q2_NR_V010_JSON_REL);
  const v010MdPath = path.resolve(repoRoot, Q2_NR_V010_MD_REL);
  const v010JsonBuf = await readFile(v010JsonPath);
  const v010MdBuf = await readFile(v010MdPath);
  const v010JsonSha256 = sha256OfBuffer(v010JsonBuf);
  const v010MdSha256 = sha256OfBuffer(v010MdBuf);

  const legacy = JSON.parse(v010JsonBuf.toString('utf8')) as LegacyV010Report;
  if (legacy.schemaVersion !== 'quini6-q2-null-robustness-v0.1.0') {
    throw new Error(`Esquema inesperado en v0.1.0 fuente: ${legacy.schemaVersion}`);
  }

  onProgress?.('[v0.1.1] Calculando espectro exacto 46x46 (Opción B) y reclasificando resultados v0.1.0...');
  const freshSpecs = buildStationaryRobustnessScenarios();
  const specMap = new Map(freshSpecs.map((s) => [s.scenarioId, s]));

  const familyARows: FamilyAScenarioRow[] = [];
  const familyBNullRows: FamilyBNullScenarioRow[] = [];
  const familyBPowerRows: FamilyBPowerScenarioRow[] = [];

  for (const row of legacy.scenarioResults) {
    const spec = specMap.get(row.spec.scenarioId);
    if (!spec) {
      throw new Error(`Escenario no encontrado en especificación: ${row.spec.scenarioId}`);
    }

    familyARows.push({
      spec,
      evaluationSeed: row.evaluationSeed,
      scenarioSpecificRefSeed: row.scenarioSpecificRefSeed,
      vsUniformRef: convertLegacyToNullMetrics(row.familyAVsUniformRef),
      vsScenarioSpecificRef: convertLegacyToNullMetrics(row.familyAVsScenarioSpecificRef),
    });

    if (spec.hypothesisClass === 'stationary_serially_dependent') {
      familyBPowerRows.push({
        spec,
        evaluationSeed: row.evaluationSeed,
        scenarioSpecificRefSeed: row.scenarioSpecificRefSeed,
        powerVsUniformRef: convertLegacyFamilyBDependentToPower(row.familyBVsUniformRef),
        nullCalibrationUnderTrueDependentReference: convertLegacyToNullMetrics(
          row.familyBVsScenarioSpecificRef,
        ),
      });
    } else {
      familyBNullRows.push({
        spec,
        evaluationSeed: row.evaluationSeed,
        scenarioSpecificRefSeed: row.scenarioSpecificRefSeed,
        vsUniformRef: convertLegacyToNullMetrics(row.familyBVsUniformRef),
        vsScenarioSpecificRef: convertLegacyToNullMetrics(row.familyBVsScenarioSpecificRef),
      });
    }
  }

  const pilot = reclassifyLegacyPilotEvaluations(legacy.alternativeCalibrationStudy.evaluations);

  // Sensibilidad Rademacher b={8,16,32,64} en los 5 escenarios requeridos
  const sensitivityTargetIds = [
    'uniform_baseline',
    'split_23_w2.00_23_w0.50',
    'single_extreme_w8.00',
    'dep_stat_uniform_partial_refresh',
    'dep_stat_nonuniform_sticky_3x3',
  ];
  const sensitivitySpecs = sensitivityTargetIds.map((id) => specMap.get(id)!);
  const blockSensitivityCells = runRademacherBlockSizeSensitivityStudy({
    targetSpecs: sensitivitySpecs,
    rootSeed: sensitivitySeed,
    blockSizes,
    drawCount: Q2_NR_DRAW_COUNT,
    outerDatasets: blockSensitivityOuter,
    innerReplicates: blockSensitivityInner,
    onProgress,
  });

  // Validación sintética de recuperación de pesos Wallenius (N=1683)
  onProgress?.(`[v0.1.1] Ejecutando validación sintética de estimación Manly-Wallenius (R=${walleniusFitReps}, N=${Q2_NR_DRAW_COUNT})...`);
  const walleniusIds = [
    'uniform_baseline',
    'single_ball_w2.00',
    'three_balls_w3.00',
    'split_23_w2.00_23_w0.50',
    'single_extreme_w8.00',
    'linear_gradient_w0.25_to_4.00',
  ];
  const walleniusValidationRows = runWalleniusWeightEstimationValidation({
    specs: walleniusIds.map((id) => specMap.get(id)!),
    rootSeed: sensitivitySeed,
    drawCount: Q2_NR_DRAW_COUNT,
    replicates: walleniusFitReps,
  });

  const preservedCandidates = await Promise.all([
    hashFileIfExists(repoRoot, Q2_NR_V010_JSON_REL, 'immutable_v010_audit'),
    hashFileIfExists(repoRoot, Q2_NR_V010_MD_REL, 'immutable_v010_audit'),
    hashFileIfExists(repoRoot, 'research/quini6/manifest.json', 'immutable_q0_input'),
    hashFileIfExists(repoRoot, 'research/quini6/normalized/quini6-draws.json', 'immutable_q0_input'),
    hashFileIfExists(repoRoot, 'research/quini6/audit/q0-audit-report.json', 'immutable_q0_input'),
    hashFileIfExists(repoRoot, 'research/quini6/q2/q2-report.json', 'immutable_q2_confirmatory'),
    hashFileIfExists(repoRoot, 'research/quini6/q2/Q2-REPORT.md', 'immutable_q2_confirmatory'),
  ]);
  const preservedArtifacts = preservedCandidates.filter(
    (x): x is ArtifactChecksumRecord => x !== null,
  );

  const v011ComputationRuntimeMs = performance.now() - t0;

  const report = buildQ2NullRobustnessV011Report({
    v010JsonSha256,
    v010MdSha256,
    preservedArtifacts,
    v010HistoricalRuntimeMs: legacy.runtimeEnvironment.totalRuntimeMs,
    v011ComputationRuntimeMs,
    v010RootSeed: legacy.simulationConfig.rootSeed,
    v010UniformRefSeed: legacy.simulationConfig.uniformReferenceSeed,
    v010UniformRefSummary: legacy.uniformReferenceSummary,
    drawCountPerSequence: legacy.simulationConfig.drawCountPerSequence,
    evaluatedSequencesPerScenario: legacy.simulationConfig.evaluatedSequencesPerScenario,
    uniformReferenceReplicates: legacy.simulationConfig.uniformReferenceReplicates,
    scenarioSpecificReferenceReplicates:
      legacy.simulationConfig.scenarioSpecificReferenceReplicates,
    familyARows,
    familyBNullRows,
    familyBPowerRows,
    pilotNullRows: pilot.nullCalibrationRows,
    pilotPowerRows: pilot.powerUnderSerialDependenceRows,
    pilotDiagnosticRows: pilot.stationaryConsistencyDiagnosticRows,
    blockSensitivityCells,
    walleniusValidationRows,
    blockSensitivityOuter,
    blockSensitivityInner,
    blockSizesEvaluated: blockSizes,
  });

  const outAbs = path.resolve(repoRoot, outputDir);
  const jsonPath = path.join(outAbs, 'q2-null-robustness-report.json');
  const mdPath = path.join(outAbs, 'Q2-NULL-ROBUSTNESS-REPORT.md');

  if (writeArtifacts) {
    await mkdir(outAbs, { recursive: true });
    await writeFile(jsonPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
    await writeFile(mdPath, renderQ2NullRobustnessV011Markdown(report), 'utf8');
  }

  return { report, jsonPath, mdPath };
}

async function main(): Promise<void> {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
  const res = await runQ2NullRobustnessV011({
    repoRoot,
    onProgress: (msg) => process.stdout.write(`${msg}\n`),
  });
  process.stdout.write(
    `[Q2-NULL-ROBUSTNESS v0.1.1] Completado en ${(res.report.runtimeEnvironment.v011ComputationRuntimeMs / 1000).toFixed(1)}s | Salidas: ${res.jsonPath}, ${res.mdPath}\n`,
  );
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  main().catch((err) => {
    process.stderr.write(
      `ERROR FATAL Q2-NULL-ROBUSTNESS v0.1.1: ${err instanceof Error ? err.message : String(err)}\n`,
    );
    process.exitCode = 1;
  });
}
