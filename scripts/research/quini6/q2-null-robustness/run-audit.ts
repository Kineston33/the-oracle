import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

import { Xoshiro128StarStar } from '../q1/prng.ts';
import {
  computeFamilyAMaxDFast,
  computeFamilyBMaxAbsZFast,
  createFamilyAWorkspace,
  createFamilyBWorkspace,
} from '../q2/statistics.ts';
import {
  runAlternativeCalibrationStudy,
  runRademacherBlockSizeSensitivityStudy,
  runWalleniusWeightEstimationValidation,
} from './alternative-calibration.ts';
import {
  buildQ2NullRobustnessV011Report,
  renderQ2NullRobustnessV011Markdown,
} from './report.ts';
import {
  assertValidSixBallSequence,
  buildSharedUniformReferences,
  buildStationaryRobustnessScenarios,
  createStationaryScratch,
  evaluateObservedStatsAsNullCalibration,
  generateSortedScenarioReferenceDistribution,
  generateStationarySequenceInto,
  summarizeSortedStats,
} from './simulator.ts';
import type {
  FamilyAScenarioRow,
  FamilyBNullScenarioRow,
  FamilyBPowerScenarioRow,
  Q2NullRobustnessV011Report,
} from './types.ts';
import {
  Q2_NR_DEFAULT_ALT_INNER_REPLICATES,
  Q2_NR_DEFAULT_ALT_OUTER_DATASETS,
  Q2_NR_DEFAULT_BLOCK_SIZE,
  Q2_NR_DEFAULT_EVAL_SEQUENCES,
  Q2_NR_DEFAULT_SCENARIO_REF_REPLICATES,
  Q2_NR_DEFAULT_UNIFORM_REF_REPLICATES,
  Q2_NR_DRAW_COUNT,
  Q2_NR_MAX_LAG,
  Q2_NR_MIN_SIDE_DRAWS,
  Q2_NR_ROOT_SEED,
  Q2_NR_V010_JSON_REL,
  Q2_NR_V011_BLOCK_SENSITIVITY_INNER,
  Q2_NR_V011_BLOCK_SENSITIVITY_OUTER,
  Q2_NR_V011_BLOCK_SIZES,
  Q2_NR_V011_OUTPUT_DIR,
  Q2_NR_V011_SENSITIVITY_SEED,
  Q2_NR_V011_WALLENIUS_FIT_REPS,
} from './types.ts';

export interface RunQ2NullRobustnessOptions {
  repoRoot: string;
  outputDir?: string;
  rootSeed?: string;
  drawCount?: number;
  evalSequencesPerScenario?: number;
  uniformRefReplicates?: number;
  scenarioRefReplicates?: number;
  outerAltDatasets?: number;
  innerAltReplicates?: number;
  blockSize?: number;
  blockSensitivityOuter?: number;
  blockSensitivityInner?: number;
  walleniusFitReps?: number;
  writeArtifacts?: boolean;
  onProgress?: (message: string) => void;
}

