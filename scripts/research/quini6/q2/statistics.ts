import { QUINI6_CANONICAL_MODALITIES } from '../types.ts';
import type {
  BlockCDescriptiveSummary,
  BlockCSeriesPairOverlap,
  ExtractionSeries,
  FamilyADescriptiveArgmax,
  FamilyASeriesObserved,
  FamilyBDescriptiveArgmax,
  FamilyBSeriesObserved,
  FamilyBUndefinedCorrelationRecord,
  FamilyDCalendarPeriodRow,
  FamilyDEffectSizeSummary,
  FamilyDMetricSummary,
  FamilyDSecondarySummary,
  Q2SeriesSequence,
} from './types.ts';
import { Q2_FAMILY_A_MIN_SIDE_DRAWS, Q2_FAMILY_B_MAX_LAG } from './types.ts';

export const FAMILY_A_BALL_PROBABILITY = 6 / 46;
export const FAMILY_A_BALL_VARIANCE = FAMILY_A_BALL_PROBABILITY * (1 - FAMILY_A_BALL_PROBABILITY);

export const FAMILY_B_FEATURE_NAMES = [
  'sum',
  'even_count',
  'range',
  'consecutive_pairs',
] as const;

export type FamilyBFeatureName = (typeof FAMILY_B_FEATURE_NAMES)[number];

export interface FamilyAWorkspace {
  drawCount: number;
  totalCounts: Int32Array;
  leftCounts: Int32Array;
}

export function createFamilyAWorkspace(drawCount: number): FamilyAWorkspace {
  return {
    drawCount,
    totalCounts: new Int32Array(46),
    leftCounts: new Int32Array(46),
  };
}

/**
 * Definición literal de D(s, t) en el punto de corte t (n_L = t, n_R = N - t).
 * Se utiliza para auditoría del máximo observado y verificación en tests contra la forma algebraica rápida.
 */
export function computeFamilyADirectAtCut(
  drawsFlat: Uint8Array,
  drawCount: number,
  leftCount: number,
): { dStat: number; topBall: number; topContribution: number } {
  if (leftCount <= 0 || leftCount >= drawCount) {
    throw new Error(`Punto de corte inválido leftCount=${leftCount} para N=${drawCount}`);
  }
  const rightCount = drawCount - leftCount;
  const denomFactor = FAMILY_A_BALL_VARIANCE * (1 / leftCount + 1 / rightCount);
  const leftCounts = new Int32Array(46);
  const rightCounts = new Int32Array(46);

  for (let t = 0; t < leftCount; t += 1) {
    const off = t * 6;
    for (let k = 0; k < 6; k += 1) {
      leftCounts[drawsFlat[off + k]] += 1;
    }
  }
  for (let t = leftCount; t < drawCount; t += 1) {
    const off = t * 6;
    for (let k = 0; k < 6; k += 1) {
      rightCounts[drawsFlat[off + k]] += 1;
    }
  }

  let dStat = 0;
  let topBall = 0;
  let topContribution = -1;
  for (let j = 0; j < 46; j += 1) {
    const pLeft = leftCounts[j] / leftCount;
    const pRight = rightCounts[j] / rightCount;
    const diff = pLeft - pRight;
    const contrib = (diff * diff) / denomFactor;
    dStat += contrib;
    if (contrib > topContribution) {
      topContribution = contrib;
      topBall = j;
    }
  }

  return { dStat, topBall, topContribution };
}

/**
 * Cálculo exacto y rápido de max_{t} D(s, t) sobre todos los puntos de corte
 * con >= minSideDraws en ambos lados. Reutiliza buffers para 0 asignaciones en Monte Carlo.
 */
