import { QUINI6_CANONICAL_MODALITIES } from '../types.ts';
import { applyHolmBonferroni, computeMonteCarloPValue } from '../q1/multiplicity.ts';
import { Xoshiro128StarStar, sampleSixFromFortySixInto } from '../q1/prng.ts';
import { Q1_SAMPLING_ALGORITHM } from '../q1/types.ts';
import {
  computeFamilyAMaxDFast,
  computeFamilyBMaxAbsZFast,
  createFamilyAWorkspace,
  createFamilyBWorkspace,
  evaluateFamilyAObserved,
  evaluateFamilyBObserved,
} from './statistics.ts';
import type { FamilyAWorkspace, FamilyBWorkspace } from './statistics.ts';
import type {
  ExtractionSeries,
  FamilyASeriesObserved,
  FamilyBSeriesObserved,
  Q2ContrastResult,
  Q2PrimaryFamily,
  Q2SeriesSequence,
} from './types.ts';
import {
  Q2_ALPHA,
  Q2_DEFAULT_MC_REPLICATES,
  Q2_DEFAULT_SEED,
  Q2_FAMILY_A_MIN_SIDE_DRAWS,
  Q2_FAMILY_B_MAX_LAG,
} from './types.ts';

export function formatQ2ContrastSubSeed(
  rootSeed: string,
  series: ExtractionSeries,
  family: Q2PrimaryFamily,
): string {
  return `${rootSeed}:${series}:${family}`;
}

export function getQ2FamilyLabel(family: Q2PrimaryFamily): string {
  return family === 'A_marginal_break'
    ? 'Familia A — Quiebre/cambio marginal (max D(s,t), corte >= 250)'
    : 'Familia B — Dependencia temporal (max |Z| en retardos 1..10)';
}

export function generateUniformNullSequenceInto(
  rng: Xoshiro128StarStar,
  drawCount: number,
  rowViews: Uint8Array[],
  scratchPool: Uint8Array,
): void {
  for (let t = 0; t < drawCount; t += 1) {
    sampleSixFromFortySixInto(rng, scratchPool, rowViews[t]);
  }
}

export interface ContrastCalibrationOptions {
  series: ExtractionSeries;
  family: Q2PrimaryFamily;
  drawCount: number;
  observedStatistic: number;
  replicates: number;
  subSeed: string;
  minSideDraws?: number;
  maxLag?: number;
}

export function runSingleContrastCalibration(
  options: ContrastCalibrationOptions,
): Omit<Q2ContrastResult, 'holmAdjustedPValue' | 'significantAtGlobalHolmAlpha'> {
  const {
    series,
    family,
    drawCount,
    observedStatistic,
    replicates,
    subSeed,
    minSideDraws = Q2_FAMILY_A_MIN_SIDE_DRAWS,
    maxLag = Q2_FAMILY_B_MAX_LAG,
  } = options;

  const rng = new Xoshiro128StarStar(subSeed);
  const scratchPool = new Uint8Array(46);
  const drawsFlat = new Uint8Array(drawCount * 6);
  const rowViews = Array.from({ length: drawCount }, (_, t) =>
    drawsFlat.subarray(t * 6, t * 6 + 6),
  );

  let exceedances = 0;
  if (family === 'A_marginal_break') {
    const ws: FamilyAWorkspace = createFamilyAWorkspace(drawCount);
    for (let rep = 0; rep < replicates; rep += 1) {
      generateUniformNullSequenceInto(rng, drawCount, rowViews, scratchPool);
      const { maxD } = computeFamilyAMaxDFast(drawsFlat, drawCount, minSideDraws, ws);
      if (maxD >= observedStatistic) {
        exceedances += 1;
      }
    }
  } else {
    const ws: FamilyBWorkspace = createFamilyBWorkspace(drawCount, maxLag);
    for (let rep = 0; rep < replicates; rep += 1) {
      generateUniformNullSequenceInto(rng, drawCount, rowViews, scratchPool);
      const { maxAbsZ } = computeFamilyBMaxAbsZFast(drawsFlat, drawCount, maxLag, ws, false);
      if (maxAbsZ >= observedStatistic) {
        exceedances += 1;
      }
    }
  }

  const mcEstimate = computeMonteCarloPValue(exceedances, replicates);
  const prngMeta = rng.getMetadata();

  return {
    contrastId: `${series}:${family}`,
    series,
    family,
    familyLabel: getQ2FamilyLabel(family),
    subSeed,
    samplingAlgorithm: Q1_SAMPLING_ALGORITHM,
    prngAlgorithm: 'xoshiro128**',
    totalUint32Generated: prngMeta.totalUint32Generated,
    rejectionSamplingRetries: prngMeta.rejectionSamplingRetries,
    observedStatistic,
    mcEstimate,
    rawMcPValue: mcEstimate.pValue,
  };
}

/**
 * Genera una distribución empírica ordenada (ascendente) bajo H0 para un contraste serie-familia.
 * Se utiliza en la evaluación de calibración marginal y potencia (Sección 7) para calcular
 * valores p de Monte Carlo mediante búsqueda binaria con resolución 1 / (R + 1).
 */