export async function runQ2NullRobustnessAudit(
  options: RunQ2NullRobustnessOptions,
): Promise<{ report: Q2NullRobustnessV011Report; jsonPath: string; mdPath: string }> {
  const {
    repoRoot,
    outputDir = Q2_NR_V011_OUTPUT_DIR,
    rootSeed = Q2_NR_ROOT_SEED,
    drawCount = Q2_NR_DRAW_COUNT,
    evalSequencesPerScenario = Q2_NR_DEFAULT_EVAL_SEQUENCES,
    uniformRefReplicates = Q2_NR_DEFAULT_UNIFORM_REF_REPLICATES,
    scenarioRefReplicates = Q2_NR_DEFAULT_SCENARIO_REF_REPLICATES,
    outerAltDatasets = Q2_NR_DEFAULT_ALT_OUTER_DATASETS,
    innerAltReplicates = Q2_NR_DEFAULT_ALT_INNER_REPLICATES,
    blockSize = Q2_NR_DEFAULT_BLOCK_SIZE,
    blockSensitivityOuter = Q2_NR_V011_BLOCK_SENSITIVITY_OUTER,
    blockSensitivityInner = Q2_NR_V011_BLOCK_SENSITIVITY_INNER,
    walleniusFitReps = Q2_NR_V011_WALLENIUS_FIT_REPS,
    writeArtifacts = true,
    onProgress,
  } = options;

  const totalStart = performance.now();
  const minSideDraws = Math.min(Q2_NR_MIN_SIDE_DRAWS, Math.floor(drawCount / 3));
  const maxLag = Q2_NR_MAX_LAG;

  const uniformRefSeed = `${rootSeed}:uniform_ref`;
  onProgress?.(`[Sec 4] Generando referencia IID uniforme (R=${uniformRefReplicates})...`);
  const { uniformRefA, uniformRefB } = buildSharedUniformReferences({
    seed: uniformRefSeed,
    replicates: uniformRefReplicates,
    drawCount,
    minSideDraws,
    maxLag,
  });

  const scenarios = buildStationaryRobustnessScenarios();
  const drawsFlat = new Uint8Array(drawCount * 6);
  const rowViews = Array.from({ length: drawCount }, (_, t) =>
    drawsFlat.subarray(t * 6, t * 6 + 6),
  );
  const wsA = createFamilyAWorkspace(drawCount);
  const wsB = createFamilyBWorkspace(drawCount, maxLag);

  const familyARows: FamilyAScenarioRow[] = [];
  const familyBNullRows: FamilyBNullScenarioRow[] = [];
  const familyBPowerRows: FamilyBPowerScenarioRow[] = [];

  for (const spec of scenarios) {
    onProgress?.(
      `[Sec 4] Evaluando ${spec.scenarioId} (M_eval=${evalSequencesPerScenario}, R_spec=${scenarioRefReplicates})...`,
    );
    const evalSeed = `${rootSeed}:eval:${spec.scenarioId}`;
    const specRefSeed = `${rootSeed}:spec_ref:${spec.scenarioId}`;
    const scratch = createStationaryScratch(spec.weights);

    const specRefA = generateSortedScenarioReferenceDistribution({
      spec,
      family: 'A_marginal_break',
      drawCount,
      replicates: scenarioRefReplicates,
      seed: `${specRefSeed}:A`,
      minSideDraws,
      maxLag,
    });
    const specRefB = generateSortedScenarioReferenceDistribution({
      spec,
      family: 'B_temporal_dependence',
      drawCount,
      replicates: scenarioRefReplicates,
      seed: `${specRefSeed}:B`,
      minSideDraws,
      maxLag,
    });

    const evalRng = new Xoshiro128StarStar(evalSeed);
    const statsA = new Float64Array(evalSequencesPerScenario);
    const statsB = new Float64Array(evalSequencesPerScenario);
    let zeroVarianceTotal = 0;

    for (let m = 0; m < evalSequencesPerScenario; m += 1) {
      generateStationarySequenceInto(evalRng, spec, drawCount, rowViews, scratch);
      assertValidSixBallSequence(drawsFlat, drawCount);
      statsA[m] = computeFamilyAMaxDFast(drawsFlat, drawCount, minSideDraws, wsA).maxD;
      const bRes = computeFamilyBMaxAbsZFast(drawsFlat, drawCount, maxLag, wsB, false);
      statsB[m] = bRes.maxAbsZ;
      zeroVarianceTotal += bRes.undefinedOrZeroVarianceCount;
    }

    const evalA = evaluateObservedStatsAsNullCalibration({
      family: 'A_marginal_break',
      stats: statsA,
      zeroVarianceTotal: 0,
      uniformSortedRef: uniformRefA,
      scenarioSortedRef: specRefA,
    });
    familyARows.push({
      spec,
      evaluationSeed: evalSeed,
      scenarioSpecificRefSeed: specRefSeed,
      vsUniformRef: evalA.vsUniform,
      vsScenarioSpecificRef: evalA.vsScenarioSpecific,
    });

    const evalB = evaluateObservedStatsAsNullCalibration({
      family: 'B_temporal_dependence',
      stats: statsB,
      zeroVarianceTotal,
      uniformSortedRef: uniformRefB,
      scenarioSortedRef: specRefB,
    });

    if (spec.hypothesisClass === 'stationary_serially_dependent') {
      familyBPowerRows.push({
        spec,
        evaluationSeed: evalSeed,
        scenarioSpecificRefSeed: specRefSeed,
        powerVsUniformRef: {
          family: 'B_temporal_dependence',
          evaluationRole: 'ALTERNATIVE_DETECTION_POWER',
          referenceModel: 'iid_uniform_q2_v1.0.3',
          referenceReplicates: uniformRefB.length,
          evaluatedSequences: evalSequencesPerScenario,
          detectionsAt005: evalB.vsUniform.rejectionsAt005,
          detectionRateAt005: evalB.vsUniform.empiricalFprAt005,
          seAt005: evalB.vsUniform.seAt005,
          ci95At005: evalB.vsUniform.ci95At005,
          detectionsAt000625: evalB.vsUniform.rejectionsAt000625,
          detectionRateAt000625: evalB.vsUniform.empiricalFprAt000625,
          seAt000625: evalB.vsUniform.seAt000625,
          ci95At000625: evalB.vsUniform.ci95At000625,
          classification: 'ALTERNATIVE_POWER',
          observedStatSummary: evalB.vsUniform.observedStatSummary,
          zeroVarianceOrUndefinedPairsTotal: zeroVarianceTotal,
          interpretationNote:
            'Escenario perteneciente a H1_B (dependencia serial deliberada); mide potencia de detección, nunca FPR.',
        },
        nullCalibrationUnderTrueDependentReference: evalB.vsScenarioSpecific,
      });
    } else {
      familyBNullRows.push({
        spec,
        evaluationSeed: evalSeed,
        scenarioSpecificRefSeed: specRefSeed,
        vsUniformRef: evalB.vsUniform,
        vsScenarioSpecificRef: evalB.vsScenarioSpecific,
      });
    }
  }

  const altTargetIds = new Set([
    'uniform_baseline',
    'split_23_w2.00_23_w0.50',
    'single_extreme_w8.00',
    'dep_stat_uniform_partial_refresh',
  ]);
  const altTargetSpecs = scenarios.filter((s) => altTargetIds.has(s.scenarioId));
  const pilotEvaluations = runAlternativeCalibrationStudy({
    targetSpecs: altTargetSpecs,
    rootSeed,
    drawCount,
    outerDatasets: outerAltDatasets,
    innerReplicates: innerAltReplicates,
    blockSize,
    minSideDraws,
    maxLag,
    onProgress,
  });

  const sensitivityTargetIds = new Set([
    'uniform_baseline',
    'split_23_w2.00_23_w0.50',
    'single_extreme_w8.00',
    'dep_stat_uniform_partial_refresh',
    'dep_stat_nonuniform_sticky_3x3',
  ]);
  const sensitivitySpecs = scenarios.filter((s) => sensitivityTargetIds.has(s.scenarioId));
  const blockSensitivityCells = runRademacherBlockSizeSensitivityStudy({
    targetSpecs: sensitivitySpecs,
    rootSeed: `${rootSeed}:v011`,
    blockSizes: Q2_NR_V011_BLOCK_SIZES,
    drawCount,
    outerDatasets: blockSensitivityOuter,
    innerReplicates: blockSensitivityInner,
    minSideDraws,
    onProgress,
  });

  const walleniusIds = new Set([
    'uniform_baseline',
    'single_ball_w2.00',
    'three_balls_w3.00',
    'split_23_w2.00_23_w0.50',
    'single_extreme_w8.00',
    'linear_gradient_w0.25_to_4.00',
  ]);
  const walleniusValidationRows = runWalleniusWeightEstimationValidation({
    specs: scenarios.filter((s) => walleniusIds.has(s.scenarioId)),
    rootSeed: `${rootSeed}:${Q2_NR_V011_SENSITIVITY_SEED}`,
    drawCount,
    replicates: walleniusFitReps,
  });

  const qA = summarizeSortedStats(uniformRefA);
  const qB = summarizeSortedStats(uniformRefB);
  const totalRuntimeMs = performance.now() - totalStart;

  const report = buildQ2NullRobustnessV011Report({
    v010JsonSha256: 'synthetic-rerun-mode',
    v010MdSha256: 'synthetic-rerun-mode',
    preservedArtifacts: [
      { relativePath: Q2_NR_V010_JSON_REL, sha256: 'not-overwritten', role: 'immutable_v010_audit' },
    ],
    v010HistoricalRuntimeMs: totalRuntimeMs,
    v011ComputationRuntimeMs: totalRuntimeMs,
    v010RootSeed: rootSeed,
    v010UniformRefSeed: uniformRefSeed,
    v010UniformRefSummary: {
      replicates: uniformRefA.length,
      familyAStatSummary: { mean: qA.mean, sd: qA.sd, q95: qA.p95, q99375: qA.p99375 },
      familyBStatSummary: { mean: qB.mean, sd: qB.sd, q95: qB.p95, q99375: qB.p99375 },
    },
    drawCountPerSequence: drawCount,
    evaluatedSequencesPerScenario: evalSequencesPerScenario,
    uniformReferenceReplicates: uniformRefA.length,
    scenarioSpecificReferenceReplicates: scenarioRefReplicates,
    familyARows,
    familyBNullRows,
    familyBPowerRows,
    pilotNullRows: pilotEvaluations.filter((r) => r.evaluationRole === 'NULL_CALIBRATION'),
    pilotPowerRows: pilotEvaluations.filter(
      (r) => r.evaluationRole === 'ALTERNATIVE_DETECTION_POWER',
    ),
    pilotDiagnosticRows: pilotEvaluations.filter(
      (r) => r.evaluationRole === 'STATIONARY_CONSISTENCY_DIAGNOSTIC',
    ),
    blockSensitivityCells,
    walleniusValidationRows,
    blockSensitivityOuter,
    blockSensitivityInner,
    blockSizesEvaluated: Q2_NR_V011_BLOCK_SIZES,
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
  const res = await runQ2NullRobustnessAudit({
    repoRoot,
    onProgress: (msg) => process.stdout.write(`${msg}\n`),
  });
  process.stdout.write(
    `[Q2-NULL-ROBUSTNESS] Completado en ${(res.report.runtimeEnvironment.v011ComputationRuntimeMs / 1000).toFixed(1)}s | Salidas: ${res.jsonPath}, ${res.mdPath}\n`,
  );
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  main().catch((err) => {
    process.stderr.write(
      `ERROR FATAL Q2-NULL-ROBUSTNESS: ${err instanceof Error ? err.message : String(err)}\n`,
    );
    process.exitCode = 1;
  });
}