export function computeFamilyAMaxDFast(
  drawsFlat: Uint8Array,
  drawCount: number,
  minSideDraws: number = Q2_FAMILY_A_MIN_SIDE_DRAWS,
  ws?: FamilyAWorkspace,
): { maxD: number; argmaxLeftCount: number; admissibleCutpoints: number } {
  if (drawCount < 2 * minSideDraws) {
    throw new Error(
      `No hay puntos de corte admisibles: N=${drawCount} < 2*minSideDraws=${2 * minSideDraws}`,
    );
  }
  const workspace = ws ?? createFamilyAWorkspace(drawCount);
  const totalCounts = workspace.totalCounts;
  const leftCounts = workspace.leftCounts;
  totalCounts.fill(0);
  leftCounts.fill(0);

  const totalSlots = drawCount * 6;
  for (let i = 0; i < totalSlots; i += 1) {
    totalCounts[drawsFlat[i]] += 1;
  }

  let sumTT = 0;
  for (let j = 0; j < 46; j += 1) {
    const tj = totalCounts[j];
    sumTT += tj * tj;
  }

  let sumLL = 0;
  let sumLT = 0;
  for (let t = 0; t < minSideDraws - 1; t += 1) {
    const off = t * 6;
    for (let k = 0; k < 6; k += 1) {
      const b = drawsFlat[off + k];
      const oldL = leftCounts[b];
      leftCounts[b] = oldL + 1;
      sumLL += 2 * oldL + 1;
      sumLT += totalCounts[b];
    }
  }

  const maxCut = drawCount - minSideDraws;
  const n2 = drawCount * drawCount;
  const invBase = 1 / (FAMILY_A_BALL_VARIANCE * drawCount);
  let maxD = -1;
  let argmaxLeftCount = minSideDraws;

  for (let t = minSideDraws; t <= maxCut; t += 1) {
    const off = (t - 1) * 6;
    for (let k = 0; k < 6; k += 1) {
      const b = drawsFlat[off + k];
      const oldL = leftCounts[b];
      leftCounts[b] = oldL + 1;
      sumLL += 2 * oldL + 1;
      sumLT += totalCounts[b];
    }
    const sNumerator = n2 * sumLL - 2 * drawCount * t * sumLT + t * t * sumTT;
    const dVal = (sNumerator * invBase) / (t * (drawCount - t));
    if (dVal > maxD) {
      maxD = dVal;
      argmaxLeftCount = t;
    }
  }

  return {
    maxD,
    argmaxLeftCount,
    admissibleCutpoints: maxCut - minSideDraws + 1,
  };
}

export function evaluateFamilyAObserved(
  sequence: Q2SeriesSequence,
  minSideDraws: number = Q2_FAMILY_A_MIN_SIDE_DRAWS,
): FamilyASeriesObserved {
  const fast = computeFamilyAMaxDFast(sequence.drawsFlat, sequence.drawCount, minSideDraws);
  const cutDetail = computeFamilyADirectAtCut(
    sequence.drawsFlat,
    sequence.drawCount,
    fast.argmaxLeftCount,
  );
  const leftEndIdx = fast.argmaxLeftCount - 1;
  const rightStartIdx = fast.argmaxLeftCount;
  const descriptiveArgmaxOnly: FamilyADescriptiveArgmax = {
    cutpointLeftCount: fast.argmaxLeftCount,
    cutpointRightCount: sequence.drawCount - fast.argmaxLeftCount,
    leftEndDrawId: sequence.drawIds[leftEndIdx],
    rightStartDrawId: sequence.drawIds[rightStartIdx],
    leftEndDate: sequence.dates[leftEndIdx],
    rightStartDate: sequence.dates[rightStartIdx],
    maxDValue: cutDetail.dStat,
    topContributingBall: cutDetail.topBall,
    topContributingBallFormatted: cutDetail.topBall === 0 ? '00' : String(cutDetail.topBall).padStart(2, '0'),
    topBallContribution: cutDetail.topContribution,
    noteDescriptiveOnly:
      'Metadato descriptivo del máximo observado únicamente; prohibido promover este corte como hipótesis confirmatoria post-hoc.',
  };

  return {
    series: sequence.series,
    drawCount: sequence.drawCount,
    minSideDraws,
    admissibleCutpoints: fast.admissibleCutpoints,
    maxD: fast.maxD,
    descriptiveArgmaxOnly,
  };
}

