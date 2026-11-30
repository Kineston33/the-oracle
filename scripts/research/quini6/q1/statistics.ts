import { formatQuini6Ball } from '../normalizer.ts';
import type { CanonicalModality } from '../types.ts';
import {
  QUINI6_DRAW_SIZE,
  QUINI6_EXACT_HYPERGEOMETRIC_X2_MEAN,
  QUINI6_EXPECTED_CONSECUTIVE_INTERSECTION,
  QUINI6_CONSECUTIVE_INTERSECTION_VARIANCE,
  QUINI6_PAIR_PROB,
  QUINI6_SINGLE_BALL_PROB,
  QUINI6_TOTAL_PAIRS,
  QUINI6_TOTAL_TRIOS,
  QUINI6_TRIO_PROB,
  QUINI6_UNIVERSE_SIZE,
  buildAllPairsList,
  getExactNullShapeDistributions,
  pairIndex,
  trioIndex,
  untrioIndex,
} from './null-model.ts';
import type {
  BallFrequencyRow,
  PairFrequencyRow,
  ShapeBinRow,
  TrioDescriptiveRow,
  TrioDescriptiveSummary,
} from './types.ts';

const SHAPE_DISTS = getExactNullShapeDistributions();
const ALL_PAIRS = buildAllPairsList();

export const PAIR_INDEX_LUT = new Int16Array(QUINI6_UNIVERSE_SIZE * QUINI6_UNIVERSE_SIZE).fill(-1);
for (let a = 0; a < QUINI6_UNIVERSE_SIZE; a += 1) {
  for (let b = a + 1; b < QUINI6_UNIVERSE_SIZE; b += 1) {
    PAIR_INDEX_LUT[a * QUINI6_UNIVERSE_SIZE + b] = pairIndex(a, b);
  }
}

export const SUM_BIN_LUT = new Uint8Array(256);
for (let bIdx = 0; bIdx < SHAPE_DISTS.sumBins.length; bIdx += 1) {
  const { min, max } = SHAPE_DISTS.sumBins[bIdx];
  for (let s = min; s <= max; s += 1) {
    SUM_BIN_LUT[s] = bIdx;
  }
}

export const EVEN_BIN_LUT = new Uint8Array(7);
for (let bIdx = 0; bIdx < SHAPE_DISTS.evenCountBins.length; bIdx += 1) {
  for (const v of SHAPE_DISTS.evenCountBins[bIdx].values) {
    EVEN_BIN_LUT[v] = bIdx;
  }
}

export const RANGE_BIN_LUT = new Uint8Array(46);
for (let bIdx = 0; bIdx < SHAPE_DISTS.rangeBins.length; bIdx += 1) {
  const { min, max } = SHAPE_DISTS.rangeBins[bIdx];
  for (let r = min; r <= max; r += 1) {
    RANGE_BIN_LUT[r] = bIdx;
  }
}

export const ADJ_BIN_LUT = new Uint8Array(6);
for (let bIdx = 0; bIdx < SHAPE_DISTS.consecutivePairBins.length; bIdx += 1) {
  for (const v of SHAPE_DISTS.consecutivePairBins[bIdx].values) {
    ADJ_BIN_LUT[v] = bIdx;
  }
}

