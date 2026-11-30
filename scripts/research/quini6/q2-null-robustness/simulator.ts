import { computeMonteCarloPValue } from '../q1/multiplicity.ts';
import { Xoshiro128StarStar, sampleSixFromFortySixInto } from '../q1/prng.ts';
import { sampleSixWeightedWithoutReplacementInto } from '../q2/power.ts';
import {
  computeMcPValueFromSortedReference,
  generateSortedNullReferenceDistribution,
} from '../q2/simulation.ts';
import {
  FAMILY_A_BALL_VARIANCE,
  computeFamilyAMaxDFast,
  computeFamilyBMaxAbsZFast,
  createFamilyAWorkspace,
  createFamilyBWorkspace,
} from '../q2/statistics.ts';
import type { Q2PrimaryFamily } from '../q2/types.ts';
import type {
  FamilyEmpiricalCalibrationMetrics,
  SizeCalibrationClass,
  StationaryGeneratorSpec,
} from './types.ts';
import {
  Q2_NR_ALPHA_005,
  Q2_NR_ALPHA_CONSERVATIVE,
  Q2_NR_DRAW_COUNT,
  Q2_NR_MAX_LAG,
  Q2_NR_MIN_SIDE_DRAWS,
} from './types.ts';

/**
 * Calcula las probabilidades de inclusión marginales estacionarias exactas bajo aproximación
 * Manly-Wallenius (sum_{j=0}^{45} (1 - u^{w_j}) = 6) mediante bisección de precisión 1e-12.
 * Para pesos iguales devuelve exactamente 6/46 en cada bolilla.
 */