function popcnt32(x: number): number {
  let v = x >>> 0;
  v -= (v >>> 1) & 0x55555555;
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

export interface FamilyBWorkspace {
  drawCount: number;
  maxLag: number;
  loMask: Uint32Array;
  hiMask: Uint32Array;
  totalBallCounts: Int32Array;
  prefixBallCounts: Int32Array; // (maxLag + 1) * 46
  suffixBallCounts: Int32Array; // (maxLag + 1) * 46
  crossBallCounts: Int32Array; // 46
  featValues: Float64Array; // 4 * N
  featPrefix: Float64Array; // 4 * (N + 1)
  featPrefixSq: Float64Array; // 4 * (N + 1)
}

export function createFamilyBWorkspace(
  drawCount: number,
  maxLag: number = Q2_FAMILY_B_MAX_LAG,
): FamilyBWorkspace {
  return {
    drawCount,
    maxLag,
    loMask: new Uint32Array(drawCount),
    hiMask: new Uint32Array(drawCount),
    totalBallCounts: new Int32Array(46),
    prefixBallCounts: new Int32Array((maxLag + 1) * 46),
    suffixBallCounts: new Int32Array((maxLag + 1) * 46),
    crossBallCounts: new Int32Array(46),
    featValues: new Float64Array(4 * drawCount),
    featPrefix: new Float64Array(4 * (drawCount + 1)),
    featPrefixSq: new Float64Array(4 * (drawCount + 1)),
  };
}

/**
 * Implementación de referencia directa de autocorrelación de Pearson retardada por índice consecutivo
 * para validar bit a bit la versión optimizada en workspace.
 */
export function computeLaggedPearsonReference(
  values: ArrayLike<number>,
  lag: number,
): {
  r: number;
  z: number;
  absZ: number;
  undefinedReason: FamilyBUndefinedCorrelationRecord['reason'] | null;
} {
  const n = values.length;
  const m = n - lag;
  if (m <= 1) {
    return { r: 0, z: 0, absZ: 0, undefinedReason: 'insufficient_pairs' };
  }

  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < m; i += 1) {
    sumX += values[i];
    sumY += values[i + lag];
  }
  const meanX = sumX / m;
  const meanY = sumY / m;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = 0; i < m; i += 1) {
    const dx = values[i] - meanX;
    const dy = values[i + lag] - meanY;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }

  const zeroX = sxx <= 1e-12;
  const zeroY = syy <= 1e-12;
  if (zeroX || zeroY) {
    const reason: FamilyBUndefinedCorrelationRecord['reason'] =
      zeroX && zeroY ? 'zero_variance_both' : zeroX ? 'zero_variance_left' : 'zero_variance_right';
    return { r: 0, z: 0, absZ: 0, undefinedReason: reason };
  }

  const r = Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy)));
  const z = Math.sqrt(m) * r;
  return { r, z, absZ: Math.abs(z), undefinedReason: null };
}

export function extractDrawShapeFeatures(ballsSix: ArrayLike<number>, offset: number): {
  sum: number;
  evenCount: number;
  range: number;
  consecutivePairs: number;
} {
  let sum = 0;
  let evenCount = 0;
  let minB = 46;
  let maxB = -1;
  let lo = 0;
  let hi = 0;

  for (let k = 0; k < 6; k += 1) {
    const b = ballsSix[offset + k];
    sum += b;
    if ((b & 1) === 0) evenCount += 1;
    if (b < minB) minB = b;
    if (b > maxB) maxB = b;
    if (b < 32) {
      lo = (lo | (1 << b)) >>> 0;
    } else {
      hi = (hi | (1 << (b - 32))) >>> 0;
    }
  }

  const consecutivePairs =
    popcnt32(lo & (lo >>> 1)) + ((lo >>> 31) & hi & 1) + popcnt32(hi & (hi >>> 1));

  return {
    sum,
    evenCount,
    range: maxB - minB,
    consecutivePairs,
  };
}

export interface FamilyBFastComputation {
  maxAbsZ: number;
  signalLagPairsEvaluated: number;
  undefinedOrZeroVarianceCount: number;
  undefinedRecords: FamilyBUndefinedCorrelationRecord[];
  argmaxSignal: string;
  argmaxLag: number;
  argmaxR: number;
  argmaxZ: number;
  argmaxSamplePairs: number;
}

/**
 * Evalúa max |Z| de Familia B sobre 46 indicadores binarios + 4 rasgos por concurso,
 * para retardos 1..maxLag por índice consecutivo de concurso.
 * En modo Monte Carlo rápido, `collectDiagnostics=false` omite construir arreglos de auditoría.
 */