export function generateSortedNullReferenceDistribution(options: {
  family: Q2PrimaryFamily;
  drawCount: number;
  replicates: number;
  seed: string;
  minSideDraws?: number;
  maxLag?: number;
}): Float64Array {
  const {
    family,
    drawCount,
    replicates,
    seed,
    minSideDraws = Q2_FAMILY_A_MIN_SIDE_DRAWS,
    maxLag = Q2_FAMILY_B_MAX_LAG,
  } = options;

  const rng = new Xoshiro128StarStar(seed);
  const scratchPool = new Uint8Array(46);
  const drawsFlat = new Uint8Array(drawCount * 6);
  const rowViews = Array.from({ length: drawCount }, (_, t) =>
    drawsFlat.subarray(t * 6, t * 6 + 6),
  );
  const stats = new Float64Array(replicates);

  if (family === 'A_marginal_break') {
    const ws = createFamilyAWorkspace(drawCount);
    for (let rep = 0; rep < replicates; rep += 1) {
      generateUniformNullSequenceInto(rng, drawCount, rowViews, scratchPool);
      stats[rep] = computeFamilyAMaxDFast(drawsFlat, drawCount, minSideDraws, ws).maxD;
    }
  } else {
    const ws = createFamilyBWorkspace(drawCount, maxLag);
    for (let rep = 0; rep < replicates; rep += 1) {
      generateUniformNullSequenceInto(rng, drawCount, rowViews, scratchPool);
      stats[rep] = computeFamilyBMaxAbsZFast(drawsFlat, drawCount, maxLag, ws, false).maxAbsZ;
    }
  }

  stats.sort();
  return stats;
}

export function computeMcPValueFromSortedReference(
  sortedNullStats: Float64Array,
  stat: number,
): number {
  const r = sortedNullStats.length;
  let lo = 0;
  let hi = r;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sortedNullStats[mid] >= stat) {
      hi = mid;
    } else {
      lo = mid + 1;
    }
  }
  const exceedances = r - lo;
  return (1 + exceedances) / (r + 1);
}

export interface RunPrimaryQ2ContrastsOptions {
  sequences: Record<ExtractionSeries, Q2SeriesSequence>;
  rootSeed?: string;
  replicates?: number;
  alpha?: number;
  minSideDraws?: number;
  maxLag?: number;
}

export interface PrimaryQ2ContrastsOutput {
  familyAObserved: Record<ExtractionSeries, FamilyASeriesObserved>;
  familyBObserved: Record<ExtractionSeries, FamilyBSeriesObserved>;
  contrasts: Q2ContrastResult[];
  anySignificantAfterGlobalHolm: boolean;
}

export function runAllPrimaryQ2Contrasts(
  options: RunPrimaryQ2ContrastsOptions,
): PrimaryQ2ContrastsOutput {
  const {
    sequences,
    rootSeed = Q2_DEFAULT_SEED,
    replicates = Q2_DEFAULT_MC_REPLICATES,
    alpha = Q2_ALPHA,
    minSideDraws = Q2_FAMILY_A_MIN_SIDE_DRAWS,
    maxLag = Q2_FAMILY_B_MAX_LAG,
  } = options;

  const familyAObserved = {} as Record<ExtractionSeries, FamilyASeriesObserved>;
  const familyBObserved = {} as Record<ExtractionSeries, FamilyBSeriesObserved>;

  for (const series of QUINI6_CANONICAL_MODALITIES) {
    familyAObserved[series] = evaluateFamilyAObserved(sequences[series], minSideDraws);
    familyBObserved[series] = evaluateFamilyBObserved(sequences[series], maxLag);
  }

  const rawContrasts: Array<Omit<Q2ContrastResult, 'holmAdjustedPValue' | 'significantAtGlobalHolmAlpha'>> = [];

  for (const family of ['A_marginal_break', 'B_temporal_dependence'] as const) {
    for (const series of QUINI6_CANONICAL_MODALITIES) {
      const obsStat =
        family === 'A_marginal_break'
          ? familyAObserved[series].maxD
          : familyBObserved[series].maxAbsZ;
      const subSeed = formatQ2ContrastSubSeed(rootSeed, series, family);
      rawContrasts.push(
        runSingleContrastCalibration({
          series,
          family,
          drawCount: sequences[series].drawCount,
          observedStatistic: obsStat,
          replicates,
          subSeed,
          minSideDraws,
          maxLag,
        }),
      );
    }
  }

  const holmAdjusted = applyHolmBonferroni(rawContrasts.map((c) => c.rawMcPValue));
  const contrasts: Q2ContrastResult[] = rawContrasts.map((c, idx) => ({
    ...c,
    holmAdjustedPValue: holmAdjusted[idx],
    significantAtGlobalHolmAlpha: holmAdjusted[idx] <= alpha,
  }));

  return {
    familyAObserved,
    familyBObserved,
    contrasts,
    anySignificantAfterGlobalHolm: contrasts.some((c) => c.significantAtGlobalHolmAlpha),
  };
}