export function popcount32(x: number): number {
  let v = x >>> 0;
  v = v - ((v >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

export interface ObservedShapeCore {
  mean: number;
  sd: number;
  theoreticalMean: number;
  theoreticalSd: number;
  distributionChi2: number;
  bins: ShapeBinRow[];
}

export interface ObservedModalityMetrics {
  modality: CanonicalModality;
  drawCount: number;
  // F1
  pearsonX2: number;
  exactHypergeometricX2Mean: number;
  f1MaxAbsZ: number;
  f1MaxAbsZBall: number;
  ballRows: BallFrequencyRow[];
  // F2
  pairDispersion: number;
  f2MaxAbsZ: number;
  f2MaxAbsZPair: string;
  topObservedPairsDescriptiveOnly: PairFrequencyRow[];
  bottomObservedPairsDescriptiveOnly: PairFrequencyRow[];
  // F3
  sum: ObservedShapeCore;
  evenCount: ObservedShapeCore;
  range: ObservedShapeCore;
  consecutivePairs: ObservedShapeCore;
  // F4
  consecutiveTransitions: number;
  observedIntersectionSum: number;
  expectedIntersectionSum: number;
  expectedIntersectionSumSd: number;
  observedMeanIntersection: number;
  overlapHistogram: Array<{ overlap: number; observed: number; expected: number }>;
  // F5
  f5TriosDescriptive: TrioDescriptiveSummary;
}

function buildShapeCore(
  binCounts: Int32Array,
  binDefs: Array<{ label: string; exactProbability: number }>,
  n: number,
  sumValues: number,
  sumSqValues: number,
  theoreticalMean: number,
  theoreticalSd: number,
): ObservedShapeCore {
  const mean = sumValues / n;
  const variance = n > 1 ? Math.max(0, (sumSqValues - (sumValues * sumValues) / n) / (n - 1)) : 0;
  let chi2 = 0;
  const bins: ShapeBinRow[] = [];
  for (let i = 0; i < binDefs.length; i += 1) {
    const obs = binCounts[i];
    const exp = n * binDefs[i].exactProbability;
    chi2 += ((obs - exp) * (obs - exp)) / exp;
    bins.push({
      label: binDefs[i].label,
      observed: obs,
      expected: exp,
      observedProportion: obs / n,
      expectedProportion: binDefs[i].exactProbability,
    });
  }
  return {
    mean,
    sd: Math.sqrt(variance),
    theoreticalMean,
    theoreticalSd,
    distributionChi2: chi2,
    bins,
  };
}

export function computeObservedModalityMetrics(
  modality: CanonicalModality,
  drawsChronological: ReadonlyArray<ReadonlyArray<number>>,
): ObservedModalityMetrics {
  const n = drawsChronological.length;
  const ballCounts = new Int32Array(QUINI6_UNIVERSE_SIZE);
  const pairCounts = new Int32Array(QUINI6_TOTAL_PAIRS);
  const trioCounts = new Int32Array(QUINI6_TOTAL_TRIOS);

  const sumBinCounts = new Int32Array(SHAPE_DISTS.sumBins.length);
  const evenBinCounts = new Int32Array(SHAPE_DISTS.evenCountBins.length);
  const rangeBinCounts = new Int32Array(SHAPE_DISTS.rangeBins.length);
  const adjBinCounts = new Int32Array(SHAPE_DISTS.consecutivePairBins.length);

  let sumSum = 0;
  let sumSumSq = 0;
  let evenSum = 0;
  let evenSumSq = 0;
  let rangeSum = 0;
  let rangeSumSq = 0;
  let adjSum = 0;
  let adjSumSq = 0;

  let prevLo = 0;
  let prevHi = 0;
  let observedIntersectionSum = 0;
  const overlapCounts = new Int32Array(QUINI6_DRAW_SIZE + 1);

  for (let t = 0; t < n; t += 1) {
    const d = drawsChronological[t];
    const d0 = d[0];
    const d1 = d[1];
    const d2 = d[2];
    const d3 = d[3];
    const d4 = d[4];
    const d5 = d[5];

    ballCounts[d0] += 1;
    ballCounts[d1] += 1;
    ballCounts[d2] += 1;
    ballCounts[d3] += 1;
    ballCounts[d4] += 1;
    ballCounts[d5] += 1;

    // 15 unordered pairs
    for (let i = 0; i < 6; i += 1) {
      const bi = d[i];
      const base = bi * QUINI6_UNIVERSE_SIZE;
      for (let j = i + 1; j < 6; j += 1) {
        pairCounts[PAIR_INDEX_LUT[base + d[j]]] += 1;
      }
    }

    // 20 unordered trios
    for (let i = 0; i < 4; i += 1) {
      for (let j = i + 1; j < 5; j += 1) {
        for (let k = j + 1; k < 6; k += 1) {
          trioCounts[trioIndex(d[i], d[j], d[k])] += 1;
        }
      }
    }

    // Shape features
    const drawSum = d0 + d1 + d2 + d3 + d4 + d5;
    const drawEven =
      (1 - (d0 & 1)) +
      (1 - (d1 & 1)) +
      (1 - (d2 & 1)) +
      (1 - (d3 & 1)) +
      (1 - (d4 & 1)) +
      (1 - (d5 & 1));
    const drawRange = d5 - d0;
    const drawAdj =
      (d1 - d0 === 1 ? 1 : 0) +
      (d2 - d1 === 1 ? 1 : 0) +
      (d3 - d2 === 1 ? 1 : 0) +
      (d4 - d3 === 1 ? 1 : 0) +
      (d5 - d4 === 1 ? 1 : 0);

    sumSum += drawSum;
    sumSumSq += drawSum * drawSum;
    evenSum += drawEven;
    evenSumSq += drawEven * drawEven;
    rangeSum += drawRange;
    rangeSumSq += drawRange * drawRange;
    adjSum += drawAdj;
    adjSumSq += drawAdj * drawAdj;

    sumBinCounts[SUM_BIN_LUT[drawSum]] += 1;
    evenBinCounts[EVEN_BIN_LUT[drawEven]] += 1;
    rangeBinCounts[RANGE_BIN_LUT[drawRange]] += 1;
    adjBinCounts[ADJ_BIN_LUT[drawAdj]] += 1;

    // Temporal bitmask overlap
    let curLo = 0;
    let curHi = 0;
    for (let i = 0; i < 6; i += 1) {
      const b = d[i];
      if (b < 32) {
        curLo |= 1 << b;
      } else {
        curHi |= 1 << (b - 32);
      }
    }
    if (t > 0) {
      const overlap = popcount32(prevLo & curLo) + popcount32(prevHi & curHi);
      observedIntersectionSum += overlap;
      overlapCounts[overlap] += 1;
    }
    prevLo = curLo;
    prevHi = curHi;
  }

  // F1: Marginal frequencies
  const expBall = n * QUINI6_SINGLE_BALL_PROB;
  const sdBall = Math.sqrt(n * QUINI6_SINGLE_BALL_PROB * (1 - QUINI6_SINGLE_BALL_PROB));
  let pearsonX2 = 0;
  let f1MaxAbsZ = -1;
  let f1MaxAbsZBall = 0;
  const ballRows: BallFrequencyRow[] = [];

  for (let b = 0; b < QUINI6_UNIVERSE_SIZE; b += 1) {
    const obs = ballCounts[b];
    const dev = obs - expBall;
    const z = sdBall > 0 ? dev / sdBall : 0;
    pearsonX2 += (dev * dev) / expBall;
    const absZ = Math.abs(z);
    if (absZ > f1MaxAbsZ) {
      f1MaxAbsZ = absZ;
      f1MaxAbsZBall = b;
    }
    ballRows.push({
      ball: b,
      formatted: formatQuini6Ball(b),
      observed: obs,
      expected: expBall,
      sd: sdBall,
      deviation: dev,
      zScore: z,
    });
  }

  // F2: Pair co-occurrence
  const expPair = n * QUINI6_PAIR_PROB;
  const sdPair = Math.sqrt(n * QUINI6_PAIR_PROB * (1 - QUINI6_PAIR_PROB));
  let pairDispersion = 0;
  let f2MaxAbsZ = -1;
  let f2MaxAbsZPair = '00-01';
  const pairRows: PairFrequencyRow[] = new Array(QUINI6_TOTAL_PAIRS);

  for (let idx = 0; idx < QUINI6_TOTAL_PAIRS; idx += 1) {
    const obs = pairCounts[idx];
    const dev = obs - expPair;
    const z = sdPair > 0 ? dev / sdPair : 0;
    pairDispersion += (dev * dev) / expPair;
    const [a, b] = ALL_PAIRS[idx];
    const fmt = `${formatQuini6Ball(a)}-${formatQuini6Ball(b)}`;
    const absZ = Math.abs(z);
    if (absZ > f2MaxAbsZ) {
      f2MaxAbsZ = absZ;
      f2MaxAbsZPair = fmt;
    }
    pairRows[idx] = {
      pair: [a, b],
      formatted: fmt,
      observed: obs,
      expected: expPair,
      sd: sdPair,
      zScore: z,
    };
  }
  const sortedDescPairs = [...pairRows].sort((x, y) => y.observed - x.observed || x.formatted.localeCompare(y.formatted));
  const sortedAscPairs = [...pairRows].sort((x, y) => x.observed - y.observed || x.formatted.localeCompare(y.formatted));

  // F3: Shape
  const sum = buildShapeCore(
    sumBinCounts,
    SHAPE_DISTS.sumBins,
    n,
    sumSum,
    sumSumSq,
    SHAPE_DISTS.sumTheoreticalMean,
    SHAPE_DISTS.sumTheoreticalSd,
  );
  const evenCount = buildShapeCore(
    evenBinCounts,
    SHAPE_DISTS.evenCountBins,
    n,
    evenSum,
    evenSumSq,
    SHAPE_DISTS.evenCountTheoreticalMean,
    SHAPE_DISTS.evenCountTheoreticalSd,
  );
  const range = buildShapeCore(
    rangeBinCounts,
    SHAPE_DISTS.rangeBins,
    n,
    rangeSum,
    rangeSumSq,
    SHAPE_DISTS.rangeTheoreticalMean,
    SHAPE_DISTS.rangeTheoreticalSd,
  );
  const consecutivePairs = buildShapeCore(
    adjBinCounts,
    SHAPE_DISTS.consecutivePairBins,
    n,
    adjSum,
    adjSumSq,
    SHAPE_DISTS.consecutivePairTheoreticalMean,
    SHAPE_DISTS.consecutivePairTheoreticalSd,
  );

  // F4: Temporal
  const consecutiveTransitions = Math.max(0, n - 1);
  const expectedIntersectionSum = consecutiveTransitions * QUINI6_EXPECTED_CONSECUTIVE_INTERSECTION;
  const expectedIntersectionSumSd = Math.sqrt(
    consecutiveTransitions * QUINI6_CONSECUTIVE_INTERSECTION_VARIANCE,
  );
  const observedMeanIntersection =
    consecutiveTransitions > 0 ? observedIntersectionSum / consecutiveTransitions : 0;
  const overlapHistogram = SHAPE_DISTS.overlapExactProbs.map((p, overlap) => ({
    overlap,
    observed: overlapCounts[overlap],
    expected: consecutiveTransitions * p,
  }));

  // F5: Trios descriptive only (no individual hypothesis tests)
  const expTrio = n * QUINI6_TRIO_PROB;
  const sdTrio = Math.sqrt(n * QUINI6_TRIO_PROB * (1 - QUINI6_TRIO_PROB));
  let trioTotalCount = 0;
  let maxTrio = 0;
  let minTrio = Number.POSITIVE_INFINITY;
  const trioFreqMap = new Map<number, number>();
  for (let idx = 0; idx < QUINI6_TOTAL_TRIOS; idx += 1) {
    const c = trioCounts[idx];
    trioTotalCount += c;
    if (c > maxTrio) maxTrio = c;
    if (c < minTrio) minTrio = c;
    trioFreqMap.set(c, (trioFreqMap.get(c) ?? 0) + 1);
  }
  const trioMeanObs = trioTotalCount / QUINI6_TOTAL_TRIOS;
  let trioVarAcc = 0;
  for (let idx = 0; idx < QUINI6_TOTAL_TRIOS; idx += 1) {
    const diff = trioCounts[idx] - trioMeanObs;
    trioVarAcc += diff * diff;
  }
  const countHistogram = [...trioFreqMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([count, triosWithCount]) => ({ count, triosWithCount }));

  // Top 10 trios purely descriptive
  const topTriosIdx: number[] = [];
  for (let idx = 0; idx < QUINI6_TOTAL_TRIOS; idx += 1) {
    const c = trioCounts[idx];
    if (topTriosIdx.length < 10) {
      topTriosIdx.push(idx);
      topTriosIdx.sort((a, b) => trioCounts[b] - trioCounts[a] || a - b);
    } else if (c > trioCounts[topTriosIdx[9]]) {
      topTriosIdx[9] = idx;
      topTriosIdx.sort((a, b) => trioCounts[b] - trioCounts[a] || a - b);
    }
  }
  const topObservedTriosDescriptiveOnly: TrioDescriptiveRow[] = topTriosIdx.map((idx) => {
    const trio = untrioIndex(idx);
    return {
      trio,
      formatted: trio.map(formatQuini6Ball).join('-'),
      observed: trioCounts[idx],
      expected: expTrio,
    };
  });

  const f5TriosDescriptive: TrioDescriptiveSummary = {
    totalTriosEnumerated: 15180,
    expectedCountPerTrio: expTrio,
    sdPerTrio: sdTrio,
    observedMeanCount: trioMeanObs,
    observedVarianceCount: trioVarAcc / (QUINI6_TOTAL_TRIOS - 1),
    maxCountObserved: maxTrio,
    minCountObserved: Number.isFinite(minTrio) ? minTrio : 0,
    countHistogram,
    topObservedTriosDescriptiveOnly,
    individualHypothesisTestsRun: 0,
    noteNonPredictive:
      'Estadística descriptiva sobre 15.180 tríos sin pruebas individuales ni valor predictivo bajo H0.',
  };

  return {
    modality,
    drawCount: n,
    pearsonX2,
    exactHypergeometricX2Mean: QUINI6_EXACT_HYPERGEOMETRIC_X2_MEAN,
    f1MaxAbsZ,
    f1MaxAbsZBall,
    ballRows,
    pairDispersion,
    f2MaxAbsZ,
    f2MaxAbsZPair,
    topObservedPairsDescriptiveOnly: sortedDescPairs.slice(0, 10),
    bottomObservedPairsDescriptiveOnly: sortedAscPairs.slice(0, 10),
    sum,
    evenCount,
    range,
    consecutivePairs,
    consecutiveTransitions,
    observedIntersectionSum,
    expectedIntersectionSum,
    expectedIntersectionSumSd,
    observedMeanIntersection,
    overlapHistogram,
    f5TriosDescriptive,
  };
}