export function computeFamilyBMaxAbsZFast(
  drawsFlat: Uint8Array,
  drawCount: number,
  maxLag: number = Q2_FAMILY_B_MAX_LAG,
  ws?: FamilyBWorkspace,
  collectDiagnostics: boolean = false,
): FamilyBFastComputation {
  const workspace =
    ws && ws.drawCount === drawCount && ws.maxLag === maxLag
      ? ws
      : createFamilyBWorkspace(drawCount, maxLag);

  const {
    loMask,
    hiMask,
    totalBallCounts,
    prefixBallCounts,
    suffixBallCounts,
    crossBallCounts,
    featValues,
    featPrefix,
    featPrefixSq,
  } = workspace;

  totalBallCounts.fill(0);
  prefixBallCounts.fill(0);
  suffixBallCounts.fill(0);

  const strideN = drawCount;
  const stridePref = drawCount + 1;
  featPrefix[0] = 0;
  featPrefix[stridePref] = 0;
  featPrefix[2 * stridePref] = 0;
  featPrefix[3 * stridePref] = 0;
  featPrefixSq[0] = 0;
  featPrefixSq[stridePref] = 0;
  featPrefixSq[2 * stridePref] = 0;
  featPrefixSq[3 * stridePref] = 0;

  let p0 = 0;
  let p1 = 0;
  let p2 = 0;
  let p3 = 0;
  let q0 = 0;
  let q1 = 0;
  let q2 = 0;
  let q3 = 0;

  for (let t = 0; t < drawCount; t += 1) {
    const off = t * 6;
    let lo = 0;
    let hi = 0;
    let s = 0;
    let ev = 0;
    let mn = 46;
    let mx = -1;

    for (let k = 0; k < 6; k += 1) {
      const b = drawsFlat[off + k];
      totalBallCounts[b] += 1;
      s += b;
      if ((b & 1) === 0) ev += 1;
      if (b < mn) mn = b;
      if (b > mx) mx = b;
      if (b < 32) {
        lo = (lo | (1 << b)) >>> 0;
      } else {
        hi = (hi | (1 << (b - 32))) >>> 0;
      }
    }

    loMask[t] = lo;
    hiMask[t] = hi;
    const rng = mx - mn;
    const consec =
      popcnt32(lo & (lo >>> 1)) + ((lo >>> 31) & hi & 1) + popcnt32(hi & (hi >>> 1));

    featValues[t] = s;
    featValues[strideN + t] = ev;
    featValues[2 * strideN + t] = rng;
    featValues[3 * strideN + t] = consec;

    p0 += s;
    p1 += ev;
    p2 += rng;
    p3 += consec;
    q0 += s * s;
    q1 += ev * ev;
    q2 += rng * rng;
    q3 += consec * consec;

    const tp = t + 1;
    featPrefix[tp] = p0;
    featPrefix[stridePref + tp] = p1;
    featPrefix[2 * stridePref + tp] = p2;
    featPrefix[3 * stridePref + tp] = p3;
    featPrefixSq[tp] = q0;
    featPrefixSq[stridePref + tp] = q1;
    featPrefixSq[2 * stridePref + tp] = q2;
    featPrefixSq[3 * stridePref + tp] = q3;
  }

  // Acumulados estrictos en bordes [0..lag-1] y [N-lag..N-1] para los 46 indicadores binarios.
  const effMaxLag = Math.min(maxLag, Math.max(0, drawCount - 1));
  for (let lag = 1; lag <= effMaxLag; lag += 1) {
    const prevOff = (lag - 1) * 46;
    const curOff = lag * 46;
    for (let j = 0; j < 46; j += 1) {
      prefixBallCounts[curOff + j] = prefixBallCounts[prevOff + j];
      suffixBallCounts[curOff + j] = suffixBallCounts[prevOff + j];
    }
    const leftAddedOff = (lag - 1) * 6;
    const rightAddedOff = (drawCount - lag) * 6;
    for (let k = 0; k < 6; k += 1) {
      prefixBallCounts[curOff + drawsFlat[leftAddedOff + k]] += 1;
      suffixBallCounts[curOff + drawsFlat[rightAddedOff + k]] += 1;
    }
  }

  let maxAbsZ = 0;
  let signalLagPairsEvaluated = 0;
  let undefinedOrZeroVarianceCount = 0;
  const undefinedRecords: FamilyBUndefinedCorrelationRecord[] = [];
  let argmaxSignal = 'ball_00';
  let argmaxLag = 1;
  let argmaxR = 0;
  let argmaxZ = 0;
  let argmaxSamplePairs = Math.max(0, drawCount - 1);

  for (let lag = 1; lag <= maxLag; lag += 1) {
    const m = drawCount - lag;
    const sqrtM = m > 0 ? Math.sqrt(m) : 0;

    if (m <= 1) {
      for (let j = 0; j < 46; j += 1) {
        signalLagPairsEvaluated += 1;
        undefinedOrZeroVarianceCount += 1;
        if (collectDiagnostics) {
          undefinedRecords.push({
            signal: j === 0 ? 'ball_00' : `ball_${String(j).padStart(2, '0')}`,
            lag,
            reason: 'insufficient_pairs',
          });
        }
      }
      for (let f = 0; f < 4; f += 1) {
        signalLagPairsEvaluated += 1;
        undefinedOrZeroVarianceCount += 1;
        if (collectDiagnostics) {
          undefinedRecords.push({
            signal: FAMILY_B_FEATURE_NAMES[f],
            lag,
            reason: 'insufficient_pairs',
          });
        }
      }
      continue;
    }

    // 1. 46 indicadores binarios via bitmask
    crossBallCounts.fill(0);
    for (let t = 0; t < m; t += 1) {
      let cLo = loMask[t] & loMask[t + lag];
      while (cLo !== 0) {
        const bit = 31 - Math.clz32(cLo & -cLo);
        crossBallCounts[bit] += 1;
        cLo = (cLo ^ (1 << bit)) >>> 0;
      }
      let cHi = hiMask[t] & hiMask[t + lag];
      while (cHi !== 0) {
        const bit = 31 - Math.clz32(cHi & -cHi);
        crossBallCounts[32 + bit] += 1;
        cHi = (cHi ^ (1 << bit)) >>> 0;
      }
    }

    const lagOff = lag * 46;
    for (let j = 0; j < 46; j += 1) {
      signalLagPairsEvaluated += 1;
      const sumX = totalBallCounts[j] - suffixBallCounts[lagOff + j];
      const sumY = totalBallCounts[j] - prefixBallCounts[lagOff + j];
      const zeroX = sumX === 0 || sumX === m;
      const zeroY = sumY === 0 || sumY === m;
      if (zeroX || zeroY) {
        undefinedOrZeroVarianceCount += 1;
        if (collectDiagnostics) {
          undefinedRecords.push({
            signal: j === 0 ? 'ball_00' : `ball_${String(j).padStart(2, '0')}`,
            lag,
            reason:
              zeroX && zeroY
                ? 'zero_variance_both'
                : zeroX
                  ? 'zero_variance_left'
                  : 'zero_variance_right',
          });
        }
        continue;
      }
      const varX = sumX - (sumX * sumX) / m;
      const varY = sumY - (sumY * sumY) / m;
      if (varX <= 1e-12 || varY <= 1e-12) {
        undefinedOrZeroVarianceCount += 1;
        if (collectDiagnostics) {
          undefinedRecords.push({
            signal: j === 0 ? 'ball_00' : `ball_${String(j).padStart(2, '0')}`,
            lag,
            reason:
              varX <= 1e-12 && varY <= 1e-12
                ? 'zero_variance_both'
                : varX <= 1e-12
                  ? 'zero_variance_left'
                  : 'zero_variance_right',
          });
        }
        continue;
      }
      const cov = crossBallCounts[j] - (sumX * sumY) / m;
      const r = Math.max(-1, Math.min(1, cov / Math.sqrt(varX * varY)));
      const z = sqrtM * r;
      const az = Math.abs(z);
      if (az > maxAbsZ) {
        maxAbsZ = az;
        if (collectDiagnostics) {
          argmaxSignal = j === 0 ? 'ball_00' : `ball_${String(j).padStart(2, '0')}`;
          argmaxLag = lag;
          argmaxR = r;
          argmaxZ = z;
          argmaxSamplePairs = m;
        }
      }
    }

    // 2. 4 rasgos agregados por concurso (sum, even_count, range, consecutive_pairs)
    for (let f = 0; f < 4; f += 1) {
      signalLagPairsEvaluated += 1;
      const baseV = f * strideN;
      const baseP = f * stridePref;
      const sumX = featPrefix[baseP + m];
      const sumX2 = featPrefixSq[baseP + m];
      const sumY = featPrefix[baseP + drawCount] - featPrefix[baseP + lag];
      const sumY2 = featPrefixSq[baseP + drawCount] - featPrefixSq[baseP + lag];

      const varX = sumX2 - (sumX * sumX) / m;
      const varY = sumY2 - (sumY * sumY) / m;
      const zeroX = varX <= 1e-12;
      const zeroY = varY <= 1e-12;
      if (zeroX || zeroY) {
        undefinedOrZeroVarianceCount += 1;
        if (collectDiagnostics) {
          undefinedRecords.push({
            signal: FAMILY_B_FEATURE_NAMES[f],
            lag,
            reason:
              zeroX && zeroY
                ? 'zero_variance_both'
                : zeroX
                  ? 'zero_variance_left'
                  : 'zero_variance_right',
          });
        }
        continue;
      }

      let cross = 0;
      for (let t = 0; t < m; t += 1) {
        cross += featValues[baseV + t] * featValues[baseV + t + lag];
      }
      const cov = cross - (sumX * sumY) / m;
      const r = Math.max(-1, Math.min(1, cov / Math.sqrt(varX * varY)));
      const z = sqrtM * r;
      const az = Math.abs(z);
      if (az > maxAbsZ) {
        maxAbsZ = az;
        if (collectDiagnostics) {
          argmaxSignal = FAMILY_B_FEATURE_NAMES[f];
          argmaxLag = lag;
          argmaxR = r;
          argmaxZ = z;
          argmaxSamplePairs = m;
        }
      }
    }
  }

  return {
    maxAbsZ,
    signalLagPairsEvaluated,
    undefinedOrZeroVarianceCount,
    undefinedRecords,
    argmaxSignal,
    argmaxLag,
    argmaxR,
    argmaxZ,
    argmaxSamplePairs,
  };
}