export function computeWalleniusInclusionProbabilities(weights: readonly number[]): number[] {
  if (weights.length !== 46) {
    throw new Error(`Se esperaban 46 pesos; recibidos ${weights.length}.`);
  }
  for (let j = 0; j < 46; j += 1) {
    if (!Number.isFinite(weights[j]) || weights[j] <= 0) {
      throw new Error(`Peso inválido en bolilla ${j}: ${weights[j]}.`);
    }
  }

  let lo = 1e-12;
  let hi = 1 - 1e-12;
  for (let iter = 0; iter < 100; iter += 1) {
    const mid = 0.5 * (lo + hi);
    let expectedSum = 0;
    for (let j = 0; j < 46; j += 1) {
      expectedSum += 1 - Math.pow(mid, weights[j]);
    }
    if (expectedSum > 6) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const uStar = 0.5 * (lo + hi);
  return weights.map((w) => 1 - Math.pow(uStar, w));
}

function makeScenarioSpec(params: {
  scenarioId: string;
  hypothesisClass: StationaryGeneratorSpec['hypothesisClass'];
  label: string;
  parameterSummary: string;
  weights: number[];
  serialDependence: StationaryGeneratorSpec['serialDependence'];
}): StationaryGeneratorSpec {
  const probs = computeWalleniusInclusionProbabilities(params.weights);
  let traceNum = 0;
  let dispSum = 0;
  let minP = 1;
  let maxP = 0;
  for (const p of probs) {
    const v = p * (1 - p);
    traceNum += v;
    const ratio = v / FAMILY_A_BALL_VARIANCE;
    dispSum += ratio * ratio;
    if (p < minP) minP = p;
    if (p > maxP) maxP = p;
  }
  return {
    ...params,
    walleniusInclusionProbs: probs,
    varianceTraceRatioVsUniform: traceNum / (46 * FAMILY_A_BALL_VARIANCE),
    eigenvalueDispersionProxyVsUniform: dispSum / 46,
    minInclusionProb: minP,
    maxInclusionProb: maxP,
  };
}

export function buildStationaryRobustnessScenarios(): StationaryGeneratorSpec[] {
  const wUniform = Array.from({ length: 46 }, () => 1);
  const wSingle150 = Array.from({ length: 46 }, (_, i) => (i === 0 ? 1.5 : 1));
  const wSingle200 = Array.from({ length: 46 }, (_, i) => (i === 0 ? 2.0 : 1));
  const wThree300 = Array.from({ length: 46 }, (_, i) => (i < 3 ? 3.0 : 1));
  const wSplit23 = Array.from({ length: 46 }, (_, i) => (i < 23 ? 2.0 : 0.5));
  const wSix400 = Array.from({ length: 46 }, (_, i) => (i < 6 ? 4.0 : 1));
  const wSingle800 = Array.from({ length: 46 }, (_, i) => (i === 0 ? 8.0 : 1));
  const wLinear = Array.from({ length: 46 }, (_, i) => 0.25 + (3.75 * i) / 45);
  const wParity = Array.from({ length: 46 }, (_, i) => (i % 2 === 0 ? 2.5 : 1));

  return [
    makeScenarioSpec({
      scenarioId: 'uniform_baseline',
      hypothesisClass: 'iid_uniform',
      label: 'Línea base uniforme IID',
      parameterSummary: 'w_j = 1.00 para j=0..45 (IID uniforme sin reemplazo)',
      weights: wUniform,
      serialDependence: null,
    }),
    makeScenarioSpec({
      scenarioId: 'single_ball_w1.50',
      hypothesisClass: 'iid_stationary_nonuniform',
      label: '1 bolilla con peso 1.50 (IID estacionario)',
      parameterSummary: 'w_0 = 1.50; w_{1..45} = 1.00',
      weights: wSingle150,
      serialDependence: null,
    }),
    makeScenarioSpec({
      scenarioId: 'single_ball_w2.00',
      hypothesisClass: 'iid_stationary_nonuniform',
      label: '1 bolilla con peso 2.00 (IID estacionario)',
      parameterSummary: 'w_0 = 2.00; w_{1..45} = 1.00',
      weights: wSingle200,
      serialDependence: null,
    }),
    makeScenarioSpec({
      scenarioId: 'three_balls_w3.00',
      hypothesisClass: 'iid_stationary_nonuniform',
      label: '3 bolillas con peso 3.00 (IID estacionario)',
      parameterSummary: 'w_{0..2} = 3.00; w_{3..45} = 1.00',
      weights: wThree300,
      serialDependence: null,
    }),
    makeScenarioSpec({
      scenarioId: 'split_23_w2.00_23_w0.50',
      hypothesisClass: 'iid_stationary_nonuniform',
      label: '23 bolillas w=2.00 / 23 bolillas w=0.50 (IID estacionario)',
      parameterSummary: 'w_{0..22} = 2.00; w_{23..45} = 0.50 (razón 4:1)',
      weights: wSplit23,
      serialDependence: null,
    }),
    makeScenarioSpec({
      scenarioId: 'six_balls_w4.00',
      hypothesisClass: 'iid_stationary_nonuniform',
      label: '6 bolillas con peso 4.00 (clúster estacionario IID)',
      parameterSummary: 'w_{0..5} = 4.00; w_{6..45} = 1.00',
      weights: wSix400,
      serialDependence: null,
    }),
    makeScenarioSpec({
      scenarioId: 'single_extreme_w8.00',
      hypothesisClass: 'iid_stationary_nonuniform',
      label: '1 bolilla con peso extremo 8.00 (IID estacionario)',
      parameterSummary: 'w_0 = 8.00; w_{1..45} = 1.00 (pi_0 ≈ 0.64, pi_0(1-pi_0) ≈ 0.23)',
      weights: wSingle800,
      serialDependence: null,
    }),
    makeScenarioSpec({
      scenarioId: 'linear_gradient_w0.25_to_4.00',
      hypothesisClass: 'iid_stationary_nonuniform',
      label: 'Gradiente lineal continuo w=0.25..4.00 (IID estacionario)',
      parameterSummary: 'w_j = 0.25 + 3.75*(j/45) para j=0..45 (razón 16:1)',
      weights: wLinear,
      serialDependence: null,
    }),
    makeScenarioSpec({
      scenarioId: 'parity_bias_even_w2.50_odd_w1.00',
      hypothesisClass: 'iid_stationary_nonuniform',
      label: 'Sesgo de paridad: 23 pares w=2.50 / 23 impares w=1.00 (IID estacionario)',
      parameterSummary: 'w_{2k} = 2.50; w_{2k+1} = 1.00',
      weights: wParity,
      serialDependence: null,
    }),
    makeScenarioSpec({
      scenarioId: 'dep_stat_uniform_partial_refresh',
      hypothesisClass: 'stationary_serially_dependent',
      label: 'Dependencia serial estacionaria con marginales uniformes exactas',
      parameterSummary:
        'Cadena Markov S_46-equivariante: marginal uniforme exacta 6/46; con prob. 0.35 conserva 2 bolillas del sorteo t-1 y repone 4 uniformes',
      weights: wUniform,
      serialDependence: {
        mechanism: 'uniform_partial_refresh_keep2',
        persistenceProbability: 0.35,
        theoreticalLag1BallAutocorrelation: 0.35 * ((2 / 6 - 6 / 46) / (1 - 6 / 46)),
      },
    }),
    makeScenarioSpec({
      scenarioId: 'dep_stat_nonuniform_sticky_3x3',
      hypothesisClass: 'stationary_serially_dependent',
      label: 'Dependencia serial estacionaria no uniforme (renovación 0.25 sobre 3×w=3.00)',
      parameterSummary:
        'Cadena estacionaria exacta sobre w_{0..2}=3.00: con prob. 0.25 repite sorteo t-1, con prob. 0.75 extrae independiente ponderado',
      weights: wThree300,
      serialDependence: {
        mechanism: 'weighted_sticky_renewal',
        persistenceProbability: 0.25,
        theoreticalLag1BallAutocorrelation: 0.25,
      },
    }),
  ];
}

/**
 * Valida que cada concurso generado tenga exactamente 6 bolillas distintas en [0, 45].
 */
export function assertValidSixBallSequence(drawsFlat: Uint8Array, drawCount: number): void {
  if (drawsFlat.length !== drawCount * 6) {
    throw new Error(`Longitud inválida de drawsFlat: ${drawsFlat.length} != ${drawCount * 6}`);
  }
  const seen = new Uint8Array(46);
  for (let t = 0; t < drawCount; t += 1) {
    seen.fill(0);
    const off = t * 6;
    for (let k = 0; k < 6; k += 1) {
      const b = drawsFlat[off + k];
      if (b > 45 || seen[b] !== 0) {
        throw new Error(`Concurso sintético inválido en índice t=${t}, bolilla=${b}.`);
      }
      seen[b] = 1;
    }
  }
}

export interface StationarySequenceScratch {
  pool: Uint8Array;
  weights: Float64Array;
  keepFlag: Uint8Array;
  remPool: Uint8Array;
}

export function createStationaryScratch(weights: readonly number[]): StationarySequenceScratch {
  return {
    pool: new Uint8Array(46),
    weights: Float64Array.from(weights),
    keepFlag: new Uint8Array(46),
    remPool: new Uint8Array(46),
  };
}

/**
 * Generador estacionario aislado que reutiliza `sampleSixWeightedWithoutReplacementInto`
 * manteniendo pesos constantes en toda la secuencia (y soporta cadenas estacionarias dependientes).
 */
export function generateStationarySequenceInto(
  rng: Xoshiro128StarStar,
  spec: StationaryGeneratorSpec,
  drawCount: number,
  rowViews: Uint8Array[],
  scratch: StationarySequenceScratch,
): void {
  const { pool, weights, keepFlag, remPool } = scratch;

  if (spec.serialDependence === null) {
    if (spec.hypothesisClass === 'iid_uniform') {
      for (let t = 0; t < drawCount; t += 1) {
        sampleSixFromFortySixInto(rng, pool, rowViews[t]);
      }
      return;
    }
    for (let t = 0; t < drawCount; t += 1) {
      sampleSixWeightedWithoutReplacementInto(rng, weights, pool, rowViews[t]);
    }
    return;
  }

  if (spec.serialDependence.mechanism === 'uniform_partial_refresh_keep2') {
    const q = spec.serialDependence.persistenceProbability;
    sampleSixFromFortySixInto(rng, pool, rowViews[0]);
    for (let t = 1; t < drawCount; t += 1) {
      if (rng.nextUint32() / 4294967296 < q) {
        const prev = rowViews[t - 1];
        const i1 = rng.nextIntBelow(6);
        let i2 = rng.nextIntBelow(5);
        if (i2 >= i1) i2 += 1;
        const b1 = prev[i1];
        const b2 = prev[i2];
        rowViews[t][0] = b1;
        rowViews[t][1] = b2;
        keepFlag.fill(0);
        keepFlag[b1] = 1;
        keepFlag[b2] = 1;
        let pLen = 0;
        for (let b = 0; b < 46; b += 1) {
          if (keepFlag[b] === 0) {
            remPool[pLen] = b;
            pLen += 1;
          }
        }
        for (let k = 0; k < 4; k += 1) {
          const j = k + rng.nextIntBelow(pLen - k);
          const chosen = remPool[j];
          remPool[j] = remPool[k];
          remPool[k] = chosen;
          rowViews[t][2 + k] = chosen;
        }
      } else {
        sampleSixFromFortySixInto(rng, pool, rowViews[t]);
      }
    }
    return;
  }

  // weighted_sticky_renewal
  const q = spec.serialDependence.persistenceProbability;
  sampleSixWeightedWithoutReplacementInto(rng, weights, pool, rowViews[0]);
  for (let t = 1; t < drawCount; t += 1) {
    if (rng.nextUint32() / 4294967296 < q) {
      rowViews[t].set(rowViews[t - 1]);
    } else {
      sampleSixWeightedWithoutReplacementInto(rng, weights, pool, rowViews[t]);
    }
  }
}

export function classifyEmpiricalSize(
  ci95: [number, number],
  nominalAlpha: number,
): SizeCalibrationClass {
  if (ci95[0] > nominalAlpha) return 'ANTI_CONSERVATIVE';
  if (ci95[1] < nominalAlpha) return 'CONSERVATIVE';
  return 'NOMINAL';
}

export function summarizeSortedStats(statsSorted: Float64Array): {
  mean: number;
  sd: number;
  p95: number;
  p99375: number;
  max: number;
} {
  const n = statsSorted.length;
  let sum = 0;
  for (let i = 0; i < n; i += 1) sum += statsSorted[i];
  const mean = sum / n;
  let sq = 0;
  for (let i = 0; i < n; i += 1) {
    const d = statsSorted[i] - mean;
    sq += d * d;
  }
  const sd = Math.sqrt(sq / Math.max(1, n - 1));
  const q = (p: number) => statsSorted[Math.min(n - 1, Math.max(0, Math.floor(p * (n - 1))))];
  return {
    mean,
    sd,
    p95: q(0.95),
    p99375: q(0.99375),
    max: statsSorted[n - 1],
  };
}

export function generateSortedScenarioReferenceDistribution(options: {
  spec: StationaryGeneratorSpec;
  family: Q2PrimaryFamily;
  drawCount: number;
  replicates: number;
  seed: string;
  minSideDraws?: number;
  maxLag?: number;
}): Float64Array {
  const {
    spec,
    family,
    drawCount,
    replicates,
    seed,
    minSideDraws = Q2_NR_MIN_SIDE_DRAWS,
    maxLag = Q2_NR_MAX_LAG,
  } = options;

  const rng = new Xoshiro128StarStar(seed);
  const scratch = createStationaryScratch(spec.weights);
  const drawsFlat = new Uint8Array(drawCount * 6);
  const rowViews = Array.from({ length: drawCount }, (_, t) =>
    drawsFlat.subarray(t * 6, t * 6 + 6),
  );
  const stats = new Float64Array(replicates);

  if (family === 'A_marginal_break') {
    const ws = createFamilyAWorkspace(drawCount);
    for (let rep = 0; rep < replicates; rep += 1) {
      generateStationarySequenceInto(rng, spec, drawCount, rowViews, scratch);
      stats[rep] = computeFamilyAMaxDFast(drawsFlat, drawCount, minSideDraws, ws).maxD;
    }
  } else {
    const ws = createFamilyBWorkspace(drawCount, maxLag);
    for (let rep = 0; rep < replicates; rep += 1) {
      generateStationarySequenceInto(rng, spec, drawCount, rowViews, scratch);
      stats[rep] = computeFamilyBMaxAbsZFast(drawsFlat, drawCount, maxLag, ws, false).maxAbsZ;
    }
  }

  stats.sort();
  return stats;
}

export function evaluateObservedStatsAgainstReferences(params: {
  family: Q2PrimaryFamily;
  stats: Float64Array;
  zeroVarianceTotal: number;
  uniformSortedRef: Float64Array;
  scenarioSortedRef: Float64Array;
}): {
  vsUniform: FamilyEmpiricalCalibrationMetrics;
  vsScenarioSpecific: FamilyEmpiricalCalibrationMetrics;
} {
  const { family, stats, zeroVarianceTotal, uniformSortedRef, scenarioSortedRef } = params;
  const m = stats.length;
  const sortedCopy = Float64Array.from(stats).sort();
  const statSummary = summarizeSortedStats(sortedCopy);

  let rejUnif005 = 0;
  let rejUnif000625 = 0;
  let rejSpec005 = 0;
  let rejSpec000625 = 0;

  for (let i = 0; i < m; i += 1) {
    const s = stats[i];
    const pUnif = computeMcPValueFromSortedReference(uniformSortedRef, s);
    if (pUnif <= Q2_NR_ALPHA_005) rejUnif005 += 1;
    if (pUnif <= Q2_NR_ALPHA_CONSERVATIVE) rejUnif000625 += 1;

    const pSpec = computeMcPValueFromSortedReference(scenarioSortedRef, s);
    if (pSpec <= Q2_NR_ALPHA_005) rejSpec005 += 1;
    if (pSpec <= Q2_NR_ALPHA_CONSERVATIVE) rejSpec000625 += 1;
  }

  const buildRow = (
    referenceModel: FamilyEmpiricalCalibrationMetrics['referenceModel'],
    refLen: number,
    r005: number,
    r000625: number,
  ): FamilyEmpiricalCalibrationMetrics => {
    const est005 = computeMonteCarloPValue(r005, m);
    const est000625 = computeMonteCarloPValue(r000625, m);
    return {
      family,
      referenceModel,
      referenceReplicates: refLen,
      evaluatedSequences: m,
      rejectionsAt005: r005,
      empiricalFprAt005: est005.exceedanceRate,
      seAt005: est005.standardError,
      ci95At005: est005.ci95,
      classificationAt005: classifyEmpiricalSize(est005.ci95, Q2_NR_ALPHA_005),
      rejectionsAt000625: r000625,
      empiricalFprAt000625: est000625.exceedanceRate,
      seAt000625: est000625.standardError,
      ci95At000625: est000625.ci95,
      classificationAt000625: classifyEmpiricalSize(est000625.ci95, Q2_NR_ALPHA_CONSERVATIVE),
      observedStatSummary: statSummary,
      zeroVarianceOrUndefinedPairsTotal: zeroVarianceTotal,
    };
  };

  return {
    vsUniform: buildRow('iid_uniform_q2_v1.0.3', uniformSortedRef.length, rejUnif005, rejUnif000625),
    vsScenarioSpecific: buildRow(
      'independent_scenario_specific',
      scenarioSortedRef.length,
      rejSpec005,
      rejSpec000625,
    ),
  };
}

export function buildSharedUniformReferences(options: {
  seed: string;
  replicates?: number;
  drawCount?: number;
  minSideDraws?: number;
  maxLag?: number;
}): { uniformRefA: Float64Array; uniformRefB: Float64Array } {
  const {
    seed,
    replicates = 20_000,
    drawCount = Q2_NR_DRAW_COUNT,
    minSideDraws = Q2_NR_MIN_SIDE_DRAWS,
    maxLag = Q2_NR_MAX_LAG,
  } = options;

  const uniformRefA = generateSortedNullReferenceDistribution({
    family: 'A_marginal_break',
    drawCount,
    replicates,
    seed: `${seed}:A_marginal_break`,
    minSideDraws,
    maxLag,
  });
  const uniformRefB = generateSortedNullReferenceDistribution({
    family: 'B_temporal_dependence',
    drawCount,
    replicates,
    seed: `${seed}:B_temporal_dependence`,
    minSideDraws,
    maxLag,
  });

  return { uniformRefA, uniformRefB };
}
