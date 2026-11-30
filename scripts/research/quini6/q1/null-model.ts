import { QUINI6_BALL_MAX, QUINI6_BALL_MIN } from '../types.ts';
import type { Quini6NullModelSpec } from './types.ts';

export const QUINI6_UNIVERSE_SIZE = 46 as const;
export const QUINI6_DRAW_SIZE = 6 as const;

export function exactCombination(n: number, k: number): number {
  if (!Number.isInteger(n) || !Number.isInteger(k) || n < 0 || k < 0 || k > n) {
    return 0;
  }
  const r = Math.min(k, n - k);
  let res = 1n;
  for (let i = 1; i <= r; i += 1) {
    res = (res * BigInt(n - r + i)) / BigInt(i);
  }
  const num = Number(res);
  if (!Number.isSafeInteger(num)) {
    throw new RangeError(`C(${n}, ${k}) excede MAX_SAFE_INTEGER`);
  }
  return num;
}

export const QUINI6_TOTAL_COMBINATIONS = exactCombination(
  QUINI6_UNIVERSE_SIZE,
  QUINI6_DRAW_SIZE,
); // 9_366_819

export const QUINI6_TOTAL_PAIRS = exactCombination(QUINI6_UNIVERSE_SIZE, 2); // 1_035
export const QUINI6_TOTAL_TRIOS = exactCombination(QUINI6_UNIVERSE_SIZE, 3); // 15_180

export const QUINI6_JACKPOT_PROB = 1 / QUINI6_TOTAL_COMBINATIONS;
export const QUINI6_SINGLE_BALL_PROB = QUINI6_DRAW_SIZE / QUINI6_UNIVERSE_SIZE; // 6/46 = 3/23
export const QUINI6_PAIR_PROB =
  exactCombination(QUINI6_UNIVERSE_SIZE - 2, QUINI6_DRAW_SIZE - 2) / QUINI6_TOTAL_COMBINATIONS; // 1/69
export const QUINI6_TRIO_PROB =
  exactCombination(QUINI6_UNIVERSE_SIZE - 3, QUINI6_DRAW_SIZE - 3) / QUINI6_TOTAL_COMBINATIONS; // 1/759

export const QUINI6_EXPECTED_CONSECUTIVE_INTERSECTION =
  (QUINI6_DRAW_SIZE * QUINI6_DRAW_SIZE) / QUINI6_UNIVERSE_SIZE; // 36/46

export const QUINI6_CONSECUTIVE_INTERSECTION_VARIANCE =
  (QUINI6_DRAW_SIZE *
    QUINI6_DRAW_SIZE *
    (QUINI6_UNIVERSE_SIZE - QUINI6_DRAW_SIZE) *
    (QUINI6_UNIVERSE_SIZE - QUINI6_DRAW_SIZE)) /
  (QUINI6_UNIVERSE_SIZE * QUINI6_UNIVERSE_SIZE * (QUINI6_UNIVERSE_SIZE - 1)); // 320/529

// Exact theoretical moments for a uniform 6-subset from {0, ..., 45}
export const QUINI6_EXPECTED_DRAW_SUM =
  (QUINI6_DRAW_SIZE * (QUINI6_BALL_MIN + QUINI6_BALL_MAX)) / 2; // 135

// Var(sum) = k * ((M^2 - 1)/12) * ((M - k)/(M - 1)) = 6 * (2115/12) * (40/45) = 940
export const QUINI6_DRAW_SUM_VARIANCE =
  (QUINI6_DRAW_SIZE *
    ((QUINI6_UNIVERSE_SIZE * QUINI6_UNIVERSE_SIZE - 1) / 12) *
    (QUINI6_UNIVERSE_SIZE - QUINI6_DRAW_SIZE)) /
  (QUINI6_UNIVERSE_SIZE - 1); // 940

export const QUINI6_EVEN_UNIVERSE_COUNT = 23; // 0, 2, ..., 44
export const QUINI6_EXPECTED_EVEN_COUNT =
  (QUINI6_DRAW_SIZE * QUINI6_EVEN_UNIVERSE_COUNT) / QUINI6_UNIVERSE_SIZE; // 3

export const QUINI6_EVEN_COUNT_VARIANCE =
  (QUINI6_DRAW_SIZE *
    (QUINI6_EVEN_UNIVERSE_COUNT / QUINI6_UNIVERSE_SIZE) *
    (1 - QUINI6_EVEN_UNIVERSE_COUNT / QUINI6_UNIVERSE_SIZE) *
    (QUINI6_UNIVERSE_SIZE - QUINI6_DRAW_SIZE)) /
  (QUINI6_UNIVERSE_SIZE - 1); // 4/3