export function evaluateFamilyBObserved(
  sequence: Q2SeriesSequence,
  maxLag: number = Q2_FAMILY_B_MAX_LAG,
): FamilyBSeriesObserved {
  const res = computeFamilyBMaxAbsZFast(sequence.drawsFlat, sequence.drawCount, maxLag, undefined, true);
  const descriptiveArgmaxOnly: FamilyBDescriptiveArgmax = {
    signal: res.argmaxSignal,
    lag: res.argmaxLag,
    pearsonR: res.argmaxR,
    zScore: res.argmaxZ,
    absZ: res.maxAbsZ,
    samplePairs: res.argmaxSamplePairs,
    noteDescriptiveOnly:
      'Metadato descriptivo del máximo |Z| observado entre 500 pares señal-retardo; la inferencia se calibra exclusivamente vía max |Z| bajo H0.',
  };

  return {
    series: sequence.series,
    drawCount: sequence.drawCount,
    maxLag,
    signalsEvaluatedCount: 50,
    signalLagPairsEvaluated: res.signalLagPairsEvaluated,
    maxAbsZ: res.maxAbsZ,
    undefinedOrZeroVarianceCount: res.undefinedOrZeroVarianceCount,
    undefinedOrZeroVarianceRecords: res.undefinedRecords,
    descriptiveArgmaxOnly,
  };
}

