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
import { runAlternativeCalibrationStudy } from './alternative-calibration.ts';
import { buildQ2NullRobustnessReport, renderQ2NullRobustnessMarkdown } from './report.ts';
import {
  assertValidSixBallSequence,
  buildSharedUniformReferences,
  buildStationaryRobustnessScenarios,
  createStationaryScratch,
  evaluateObservedStatsAgainstReferences,
  generateSortedScenarioReferenceDistribution,
  generateStationarySequenceInto,
} from './simulator.ts';
import type { Q2NullRobustnessReport, ScenarioRobustnessEvaluation } from './types.ts';
import {
  Q2_NR_DEFAULT_ALT_INNER_REPLICATES,
  Q2_NR_DEFAULT_ALT_OUTER_DATASETS,
  Q2_NR_DEFAULT_BLOCK_SIZE,
  Q2_NR_DEFAULT_EVAL_SEQUENCES,
  Q2_NR_DEFAULT_OUTPUT_DIR,
  Q2_NR_DEFAULT_SCENARIO_REF_REPLICATES,
  Q2_NR_DEFAULT_UNIFORM_REF_REPLICATES,
  Q2_NR_DRAW_COUNT,
  Q2_NR_MAX_LAG,
  Q2_NR_MIN_SIDE_DRAWS,
  Q2_NR_ROOT_SEED,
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
  writeArtifacts?: boolean;
  onProgress?: (message: string) => void;
}

export async function runQ2NullRobustnessAudit(
  options: RunQ2NullRobustnessOptions,
): Promise<{ report: Q2NullRobustnessReport; jsonPath: string; mdPath: string }> {
  const {
    repoRoot,
    outputDir = Q2_NR_DEFAULT_OUTPUT_DIR,
    rootSeed = Q2_NR_ROOT_SEED,
    drawCount = Q2_NR_DRAW_COUNT,
    evalSequencesPerScenario = Q2_NR_DEFAULT_EVAL_SEQUENCES,
    uniformRefReplicates = Q2_NR_DEFAULT_UNIFORM_REF_REPLICATES,
    scenarioRefReplicates = Q2_NR_DEFAULT_SCENARIO_REF_REPLICATES,
    outerAltDatasets = Q2_NR_DEFAULT_ALT_OUTER_DATASETS,
    innerAltReplicates = Q2_NR_DEFAULT_ALT_INNER_REPLICATES,
    blockSize = Q2_NR_DEFAULT_BLOCK_SIZE,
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

  const scenarioResults: ScenarioRobustnessEvaluation[] = [];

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

    const evalA = evaluateObservedStatsAgainstReferences({
      family: 'A_marginal_break',
      stats: statsA,
      zeroVarianceTotal: 0,
      uniformSortedRef: uniformRefA,
      scenarioSortedRef: specRefA,
    });
    const evalB = evaluateObservedStatsAgainstReferences({
      family: 'B_temporal_dependence',
      stats: statsB,
      zeroVarianceTotal,
      uniformSortedRef: uniformRefB,
      scenarioSortedRef: specRefB,
    });

    scenarioResults.push({
      spec,
      evaluationSeed: evalSeed,
      scenarioSpecificRefSeed: specRefSeed,
      familyAVsUniformRef: evalA.vsUniform,
      familyAVsScenarioSpecificRef: evalA.vsScenarioSpecific,
      familyBVsUniformRef: evalB.vsUniform,
      familyBVsScenarioSpecificRef: evalB.vsScenarioSpecific,
    });
  }

  // Sección 5: Evaluación empírica de calibraciones alternativas en 4 DGP representativos
  const altTargetIds = new Set([
    'uniform_baseline',
    'split_23_w2.00_23_w0.50',
    'single_extreme_w8.00',
    'dep_stat_uniform_partial_refresh',
  ]);
  const altTargetSpecs = scenarios.filter((s) => altTargetIds.has(s.scenarioId));
  const alternativeEvaluations = runAlternativeCalibrationStudy({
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

  const totalRuntimeMs = performance.now() - totalStart;
  const report = buildQ2NullRobustnessReport({
    rootSeed,
    uniformRefSeed,
    uniformRefA,
    uniformRefB,
    scenarioResults,
    alternativeEvaluations,
    totalRuntimeMs,
    evaluatedSequencesPerScenario: evalSequencesPerScenario,
    scenarioSpecificReferenceReplicates: scenarioRefReplicates,
    outerAltDatasets,
    innerAltReplicates,
    blockSize,
  });

  const outAbs = path.resolve(repoRoot, outputDir);
  const jsonPath = path.join(outAbs, 'q2-null-robustness-report.json');
  const mdPath = path.join(outAbs, 'Q2-NULL-ROBUSTNESS-REPORT.md');
  if (writeArtifacts) {
    await mkdir(outAbs, { recursive: true });
    await writeFile(jsonPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
    await writeFile(mdPath, renderQ2NullRobustnessMarkdown(report), 'utf8');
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
    `[Q2-NULL-ROBUSTNESS] Completado en ${(res.report.runtimeEnvironment.totalRuntimeMs / 1000).toFixed(1)}s | Salidas: ${res.jsonPath}, ${res.mdPath}\n`,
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