// E[max - min] = ((k - 1) / (k + 1)) * (M + 1) = (5/7) * 47 = 235/7
export const QUINI6_EXPECTED_RANGE =
  ((QUINI6_DRAW_SIZE - 1) / (QUINI6_DRAW_SIZE + 1)) * (QUINI6_UNIVERSE_SIZE + 1);

// E[adjacent pairs in draw] = (M - 1) * p_pair = 45 * (1/69) = 15/23
export const QUINI6_EXPECTED_ADJACENT_PAIRS = (QUINI6_UNIVERSE_SIZE - 1) * QUINI6_PAIR_PROB;

// Exact theoretical mean of Pearson X^2 = sum_b (C_b - E)^2 / E under sampling without replacement:
// E[(C_b - E)^2 / E] = (1 - 6/46) = 40/46 -> sum over 46 balls = 46 * 40/46 = 40
export const QUINI6_EXACT_HYPERGEOMETRIC_X2_MEAN =
  QUINI6_UNIVERSE_SIZE * (1 - QUINI6_SINGLE_BALL_PROB);

export function buildNullModelSpec(drawCount: number): Quini6NullModelSpec {
  const n = drawCount;
  const ballVar = QUINI6_SINGLE_BALL_PROB * (1 - QUINI6_SINGLE_BALL_PROB);
  const pairVar = QUINI6_PAIR_PROB * (1 - QUINI6_PAIR_PROB);
  const trioVar = QUINI6_TRIO_PROB * (1 - QUINI6_TRIO_PROB);
  const transitions = Math.max(0, n - 1);

  return {
    universeMin: 0,
    universeMax: 45,
    universeSize: QUINI6_UNIVERSE_SIZE,
    drawSize: QUINI6_DRAW_SIZE,
    totalCombinations: QUINI6_TOTAL_COMBINATIONS,
    jackpotProbability: QUINI6_JACKPOT_PROB,
    singleBallProbability: QUINI6_SINGLE_BALL_PROB,
    pairProbability: QUINI6_PAIR_PROB,
    trioProbability: QUINI6_TRIO_PROB,
    totalPairs: QUINI6_TOTAL_PAIRS,
    totalTrios: QUINI6_TOTAL_TRIOS,
    expectedConsecutiveIntersectionPerStep: QUINI6_EXPECTED_CONSECUTIVE_INTERSECTION,
    consecutiveIntersectionVariancePerStep: QUINI6_CONSECUTIVE_INTERSECTION_VARIANCE,
    expectedDrawSum: QUINI6_EXPECTED_DRAW_SUM,
    drawSumVariance: QUINI6_DRAW_SUM_VARIANCE,
    expectedEvenCount: QUINI6_EXPECTED_EVEN_COUNT,
    evenCountVariance: QUINI6_EVEN_COUNT_VARIANCE,
    expectedRange: QUINI6_EXPECTED_RANGE,
    expectedAdjacentPairsInDraw: QUINI6_EXPECTED_ADJACENT_PAIRS,
    perDrawCountExpectations: {
      draws: n,
      expectedBallCount: n * QUINI6_SINGLE_BALL_PROB,
      ballCountSd: Math.sqrt(n * ballVar),
      expectedPairCount: n * QUINI6_PAIR_PROB,
      pairCountSd: Math.sqrt(n * pairVar),
      expectedTrioCount: n * QUINI6_TRIO_PROB,
      trioCountSd: Math.sqrt(n * trioVar),
      expectedConsecutiveIntersectionSum: transitions * QUINI6_EXPECTED_CONSECUTIVE_INTERSECTION,
      consecutiveIntersectionSumSd: Math.sqrt(
        transitions * QUINI6_CONSECUTIVE_INTERSECTION_VARIANCE,
      ),
    },
  };
}

export function pairIndex(a: number, b: number): number {
  return a * (QUINI6_UNIVERSE_SIZE - 1) - (a * (a - 1)) / 2 + (b - a - 1);
}

export function buildAllPairsList(): Array<[number, number]> {
  const pairs: Array<[number, number]> = new Array(QUINI6_TOTAL_PAIRS);
  let idx = 0;
  for (let a = 0; a < QUINI6_UNIVERSE_SIZE; a += 1) {
    for (let b = a + 1; b < QUINI6_UNIVERSE_SIZE; b += 1) {
      pairs[idx] = [a, b];
      idx += 1;
    }
  }
  return pairs;
}