function buildMaskArraysForSequence(seq: Q2SeriesSequence): { lo: Uint32Array; hi: Uint32Array } {
  const lo = new Uint32Array(seq.drawCount);
  const hi = new Uint32Array(seq.drawCount);
  for (let t = 0; t < seq.drawCount; t += 1) {
    const off = t * 6;
    let l = 0;
    let h = 0;
    for (let k = 0; k < 6; k += 1) {
      const b = seq.drawsFlat[off + k];
      if (b < 32) {
        l = (l | (1 << b)) >>> 0;
      } else {
        h = (h | (1 << (b - 32))) >>> 0;
      }
    }
    lo[t] = l;
    hi[t] = h;
  }
  return { lo, hi };
}

/**
 * Bloque C: Descriptivo de coincidencias entre las 6 parejas de series dentro del mismo concurso.
 * Sin p-valores ni afirmaciones de independencia o dependencia.
 */
export function computeBlockCSeriesPairOverlaps(
  sequences: Record<ExtractionSeries, Q2SeriesSequence>,
): BlockCDescriptiveSummary {
  const masks = {} as Record<ExtractionSeries, { lo: Uint32Array; hi: Uint32Array }>;
  for (const s of QUINI6_CANONICAL_MODALITIES) {
    masks[s] = buildMaskArraysForSequence(sequences[s]);
  }

  const pairs: BlockCSeriesPairOverlap[] = [];
  for (let i = 0; i < QUINI6_CANONICAL_MODALITIES.length; i += 1) {
    for (let j = i + 1; j < QUINI6_CANONICAL_MODALITIES.length; j += 1) {
      const sA = QUINI6_CANONICAL_MODALITIES[i];
      const sB = QUINI6_CANONICAL_MODALITIES[j];
      const n = sequences[sA].drawCount;
      const mA = masks[sA];
      const mB = masks[sB];
      const counts = new Int32Array(7);
      let sum = 0;
      let sumSq = 0;
      let minOverlap = 6;
      let maxOverlap = 0;

      for (let t = 0; t < n; t += 1) {
        const overlap = popcnt32(mA.lo[t] & mB.lo[t]) + popcnt32(mA.hi[t] & mB.hi[t]);
        counts[overlap] += 1;
        sum += overlap;
        sumSq += overlap * overlap;
        if (overlap < minOverlap) minOverlap = overlap;
        if (overlap > maxOverlap) maxOverlap = overlap;
      }

      const meanOverlap = n > 0 ? sum / n : 0;
      const variance = n > 1 ? Math.max(0, (sumSq - (sum * sum) / n) / (n - 1)) : 0;

      pairs.push({
        pairId: `${sA}__vs__${sB}`,
        seriesA: sA,
        seriesB: sB,
        drawCount: n,
        meanOverlap,
        sdOverlap: Math.sqrt(variance),
        minOverlap: n > 0 ? minOverlap : 0,
        maxOverlap: n > 0 ? maxOverlap : 0,
        overlapHistogram: Array.from({ length: 7 }, (_, overlap) => ({
          overlap,
          observedDraws: counts[overlap],
          proportion: n > 0 ? counts[overlap] / n : 0,
        })),
        pValuesComputed: false,
        independenceOrDependenceClaimed: false,
      });
    }
  }

  return {
    totalPairs: 6,
    pValuesComputed: false,
    independenceOrDependenceClaimed: false,
    mathematicalUniformIndependenceReference: 36 / 46,
    referenceInterpretationNote:
      'Referencia matemática pura de 6*6/46 = 36/46 ≈ 0.7826 bajo dos extracciones uniformes independientes sobre 46 bolillas; NO constituye evidencia empírica ni afirmación de independencia física del mecanismo de Quini 6.',
    pairs,
  };
}

function summarizeNumericList(values: number[]): FamilyDMetricSummary {
  const n = values.length;
  if (n === 0) {
    return { mean: 0, sd: 0, min: 0, max: 0 };
  }
  let sum = 0;
  let sumSq = 0;
  let min = values[0];
  let max = values[0];
  for (let i = 0; i < n; i += 1) {
    const v = values[i];
    sum += v;
    sumSq += v * v;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const mean = sum / n;
  const variance = n > 1 ? Math.max(0, (sumSq - (sum * sum) / n) / (n - 1)) : 0;
  return { mean, sd: Math.sqrt(variance), min, max };
}

function computeEffectSizeAcrossYears(
  metric: FamilyDEffectSizeSummary['metric'],
  labelEs: string,
  byYear: Array<{ year: number; values: number[] }>,
): FamilyDEffectSizeSummary {
  const allValues: number[] = [];
  for (const bucket of byYear) {
    for (const v of bucket.values) allValues.push(v);
  }
  const nTotal = allValues.length;
  const globalStats = summarizeNumericList(allValues);

  let ssTotal = 0;
  for (const v of allValues) {
    const d = v - globalStats.mean;
    ssTotal += d * d;
  }

  let ssBetween = 0;
  let minYearMean = { year: byYear[0]?.year ?? 0, mean: Number.POSITIVE_INFINITY };
  let maxYearMean = { year: byYear[0]?.year ?? 0, mean: Number.NEGATIVE_INFINITY };

  for (const bucket of byYear) {
    if (bucket.values.length === 0) continue;
    const m = bucket.values.reduce((acc, v) => acc + v, 0) / bucket.values.length;
    const diff = m - globalStats.mean;
    ssBetween += bucket.values.length * diff * diff;
    if (m < minYearMean.mean) minYearMean = { year: bucket.year, mean: m };
    if (m > maxYearMean.mean) maxYearMean = { year: bucket.year, mean: m };
  }

  if (nTotal === 0) {
    minYearMean = { year: 0, mean: 0 };
    maxYearMean = { year: 0, mean: 0 };
  }

  const etaSquared = ssTotal > 0 ? ssBetween / ssTotal : 0;
  const standardizedSpan =
    globalStats.sd > 0 ? (maxYearMean.mean - minYearMean.mean) / globalStats.sd : 0;

  return {
    metric,
    labelEs,
    globalMean: globalStats.mean,
    globalSd: globalStats.sd,
    etaSquaredAcrossYears: etaSquared,
    standardizedYearMeanSpan: standardizedSpan,
    minYearMean,
    maxYearMean,
  };
}

/**
 * Familia secundaria D: Evolución descriptiva por períodos naturales del calendario (años calendario),
 * agregando las 4 series de extracción por período natural sin pruebas confirmatorias ni cortes post-hoc.
 */
export function computeFamilyDTemporalEvolution(
  sequences: Record<ExtractionSeries, Q2SeriesSequence>,
): FamilyDSecondarySummary {
  const refSeq = sequences[QUINI6_CANONICAL_MODALITIES[0]];
  const nDraws = refSeq.drawCount;

  const yearBuckets = new Map<
    number,
    {
      drawIds: number[];
      sum: number[];
      evenCount: number[];
      range: number[];
      consecutivePairs: number[];
    }
  >();

  for (let t = 0; t < nDraws; t += 1) {
    const year = refSeq.years[t];
    let bucket = yearBuckets.get(year);
    if (!bucket) {
      bucket = {
        drawIds: [],
        sum: [],
        evenCount: [],
        range: [],
        consecutivePairs: [],
      };
      yearBuckets.set(year, bucket);
    }
    bucket.drawIds.push(refSeq.drawIds[t]);

    for (const series of QUINI6_CANONICAL_MODALITIES) {
      const f = extractDrawShapeFeatures(sequences[series].drawsFlat, t * 6);
      bucket.sum.push(f.sum);
      bucket.evenCount.push(f.evenCount);
      bucket.range.push(f.range);
      bucket.consecutivePairs.push(f.consecutivePairs);
    }
  }

  const sortedYears = [...yearBuckets.keys()].sort((a, b) => a - b);
  const periods: FamilyDCalendarPeriodRow[] = sortedYears.map((year) => {
    const b = yearBuckets.get(year)!;
    return {
      year,
      drawCount: b.drawIds.length,
      drawIdSpan: {
        min: Math.min(...b.drawIds),
        max: Math.max(...b.drawIds),
      },
      sum: summarizeNumericList(b.sum),
      evenCount: summarizeNumericList(b.evenCount),
      range: summarizeNumericList(b.range),
      consecutivePairs: summarizeNumericList(b.consecutivePairs),
    };
  });

  const effectSizes: FamilyDEffectSizeSummary[] = [
    computeEffectSizeAcrossYears(
      'sum',
      'Suma de las 6 bolillas por serie-concurso',
      sortedYears.map((y) => ({ year: y, values: yearBuckets.get(y)!.sum })),
    ),
    computeEffectSizeAcrossYears(
      'even_count',
      'Cantidad de bolillas pares por serie-concurso',
      sortedYears.map((y) => ({ year: y, values: yearBuckets.get(y)!.evenCount })),
    ),
    computeEffectSizeAcrossYears(
      'range',
      'Amplitud (máximo - mínimo) por serie-concurso',
      sortedYears.map((y) => ({ year: y, values: yearBuckets.get(y)!.range })),
    ),
    computeEffectSizeAcrossYears(
      'consecutive_pairs',
      'Pares consecutivos por serie-concurso',
      sortedYears.map((y) => ({ year: y, values: yearBuckets.get(y)!.consecutivePairs })),
    ),
  ];

  return {
    groupingUnit: 'calendar_year',
    exploratoryDescriptiveOnly: true,
    confirmatory: false,
    postHocCutpointsPromoted: false,
    periodCount: periods.length,
    periods,
    effectSizes,
    methodologyNote:
      'Descriptivo exploratorio por años calendario naturales (4 series agrupadas por período). Se reportan distribuciones y tamaños de efecto (eta² entre años y rango estandarizado de medias anuales) sin p-valores ni cortes post-hoc confirmatorios.',
  };
}