const C3_FROM_46 = exactCombination(46, 3);
const C3_TABLE: number[] = Array.from({ length: 47 }, (_, n) => exactCombination(n, 3));
const C2_TABLE: number[] = Array.from({ length: 47 }, (_, n) => exactCombination(n, 2));

export function trioIndex(a: number, b: number, c: number): number {
  return (
    C3_FROM_46 -
    C3_TABLE[QUINI6_UNIVERSE_SIZE - a] +
    C2_TABLE[QUINI6_UNIVERSE_SIZE - 1 - a] -
    C2_TABLE[QUINI6_UNIVERSE_SIZE - b] +
    (c - b - 1)
  );
}

export function untrioIndex(targetIdx: number): [number, number, number] {
  let rem = targetIdx;
  for (let a = 0; a < QUINI6_UNIVERSE_SIZE - 2; a += 1) {
    const countA = C2_TABLE[QUINI6_UNIVERSE_SIZE - 1 - a];
    if (rem >= countA) {
      rem -= countA;
      continue;
    }
    for (let b = a + 1; b < QUINI6_UNIVERSE_SIZE - 1; b += 1) {
      const countB = QUINI6_UNIVERSE_SIZE - 1 - b;
      if (rem >= countB) {
        rem -= countB;
        continue;
      }
      return [a, b, b + 1 + rem];
    }
  }
  throw new RangeError(`trio index fuera de rango: ${targetIdx}`);
}

// --- Exact Null Distributions for F3 & F4 Histograms ---

export interface ShapeBinDef {
  label: string;
  exactProbability: number;
}

export interface ExactNullShapeDistributions {
  sumBins: Array<{ min: number; max: number; label: string; exactProbability: number }>;
  sumTheoreticalMean: number;
  sumTheoreticalSd: number;
  evenCountBins: Array<{ values: number[]; label: string; exactProbability: number }>;
  evenCountTheoreticalMean: number;
  evenCountTheoreticalSd: number;
  rangeBins: Array<{ min: number; max: number; label: string; exactProbability: number }>;
  rangeTheoreticalMean: number;
  rangeTheoreticalSd: number;
  consecutivePairBins: Array<{ values: number[]; label: string; exactProbability: number }>;
  consecutivePairTheoreticalMean: number;
  consecutivePairTheoreticalSd: number;
  overlapExactProbs: number[]; // index 0..6
}

let cachedShapeDistributions: ExactNullShapeDistributions | null = null;

export function getExactNullShapeDistributions(): ExactNullShapeDistributions {
  if (cachedShapeDistributions) return cachedShapeDistributions;

  // 1. Exact sum distribution via 6-subset DP over {0..45}, sums range [15..255]
  const maxSum = 255;
  const dp: Float64Array[] = Array.from({ length: 7 }, () => new Float64Array(maxSum + 1));
  dp[0][0] = 1;
  for (let ball = 0; ball < QUINI6_UNIVERSE_SIZE; ball += 1) {
    for (let k = 6; k >= 1; k -= 1) {
      const prev = dp[k - 1];
      const cur = dp[k];
      for (let s = ball; s <= maxSum; s += 1) {
        cur[s] += prev[s - ball];
      }
    }
  }
  const sumExactProbs = new Float64Array(maxSum + 1);
  let sumMean = 0;
  let sumSecondMoment = 0;
  for (let s = 15; s <= maxSum; s += 1) {
    const p = dp[6][s] / QUINI6_TOTAL_COMBINATIONS;
    sumExactProbs[s] = p;
    sumMean += s * p;
    sumSecondMoment += s * s * p;
  }
  const sumRanges: Array<[number, number]> = [
    [15, 89],
    [90, 104],
    [105, 119],
    [120, 134],
    [135, 149],
    [150, 164],
    [165, 179],
    [180, 255],
  ];
  const sumBins = sumRanges.map(([min, max]) => {
    let prob = 0;
    for (let s = min; s <= max; s += 1) prob += sumExactProbs[s];
    return {
      min,
      max,
      label: `${min}-${max}`,
      exactProbability: prob,
    };
  });

  // 2. Exact even-count hypergeometric distribution over {0..6} (grouped tails 0-1 and 5-6 for well-behaved chi2 bins)
  const evenRaw = Array.from({ length: 7 }, (_, j) => {
    const ways =
      exactCombination(QUINI6_EVEN_UNIVERSE_COUNT, j) *
      exactCombination(QUINI6_UNIVERSE_SIZE - QUINI6_EVEN_UNIVERSE_COUNT, QUINI6_DRAW_SIZE - j);
    return ways / QUINI6_TOTAL_COMBINATIONS;
  });
  let evenMean = 0;
  let evenSecond = 0;
  for (let j = 0; j <= 6; j += 1) {
    evenMean += j * evenRaw[j];
    evenSecond += j * j * evenRaw[j];
  }
  const evenGroups: Array<{ values: number[]; label: string }> = [
    { values: [0, 1], label: '0-1' },
    { values: [2], label: '2' },
    { values: [3], label: '3' },
    { values: [4], label: '4' },
    { values: [5, 6], label: '5-6' },
  ];
  const evenCountBins = evenGroups.map((g) => ({
    values: g.values,
    label: g.label,
    exactProbability: g.values.reduce((acc, v) => acc + evenRaw[v], 0),
  }));

  // 3. Exact range distribution: P(R = r) = (46 - r) * C(r - 1, 4) / C(46, 6), r = 5..45
  const rangeExact = new Float64Array(46);
  let rangeMean = 0;
  let rangeSecond = 0;
  for (let r = 5; r <= 45; r += 1) {
    const p = ((46 - r) * exactCombination(r - 1, 4)) / QUINI6_TOTAL_COMBINATIONS;
    rangeExact[r] = p;
    rangeMean += r * p;
    rangeSecond += r * r * p;
  }
  const rangeGroups: Array<[number, number]> = [
    [5, 24],
    [25, 29],
    [30, 33],
    [34, 36],
    [37, 39],
    [40, 42],
    [43, 45],
  ];
  const rangeBins = rangeGroups.map(([min, max]) => {
    let prob = 0;
    for (let r = min; r <= max; r += 1) prob += rangeExact[r];
    return {
      min,
      max,
      label: `${min}-${max}`,
      exactProbability: prob,
    };
  });

  // 4. Exact adjacent consecutive pairs within a draw: #(A = j) = C(5, j) * C(41, 6 - j)
  const adjRaw = Array.from({ length: 6 }, (_, j) => {
    return (exactCombination(5, j) * exactCombination(41, 6 - j)) / QUINI6_TOTAL_COMBINATIONS;
  });
  let adjMean = 0;
  let adjSecond = 0;
  for (let j = 0; j <= 5; j += 1) {
    adjMean += j * adjRaw[j];
    adjSecond += j * j * adjRaw[j];
  }
  const adjGroups: Array<{ values: number[]; label: string }> = [
    { values: [0], label: '0' },
    { values: [1], label: '1' },
    { values: [2], label: '2' },
    { values: [3, 4, 5], label: '3+' },
  ];
  const consecutivePairBins = adjGroups.map((g) => ({
    values: g.values,
    label: g.label,
    exactProbability: g.values.reduce((acc, v) => acc + adjRaw[v], 0),
  }));

  // 5. Exact hypergeometric overlap distribution P(|D_t \cap D_{t+1}| = j)
  const overlapExactProbs = Array.from({ length: 7 }, (_, j) => {
    return (
      (exactCombination(QUINI6_DRAW_SIZE, j) *
        exactCombination(QUINI6_UNIVERSE_SIZE - QUINI6_DRAW_SIZE, QUINI6_DRAW_SIZE - j)) /
      QUINI6_TOTAL_COMBINATIONS
    );
  });

  cachedShapeDistributions = {
    sumBins,
    sumTheoreticalMean: sumMean,
    sumTheoreticalSd: Math.sqrt(Math.max(0, sumSecondMoment - sumMean * sumMean)),
    evenCountBins,
    evenCountTheoreticalMean: evenMean,
    evenCountTheoreticalSd: Math.sqrt(Math.max(0, evenSecond - evenMean * evenMean)),
    rangeBins,
    rangeTheoreticalMean: rangeMean,
    rangeTheoreticalSd: Math.sqrt(Math.max(0, rangeSecond - rangeMean * rangeMean)),
    consecutivePairBins,
    consecutivePairTheoreticalMean: adjMean,
    consecutivePairTheoreticalSd: Math.sqrt(Math.max(0, adjSecond - adjMean * adjMean)),
    overlapExactProbs,
  };
  return cachedShapeDistributions;
}
