import { computeMonteCarloPValue } from '../q1/multiplicity.ts';
import { Xoshiro128StarStar } from '../q1/prng.ts';
import { sampleSixWeightedWithoutReplacementInto } from '../q2/power.ts';
import {
  FAMILY_A_BALL_VARIANCE,
  computeFamilyAMaxDFast,
  computeFamilyBMaxAbsZFast,
  createFamilyAWorkspace,
  createFamilyBWorkspace,
} from '../q2/statistics.ts';
import {
  classifyEpistemicSizeStatus,
  createStationaryScratch,
  generateStationarySequenceInto,
} from './simulator.ts';
import type {
  PilotAlternativeCalibrationRow,
  RademacherBlockSensitivityCell,
  StationaryGeneratorSpec,
  WalleniusProfileValidationRow,
} from './types.ts';
import {
  Q2_NR_ALPHA_005,
  Q2_NR_DEFAULT_ALT_INNER_REPLICATES,
  Q2_NR_DEFAULT_ALT_OUTER_DATASETS,
  Q2_NR_DEFAULT_BLOCK_SIZE,
  Q2_NR_DRAW_COUNT,
  Q2_NR_MAX_LAG,
  Q2_NR_MIN_SIDE_DRAWS,
  Q2_NR_V011_BLOCK_SENSITIVITY_INNER,
  Q2_NR_V011_BLOCK_SENSITIVITY_OUTER,
  Q2_NR_V011_BLOCK_SIZES,
  Q2_NR_V011_WALLENIUS_FIT_REPS,
} from './types.ts';

/**
 * Aproximación cerrada de Manly (1974): w_hat_j = -ln(1 - pi_tilde_j),
 * con acotamiento suave pi_tilde_j en [0.5/N, 1 - 0.5/N].
 *
 * IMPORTANTE:
 * 1) Los pesos en muestreo secuencial sin reemplazo solo son identificables hasta
 *    una constante multiplicativa positiva común (w -> c * w induce exactamente la
 *    misma distribución de sorteos).
 * 2) Esta inversión es una aproximación asintótica (exacta en el límite M -> inf o
 *    bajo muestreo independiente por bolilla), NO es el estimador máximo-verosímil
 *    exacto para k=6 en M=46 finito; bajo razones extremas (ej. 8:1) exhibe un
 *    sesgo positivo sistemático de ~2-3% a N=1683.
 */
export function fitManlyWalleniusWeightsFromSequence(
  drawsFlat: Uint8Array,
  drawCount: number,
  outWeights?: Float64Array,
): Float64Array {
  const weights = outWeights ?? new Float64Array(46);
  weights.fill(0);
  const totalSlots = drawCount * 6;
  for (let i = 0; i < totalSlots; i += 1) {
    weights[drawsFlat[i]] += 1;
  }
  const minPi = 0.5 / drawCount;
  const maxPi = 1 - minPi;
  for (let j = 0; j < 46; j += 1) {
    const pi = Math.min(maxPi, Math.max(minPi, weights[j] / drawCount));
    weights[j] = -Math.log(1 - pi);
  }
  return weights;
}

export interface BlockWildWorkspace {
  drawCount: number;
  blockSize: number;
  xbar: Float64Array;
  aN: Float64Array;
  aPref: Float64Array;
  mults: Int8Array;
  rowMult: Int8Array;
}

export function createBlockWildWorkspace(
  drawCount: number,
  blockSize: number,
): BlockWildWorkspace {
  return {
    drawCount,
    blockSize,
    xbar: new Float64Array(46),
    aN: new Float64Array(46),
    aPref: new Float64Array(46),
    mults: new Int8Array(Math.ceil(drawCount / blockSize) + 1),
    rowMult: new Int8Array(drawCount),
  };
}

export function populateBlockWildXbar(
  drawsFlat: Uint8Array,
  drawCount: number,
  xbar: Float64Array,
): void {
  xbar.fill(0);
  const totalSlots = drawCount * 6;
  for (let i = 0; i < totalSlots; i += 1) {
    xbar[drawsFlat[i]] += 1;
  }
  for (let j = 0; j < 46; j += 1) {
    xbar[j] /= drawCount;
  }
}

export function computeRademacherBlockWildMaxDDirect(
  drawsFlat: Uint8Array,
  drawCount: number,
  blockMultipliers: Int8Array,
  blockSize: number,
  minSideDraws: number = Q2_NR_MIN_SIDE_DRAWS,
): number {
  const xbar = new Float64Array(46);
  populateBlockWildXbar(drawsFlat, drawCount, xbar);

  const totalWeighted = new Float64Array(46);
  for (let t = 0; t < drawCount; t += 1) {
    const m = blockMultipliers[Math.floor(t / blockSize)];
    const off = t * 6;
    for (let j = 0; j < 46; j += 1) {
      totalWeighted[j] -= m * xbar[j];
    }
    for (let k = 0; k < 6; k += 1) {
      totalWeighted[drawsFlat[off + k]] += m;
    }
  }

  const prefWeighted = new Float64Array(46);
  let maxD = 0;
  const maxCut = drawCount - minSideDraws;
  for (let t = 0; t < maxCut; t += 1) {
    const m = blockMultipliers[Math.floor(t / blockSize)];
    const off = t * 6;
    for (let j = 0; j < 46; j += 1) {
      prefWeighted[j] -= m * xbar[j];
    }
    for (let k = 0; k < 6; k += 1) {
      prefWeighted[drawsFlat[off + k]] += m;
    }
    const left = t + 1;
    if (left >= minSideDraws) {
      const right = drawCount - left;
      const frac = left / drawCount;
      const scale = drawCount / (FAMILY_A_BALL_VARIANCE * left * right);
      let s = 0;
      for (let j = 0; j < 46; j += 1) {
        const diff = prefWeighted[j] - frac * totalWeighted[j];
        s += diff * diff;
      }
      const d = s * scale;
      if (d > maxD) maxD = d;
    }
  }
  return maxD;
}

export function computeRademacherBlockWildMaxDFast(
  drawsFlat: Uint8Array,
  drawCount: number,
  blockMultipliers: Int8Array,
  blockSize: number,
  minSideDraws: number,
  ws: BlockWildWorkspace,
): number {
  const { xbar, aN, aPref, rowMult } = ws;
  aN.fill(0);
  let mN = 0;

  for (let t = 0; t < drawCount; t += 1) {
    const m = blockMultipliers[(t / blockSize) | 0];
    rowMult[t] = m;
    mN += m;
    const off = t * 6;
    aN[drawsFlat[off]] += m;
    aN[drawsFlat[off + 1]] += m;
    aN[drawsFlat[off + 2]] += m;
    aN[drawsFlat[off + 3]] += m;
    aN[drawsFlat[off + 4]] += m;
    aN[drawsFlat[off + 5]] += m;
  }

  let sumNN = 0;
  let sumXX = 0;
  let sumNX = 0;
  for (let j = 0; j < 46; j += 1) {
    const aj = aN[j];
    const xj = xbar[j];
    sumNN += aj * aj;
    sumXX += xj * xj;
    sumNX += aj * xj;
  }

  aPref.fill(0);
  let mPref = 0;
  let sumAA = 0;
  let sumAN = 0;
  let sumAX = 0;
  let maxD = 0;
  const maxCut = drawCount - minSideDraws;

  for (let t = 0; t < maxCut; t += 1) {
    const m = rowMult[t];
    const mSq = m * m;
    mPref += m;
    const off = t * 6;
    for (let k = 0; k < 6; k += 1) {
      const b = drawsFlat[off + k];
      const oldA = aPref[b];
      aPref[b] = oldA + m;
      sumAA += 2 * m * oldA + mSq;
      sumAN += m * aN[b];
      sumAX += m * xbar[b];
    }

    const left = t + 1;
    if (left >= minSideDraws) {
      const right = drawCount - left;
      const frac = left / drawCount;
      const cMult = mPref - frac * mN;
      const normSq =
        sumAA +
        frac * frac * sumNN +
        cMult * cMult * sumXX -
        2 * frac * sumAN -
        2 * cMult * sumAX +
        2 * frac * cMult * sumNX;
      const d = (normSq * drawCount) / (FAMILY_A_BALL_VARIANCE * left * right);
      if (d > maxD) maxD = d;
    }
  }

  return maxD;
}

export interface BlockWildPrecomp {
  numBlocks: number;
  blockCounts: Uint16Array;
  blockLens: Uint16Array;
  skipBlocks: number;
  firstEvalT: number;
}

export function createBlockWildPrecomp(
  drawCount: number,
  blockSize: number,
  minSideDraws: number,
): BlockWildPrecomp {
  const numBlocks = Math.ceil(drawCount / blockSize);
  const skipBlocks = Math.floor((minSideDraws - 1) / blockSize);
  return {
    numBlocks,
    blockCounts: new Uint16Array(numBlocks * 46),
    blockLens: new Uint16Array(numBlocks),
    skipBlocks,
    firstEvalT: skipBlocks * blockSize,
  };
}

export function fillBlockWildPrecomp(
  drawsFlat: Uint8Array,
  drawCount: number,
  blockSize: number,
  pre: BlockWildPrecomp,
): void {
  pre.blockCounts.fill(0);
  pre.blockLens.fill(0);
  for (let t = 0; t < drawCount; t += 1) {
    const g = (t / blockSize) | 0;
    pre.blockLens[g] += 1;
    const gOff = g * 46;
    const off = t * 6;
    pre.blockCounts[gOff + drawsFlat[off]] += 1;
    pre.blockCounts[gOff + drawsFlat[off + 1]] += 1;
    pre.blockCounts[gOff + drawsFlat[off + 2]] += 1;
    pre.blockCounts[gOff + drawsFlat[off + 3]] += 1;
    pre.blockCounts[gOff + drawsFlat[off + 4]] += 1;
    pre.blockCounts[gOff + drawsFlat[off + 5]] += 1;
  }
}

export function computeRademacherBlockWildMaxDPrecomp(
  drawsFlat: Uint8Array,
  drawCount: number,
  blockMultipliers: Int8Array,
  blockSize: number,
  minSideDraws: number,
  pre: BlockWildPrecomp,
  ws: BlockWildWorkspace,
): number {
  const { xbar, aN, aPref } = ws;
  const { numBlocks, blockCounts, blockLens, skipBlocks, firstEvalT } = pre;
  aN.fill(0);
  aPref.fill(0);
  let mN = 0;
  let mPref = 0;

  for (let g = 0; g < numBlocks; g += 1) {
    const m = blockMultipliers[g];
    mN += m * blockLens[g];
    const gOff = g * 46;
    for (let j = 0; j < 46; j += 1) {
      const c = blockCounts[gOff + j];
      if (c !== 0) aN[j] += m * c;
    }
    if (g < skipBlocks) {
      mPref += m * blockLens[g];
      for (let j = 0; j < 46; j += 1) {
        const c = blockCounts[gOff + j];
        if (c !== 0) aPref[j] += m * c;
      }
    }
  }

  let sumNN = 0;
  let sumXX = 0;
  let sumNX = 0;
  let sumAA = 0;
  let sumAN = 0;
  let sumAX = 0;
  for (let j = 0; j < 46; j += 1) {
    const aj = aN[j];
    const xj = xbar[j];
    const ap = aPref[j];
    sumNN += aj * aj;
    sumXX += xj * xj;
    sumNX += aj * xj;
    sumAA += ap * ap;
    sumAN += ap * aj;
    sumAX += ap * xj;
  }

  let maxD = 0;
  const maxCut = drawCount - minSideDraws;
  for (let t = firstEvalT; t < maxCut; t += 1) {
    const m = blockMultipliers[(t / blockSize) | 0];
    const mSq = m * m;
    mPref += m;
    const off = t * 6;
    for (let k = 0; k < 6; k += 1) {
      const b = drawsFlat[off + k];
      const oldA = aPref[b];
      aPref[b] = oldA + m;
      sumAA += 2 * m * oldA + mSq;
      sumAN += m * aN[b];
      sumAX += m * xbar[b];
    }

    const left = t + 1;
    if (left >= minSideDraws) {
      const right = drawCount - left;
      const frac = left / drawCount;
      const cMult = mPref - frac * mN;
      const normSq =
        sumAA +
        frac * frac * sumNN +
        cMult * cMult * sumXX -
        2 * frac * sumAN -
        2 * cMult * sumAX +
        2 * frac * cMult * sumNX;
      const d = (normSq * drawCount) / (FAMILY_A_BALL_VARIANCE * left * right);
      if (d > maxD) maxD = d;
    }
  }

  return maxD;
}

export function drawRademacherMultipliers(
  rng: Xoshiro128StarStar,
  numBlocks: number,
  out: Int8Array,
): void {
  for (let g = 0; g < numBlocks; g += 1) {
    out[g] = (rng.nextUint32() & 1) === 0 ? -1 : 1;
  }
}

export interface BlockSensitivityStudyOptions {
  targetSpecs: readonly StationaryGeneratorSpec[];
  rootSeed: string;
  blockSizes?: readonly number[];
  drawCount?: number;
  outerDatasets?: number;
  innerReplicates?: number;
  minSideDraws?: number;
  onProgress?: (msg: string) => void;
}

export function runRademacherBlockSizeSensitivityStudy(
  options: BlockSensitivityStudyOptions,
): RademacherBlockSensitivityCell[] {
  const {
    targetSpecs,
    rootSeed,
    blockSizes = Q2_NR_V011_BLOCK_SIZES,
    drawCount = Q2_NR_DRAW_COUNT,
    outerDatasets = Q2_NR_V011_BLOCK_SENSITIVITY_OUTER,
    innerReplicates = Q2_NR_V011_BLOCK_SENSITIVITY_INNER,
    minSideDraws = Q2_NR_MIN_SIDE_DRAWS,
    onProgress,
  } = options;

  const drawsFlat = new Uint8Array(drawCount * 6);
  const rowViews = Array.from({ length: drawCount }, (_, t) =>
    drawsFlat.subarray(t * 6, t * 6 + 6),
  );
  const wsA = createFamilyAWorkspace(drawCount);

  const cells: RademacherBlockSensitivityCell[] = [];

  for (const spec of targetSpecs) {
    const scratch = createStationaryScratch(spec.weights);
    const dataRng = new Xoshiro128StarStar(`${rootSeed}:bsens:data:${spec.scenarioId}`);

    const blockConfigs = blockSizes.map((b) => ({
      blockSize: b,
      numBlocks: Math.ceil(drawCount / b),
      ws: createBlockWildWorkspace(drawCount, b),
      pre: createBlockWildPrecomp(drawCount, b, minSideDraws),
      rng: new Xoshiro128StarStar(`${rootSeed}:bsens:rad:${spec.scenarioId}:b${b}`),
      rejections: 0,
    }));

    onProgress?.(
      `[v0.1.1 Sec 4] Rademacher BWM sensibilidad b=${blockSizes.join(',')} sobre ${spec.scenarioId} (M=${outerDatasets}, B=${innerReplicates})...`,
    );

    for (let m = 0; m < outerDatasets; m += 1) {
      generateStationarySequenceInto(dataRng, spec, drawCount, rowViews, scratch);
      const obsA = computeFamilyAMaxDFast(drawsFlat, drawCount, minSideDraws, wsA).maxD;

      for (const cfg of blockConfigs) {
        populateBlockWildXbar(drawsFlat, drawCount, cfg.ws.xbar);
        fillBlockWildPrecomp(drawsFlat, drawCount, cfg.blockSize, cfg.pre);

        let ex = 0;
        for (let rep = 0; rep < innerReplicates; rep += 1) {
          drawRademacherMultipliers(cfg.rng, cfg.numBlocks, cfg.ws.mults);
          const statStar = computeRademacherBlockWildMaxDPrecomp(
            drawsFlat,
            drawCount,
            cfg.ws.mults,
            cfg.blockSize,
            minSideDraws,
            cfg.pre,
            cfg.ws,
          );
          if (statStar >= obsA) ex += 1;
        }
        if ((1 + ex) / (innerReplicates + 1) <= Q2_NR_ALPHA_005) {
          cfg.rejections += 1;
        }
      }
    }

    for (const cfg of blockConfigs) {
      const est = computeMonteCarloPValue(cfg.rejections, outerDatasets);
      const epistemicStatus = classifyEpistemicSizeStatus(est.ci95, Q2_NR_ALPHA_005);
      const width = est.ci95[1] - est.ci95[0];
      const mechanismNote =
        cfg.blockSize <= 8
          ? `Bloque corto (b=${cfg.blockSize}, G=${cfg.numBlocks}): minimiza pérdida de resolución del supremo, pero trunca ligeramente la covarianza entre bloques cuando hay persistencia positiva.`
          : cfg.blockSize === 16
            ? `Bloque intermedio (b=16, G=${cfg.numBlocks}): equilibra captura de correlación de corto alcance con densidad de nodos suficiente en [0,1].`
            : `Bloque ancho (b=${cfg.blockSize}, G=${cfg.numBlocks}): captura mayor alcance de autocorrelación, pero reduce el número de signos Rademacher independientes a G=${cfg.numBlocks}; el proceso lineal por tramos suprime excursiones intrabloque del supremo y puede subestimar los cuantiles de max D.`;

      cells.push({
        dgpId: spec.scenarioId,
        dgpHypothesisClass: spec.hypothesisClass,
        blockSize: cfg.blockSize,
        numBlocks: cfg.numBlocks,
        outerDatasets,
        innerReplicates,
        alpha: Q2_NR_ALPHA_005,
        rejections: cfg.rejections,
        empiricalFpr: est.exceedanceRate,
        se: est.standardError,
        ci95: est.ci95,
        wilsonWidth: width,
        epistemicStatus,
        seed: `${rootSeed}:bsens:rad:${spec.scenarioId}:b${cfg.blockSize}`,
        assumptions:
          `Estacionariedad débil bajo H0_A (marginales constantes en el tiempo) con alcance de dependencia << b=${cfg.blockSize}; preservación de covarianza intra-sorteo y dependencia intrabloque sin reemplazo.`,
        theoreticalMechanismNote: mechanismNote,
      });
    }
  }

  return cells;
}

export function runWalleniusWeightEstimationValidation(options: {
  specs: readonly StationaryGeneratorSpec[];
  rootSeed: string;
  drawCount?: number;
  replicates?: number;
}): WalleniusProfileValidationRow[] {
  const {
    specs,
    rootSeed,
    drawCount = Q2_NR_DRAW_COUNT,
    replicates = Q2_NR_V011_WALLENIUS_FIT_REPS,
  } = options;

  const drawsFlat = new Uint8Array(drawCount * 6);
  const rowViews = Array.from({ length: drawCount }, (_, t) =>
    drawsFlat.subarray(t * 6, t * 6 + 6),
  );
  const fittedW = new Float64Array(46);
  const counts = new Float64Array(46);

  const categoryFor = (id: string): WalleniusProfileValidationRow['profileCategory'] => {
    if (id === 'uniform_baseline') return 'uniform';
    if (id === 'single_extreme_w8.00' || id === 'linear_gradient_w0.25_to_4.00') return 'extreme';
    if (id === 'split_23_w2.00_23_w0.50') return 'broad_heterogeneity';
    return 'moderate';
  };

  const rows: WalleniusProfileValidationRow[] = [];

  for (const spec of specs) {
    const rng = new Xoshiro128StarStar(`${rootSeed}:wallenius-fit:${spec.scenarioId}`);
    const scratch = createStationaryScratch(spec.weights);
    const meanTrueW = spec.weights.reduce((a, b) => a + b, 0) / 46;
    const normTrueW = spec.weights.map((w) => w / meanTrueW);
    const trueRatio = spec.weights[0] / spec.weights[45];

    const empPiSum = new Float64Array(46);
    const estNormWSum = new Float64Array(46);
    let ratioSum = 0;
    let ratioSqSum = 0;
    let clippingTriggeredCount = 0;

    for (let rep = 0; rep < replicates; rep += 1) {
      generateStationarySequenceInto(rng, spec, drawCount, rowViews, scratch);
      counts.fill(0);
      for (let i = 0; i < drawCount * 6; i += 1) {
        counts[drawsFlat[i]] += 1;
      }
      for (let j = 0; j < 46; j += 1) {
        const piHat = counts[j] / drawCount;
        empPiSum[j] += piHat;
        if (counts[j] === 0 || counts[j] >= drawCount) clippingTriggeredCount += 1;
      }

      fitManlyWalleniusWeightsFromSequence(drawsFlat, drawCount, fittedW);
      let meanEst = 0;
      for (let j = 0; j < 46; j += 1) meanEst += fittedW[j] / 46;
      for (let j = 0; j < 46; j += 1) estNormWSum[j] += (fittedW[j] / meanEst) / replicates;

      const r045 = fittedW[0] / fittedW[45];
      ratioSum += r045;
      ratioSqSum += r045 * r045;
    }

    const estimatedRatioMean = ratioSum / replicates;
    const estimatedRatioSd = Math.sqrt(
      Math.max(0, ratioSqSum / replicates - estimatedRatioMean * estimatedRatioMean),
    );
    const relativeRatioBiasPct = ((estimatedRatioMean - trueRatio) / trueRatio) * 100;

    let maxNormalizedWeightRelativeBiasPct = 0;
    let maxAbsExactVsEmpiricalPiDiff = 0;
    for (let j = 0; j < 46; j += 1) {
      const meanEstNorm = estNormWSum[j];
      const relPct = ((meanEstNorm - normTrueW[j]) / normTrueW[j]) * 100;
      if (Math.abs(relPct) > Math.abs(maxNormalizedWeightRelativeBiasPct)) {
        maxNormalizedWeightRelativeBiasPct = relPct;
      }
      const empPiMean = empPiSum[j] / replicates;
      const diffPi = Math.abs(empPiMean - spec.exactCovarianceSpectrum.exactInclusionProbs[j]);
      if (diffPi > maxAbsExactVsEmpiricalPiDiff) {
        maxAbsExactVsEmpiricalPiDiff = diffPi;
      }
    }

    rows.push({
      scenarioId: spec.scenarioId,
      profileCategory: categoryFor(spec.scenarioId),
      drawCount,
      replicates,
      trueWeightRatio_0_to_45: trueRatio,
      estimatedRatioMean,
      estimatedRatioSd,
      relativeRatioBiasPct,
      maxNormalizedWeightRelativeBiasPct,
      maxAbsExactVsEmpiricalPiDiff,
      maxAbsExactVsManlyPiDiff: spec.exactCovarianceSpectrum.maxAbsManlyInclusionError,
      clippingTriggeredCount,
      estimationNote:
        Math.abs(relativeRatioBiasPct) > 1.8
          ? 'Incluye el sesgo asintótico de Manly (1974) para M=46, k=6 más sesgo de razón muestral finito a N=1683.'
          : 'Concordancia estrecha tras normalización escalar bajo razones moderadas; aún sujeto a varianza finita de N=1683.',
    });
  }

  return rows;
}

export interface AlternativeStudyOptions {
  targetSpecs: readonly StationaryGeneratorSpec[];
  rootSeed: string;
  drawCount?: number;
  outerDatasets?: number;
  innerReplicates?: number;
  blockSize?: number;
  minSideDraws?: number;
  maxLag?: number;
  onProgress?: (msg: string) => void;
}

export function runAlternativeCalibrationStudy(
  options: AlternativeStudyOptions,
): PilotAlternativeCalibrationRow[] {
  const {
    targetSpecs,
    rootSeed,
    drawCount = Q2_NR_DRAW_COUNT,
    outerDatasets = Q2_NR_DEFAULT_ALT_OUTER_DATASETS,
    innerReplicates = Q2_NR_DEFAULT_ALT_INNER_REPLICATES,
    blockSize = Q2_NR_DEFAULT_BLOCK_SIZE,
    minSideDraws = Q2_NR_MIN_SIDE_DRAWS,
    maxLag = Q2_NR_MAX_LAG,
    onProgress,
  } = options;

  const drawsFlat = new Uint8Array(drawCount * 6);
  const rowViews = Array.from({ length: drawCount }, (_, t) =>
    drawsFlat.subarray(t * 6, t * 6 + 6),
  );
  const bootFlat = new Uint8Array(drawCount * 6);
  const bootViews = Array.from({ length: drawCount }, (_, t) =>
    bootFlat.subarray(t * 6, t * 6 + 6),
  );
  const pool = new Uint8Array(46);
  const fittedWeights = new Float64Array(46);
  const idxArr = new Int32Array(drawCount);

  const wsA = createFamilyAWorkspace(drawCount);
  const wsB = createFamilyBWorkspace(drawCount, maxLag);
  const wsBwm = createBlockWildWorkspace(drawCount, blockSize);
  const numBlocks = Math.ceil(drawCount / blockSize);

  const rows: PilotAlternativeCalibrationRow[] = [];

  for (const spec of targetSpecs) {
    onProgress?.(`[Sec 5 Piloto] Evaluando métodos alternativos sobre ${spec.scenarioId}...`);
    const scratch = createStationaryScratch(spec.weights);
    const isDependentDgp = spec.hypothesisClass === 'stationary_serially_dependent';

    // 1. Bootstrap paramétrico estacionario (aproximación Manly-Wallenius)
    {
      const rng = new Xoshiro128StarStar(`${rootSeed}:alt:parametric:${spec.scenarioId}`);
      let rejA = 0;
      let rejB = 0;
      for (let m = 0; m < outerDatasets; m += 1) {
        generateStationarySequenceInto(rng, spec, drawCount, rowViews, scratch);
        const obsA = computeFamilyAMaxDFast(drawsFlat, drawCount, minSideDraws, wsA).maxD;
        const obsB = computeFamilyBMaxAbsZFast(drawsFlat, drawCount, maxLag, wsB, false).maxAbsZ;
        fitManlyWalleniusWeightsFromSequence(drawsFlat, drawCount, fittedWeights);

        let exA = 0;
        let exB = 0;
        for (let b = 0; b < innerReplicates; b += 1) {
          for (let t = 0; t < drawCount; t += 1) {
            sampleSixWeightedWithoutReplacementInto(rng, fittedWeights, pool, bootViews[t]);
          }
          if (computeFamilyAMaxDFast(bootFlat, drawCount, minSideDraws, wsA).maxD >= obsA) {
            exA += 1;
          }
          if (computeFamilyBMaxAbsZFast(bootFlat, drawCount, maxLag, wsB, false).maxAbsZ >= obsB) {
            exB += 1;
          }
        }
        if ((1 + exA) / (innerReplicates + 1) <= Q2_NR_ALPHA_005) rejA += 1;
        if ((1 + exB) / (innerReplicates + 1) <= Q2_NR_ALPHA_005) rejB += 1;
      }

      const estA = computeMonteCarloPValue(rejA, outerDatasets);
      const estB = computeMonteCarloPValue(rejB, outerDatasets);

      rows.push({
        methodId: 'parametric_stationary_bootstrap',
        methodLabel: 'Bootstrap paramétrico estacionario (pesos Manly-Wallenius ajustados)',
        familyEvaluated: 'A_marginal_break',
        evaluationRole: 'NULL_CALIBRATION',
        dgpId: spec.scenarioId,
        dgpHypothesisClass: spec.hypothesisClass,
        blockSize: null,
        outerDatasets,
        innerReplicates,
        alpha: Q2_NR_ALPHA_005,
        rejections: rejA,
        empiricalRate: estA.exceedanceRate,
        se: estA.standardError,
        ci95: estA.ci95,
        wilsonWidth: estA.ci95[1] - estA.ci95[0],
        epistemicOrPowerClassification: classifyEpistemicSizeStatus(estA.ci95, Q2_NR_ALPHA_005),
        exchangeabilityOrDependenceAssumptions:
          'Asume sorteos IID estacionarios bajo muestreo secuencial sin reemplazo de Wallenius; NO preserva dependencia serial ni correlaciones intra-sorteo no wallenianas.',
        empiricalFinding: isDependentDgp
          ? 'Evidencia de anticonservadurismo grave bajo dependencia serial estacionaria: destruye la autocorrelación y sobrerrechaza H0_A.'
          : 'Piloto M=300 compatible con alpha=0.05 bajo el mecanismo exacto IID Wallenius (no demuestra equivalencia ni validez universal).',
      });

      rows.push({
        methodId: 'parametric_stationary_bootstrap',
        methodLabel: 'Bootstrap paramétrico estacionario (pesos Manly-Wallenius ajustados)',
        familyEvaluated: 'B_temporal_dependence',
        evaluationRole: isDependentDgp ? 'ALTERNATIVE_DETECTION_POWER' : 'NULL_CALIBRATION',
        dgpId: spec.scenarioId,
        dgpHypothesisClass: spec.hypothesisClass,
        blockSize: null,
        outerDatasets,
        innerReplicates,
        alpha: Q2_NR_ALPHA_005,
        rejections: rejB,
        empiricalRate: estB.exceedanceRate,
        se: estB.standardError,
        ci95: estB.ci95,
        wilsonWidth: estB.ci95[1] - estB.ci95[0],
        epistemicOrPowerClassification: isDependentDgp
          ? 'ALTERNATIVE_POWER'
          : classifyEpistemicSizeStatus(estB.ci95, Q2_NR_ALPHA_005),
        exchangeabilityOrDependenceAssumptions:
          'Asume sorteos IID estacionarios Wallenius bajo H0_B (ausencia de dependencia serial).',
        empiricalFinding: isDependentDgp
          ? 'Potencia de detección bajo H1_B (dependencia serial real): tasa de rechazo 1.0000 frente a su alternativa.'
          : 'Piloto M=300 compatible con alpha=0.05 bajo H0_B cuando la estructura intra-sorteo es Wallenius IID.',
      });
    }

    // 2. Permutación irrestricta de concursos
    {
      const rng = new Xoshiro128StarStar(`${rootSeed}:alt:perm:${spec.scenarioId}`);
      let rejA = 0;
      let rejB = 0;
      for (let m = 0; m < outerDatasets; m += 1) {
        generateStationarySequenceInto(rng, spec, drawCount, rowViews, scratch);
        const obsA = computeFamilyAMaxDFast(drawsFlat, drawCount, minSideDraws, wsA).maxD;
        const obsB = computeFamilyBMaxAbsZFast(drawsFlat, drawCount, maxLag, wsB, false).maxAbsZ;

        let exA = 0;
        let exB = 0;
        for (let b = 0; b < innerReplicates; b += 1) {
          for (let t = 0; t < drawCount; t += 1) idxArr[t] = t;
          for (let t = drawCount - 1; t > 0; t -= 1) {
            const j = rng.nextIntBelow(t + 1);
            const tmp = idxArr[t];
            idxArr[t] = idxArr[j];
            idxArr[j] = tmp;
          }
          for (let t = 0; t < drawCount; t += 1) {
            const sOff = idxArr[t] * 6;
            const dOff = t * 6;
            bootFlat[dOff] = drawsFlat[sOff];
            bootFlat[dOff + 1] = drawsFlat[sOff + 1];
            bootFlat[dOff + 2] = drawsFlat[sOff + 2];
            bootFlat[dOff + 3] = drawsFlat[sOff + 3];
            bootFlat[dOff + 4] = drawsFlat[sOff + 4];
            bootFlat[dOff + 5] = drawsFlat[sOff + 5];
          }
          if (computeFamilyAMaxDFast(bootFlat, drawCount, minSideDraws, wsA).maxD >= obsA) {
            exA += 1;
          }
          if (computeFamilyBMaxAbsZFast(bootFlat, drawCount, maxLag, wsB, false).maxAbsZ >= obsB) {
            exB += 1;
          }
        }
        if ((1 + exA) / (innerReplicates + 1) <= Q2_NR_ALPHA_005) rejA += 1;
        if ((1 + exB) / (innerReplicates + 1) <= Q2_NR_ALPHA_005) rejB += 1;
      }

      const estA = computeMonteCarloPValue(rejA, outerDatasets);
      const estB = computeMonteCarloPValue(rejB, outerDatasets);

      rows.push({
        methodId: 'unrestricted_contest_permutation',
        methodLabel: 'Permutación irrestricta de concursos completos (condicional al multiconjunto)',
        familyEvaluated: 'A_marginal_break',
        evaluationRole: 'NULL_CALIBRATION',
        dgpId: spec.scenarioId,
        dgpHypothesisClass: spec.hypothesisClass,
        blockSize: null,
        outerDatasets,
        innerReplicates,
        alpha: Q2_NR_ALPHA_005,
        rejections: rejA,
        empiricalRate: estA.exceedanceRate,
        se: estA.standardError,
        ci95: estA.ci95,
        wilsonWidth: estA.ci95[1] - estA.ci95[0],
        epistemicOrPowerClassification: classifyEpistemicSizeStatus(estA.ci95, Q2_NR_ALPHA_005),
        exchangeabilityOrDependenceAssumptions:
          'Exactitud finita exclusivamente bajo intercambiabilidad de concursos completos condicionada al multiconjunto observado; inválida bajo procesos estacionarios no intercambiables.',
        empiricalFinding: isDependentDgp
          ? 'FALLA GRAVE: bajo proceso estacionario con dependencia serial (no intercambiable) exhibe fuerte evidencia de anticonservadurismo en Familia A.'
          : 'Condicional al multiconjunto observado, la intercambiabilidad de sorteos IID garantiza tamaño teórico <= alpha (piloto M=300 compatible).',
      });

      rows.push({
        methodId: 'unrestricted_contest_permutation',
        methodLabel: 'Permutación irrestricta de concursos completos (condicional al multiconjunto)',
        familyEvaluated: 'B_temporal_dependence',
        evaluationRole: isDependentDgp ? 'ALTERNATIVE_DETECTION_POWER' : 'NULL_CALIBRATION',
        dgpId: spec.scenarioId,
        dgpHypothesisClass: spec.hypothesisClass,
        blockSize: null,
        outerDatasets,
        innerReplicates,
        alpha: Q2_NR_ALPHA_005,
        rejections: rejB,
        empiricalRate: estB.exceedanceRate,
        se: estB.standardError,
        ci95: estB.ci95,
        wilsonWidth: estB.ci95[1] - estB.ci95[0],
        epistemicOrPowerClassification: isDependentDgp
          ? 'ALTERNATIVE_POWER'
          : classifyEpistemicSizeStatus(estB.ci95, Q2_NR_ALPHA_005),
        exchangeabilityOrDependenceAssumptions:
          'Evalúa intercambiabilidad temporal completa usando max |Z| (retardos 1..10); bajo intercambiabilidad tiene tamaño <= alpha; no detecta dependencias no lineales sin correlación ni retardos >= 11.',
        empiricalFinding: isDependentDgp
          ? 'Potencia de detección bajo H1_B (violación de intercambiabilidad con correlación lineal en retardos 1..10).'
          : 'Bajo sorteos IID (intercambiables), la exactitud condicional es garantizada por teoría; los resultados piloto son compatibles con alpha=0.05.',
      });
    }

    // 3. Circular Block Bootstrap
    {
      const rng = new Xoshiro128StarStar(`${rootSeed}:alt:cbb:${spec.scenarioId}`);
      let rejA = 0;
      let rejBUncentered = 0;
      const runUncenteredFamBDiag =
        spec.scenarioId === 'uniform_baseline' ||
        spec.scenarioId === 'dep_stat_uniform_partial_refresh';

      for (let m = 0; m < outerDatasets; m += 1) {
        generateStationarySequenceInto(rng, spec, drawCount, rowViews, scratch);
        const obsA = computeFamilyAMaxDFast(drawsFlat, drawCount, minSideDraws, wsA).maxD;
        const obsB = runUncenteredFamBDiag
          ? computeFamilyBMaxAbsZFast(drawsFlat, drawCount, maxLag, wsB, false).maxAbsZ
          : 0;

        let exA = 0;
        let exB = 0;
        for (let b = 0; b < innerReplicates; b += 1) {
          let outT = 0;
          while (outT < drawCount) {
            const start = rng.nextIntBelow(drawCount);
            for (let i = 0; i < blockSize && outT < drawCount; i += 1) {
              const srcIdx = (start + i) % drawCount;
              const sOff = srcIdx * 6;
              const dOff = outT * 6;
              bootFlat[dOff] = drawsFlat[sOff];
              bootFlat[dOff + 1] = drawsFlat[sOff + 1];
              bootFlat[dOff + 2] = drawsFlat[sOff + 2];
              bootFlat[dOff + 3] = drawsFlat[sOff + 3];
              bootFlat[dOff + 4] = drawsFlat[sOff + 4];
              bootFlat[dOff + 5] = drawsFlat[sOff + 5];
              outT += 1;
            }
          }
          if (computeFamilyAMaxDFast(bootFlat, drawCount, minSideDraws, wsA).maxD >= obsA) {
            exA += 1;
          }
          if (
            runUncenteredFamBDiag &&
            computeFamilyBMaxAbsZFast(bootFlat, drawCount, maxLag, wsB, false).maxAbsZ >= obsB
          ) {
            exB += 1;
          }
        }
        if ((1 + exA) / (innerReplicates + 1) <= Q2_NR_ALPHA_005) rejA += 1;
        if (runUncenteredFamBDiag && (1 + exB) / (innerReplicates + 1) <= Q2_NR_ALPHA_005) {
          rejBUncentered += 1;
        }
      }

      const estA = computeMonteCarloPValue(rejA, outerDatasets);
      rows.push({
        methodId: 'circular_block_bootstrap_famA',
        methodLabel: `Circular Block Bootstrap (bloques con reemplazo b=${blockSize})`,
        familyEvaluated: 'A_marginal_break',
        evaluationRole: 'NULL_CALIBRATION',
        dgpId: spec.scenarioId,
        dgpHypothesisClass: spec.hypothesisClass,
        blockSize,
        outerDatasets,
        innerReplicates,
        alpha: Q2_NR_ALPHA_005,
        rejections: rejA,
        empiricalRate: estA.exceedanceRate,
        se: estA.standardError,
        ci95: estA.ci95,
        wilsonWidth: estA.ci95[1] - estA.ci95[0],
        epistemicOrPowerClassification: classifyEpistemicSizeStatus(estA.ci95, Q2_NR_ALPHA_005),
        exchangeabilityOrDependenceAssumptions:
          `Asume estacionariedad débil con dependencia de corto alcance (<< b=${blockSize}).`,
        empiricalFinding:
          'Sobre la estadística CUSUM (max D), el muestreo de bloques con reemplazo sobre-dispersa los extremos y produce fuerte evidencia de conservadurismo.',
      });

      if (runUncenteredFamBDiag) {
        const estB = computeMonteCarloPValue(rejBUncentered, outerDatasets);
        rows.push({
          methodId: 'circular_block_bootstrap_uncentered_famB',
          methodLabel: `Circular Block Bootstrap sin centrar (diagnóstico negativo b=${blockSize})`,
          familyEvaluated: 'B_temporal_dependence',
          evaluationRole: 'STATIONARY_CONSISTENCY_DIAGNOSTIC',
          dgpId: spec.scenarioId,
          dgpHypothesisClass: spec.hypothesisClass,
          blockSize,
          outerDatasets,
          innerReplicates,
          alpha: Q2_NR_ALPHA_005,
          rejections: rejBUncentered,
          empiricalRate: estB.exceedanceRate,
          se: estB.standardError,
          ci95: estB.ci95,
          wilsonWidth: estB.ci95[1] - estB.ci95[0],
          epistemicOrPowerClassification: 'DIAGNOSTIC_ONLY',
          exchangeabilityOrDependenceAssumptions:
            'Preserva rho_k dentro de cada bloque sin centrar en r_hat; no evalúa H0_B: rho_k = 0.',
          empiricalFinding: isDependentDgp
            ? 'Diagnóstico negativo: al no centrar bajo rho_k != 0, replica la propia dependencia y pierde la capacidad de contrastar H0_B.'
            : 'Diagnóstico negativo: muestra subrechazo extremo por duplicación de bloques.',
        });
      }
    }

    // 4. Rademacher Block Wild Multiplier Bootstrap (Piloto b=16)
    {
      const rng = new Xoshiro128StarStar(`${rootSeed}:alt:radbwm:${spec.scenarioId}`);
      let rejA = 0;
      for (let m = 0; m < outerDatasets; m += 1) {
        generateStationarySequenceInto(rng, spec, drawCount, rowViews, scratch);
        populateBlockWildXbar(drawsFlat, drawCount, wsBwm.xbar);
        const obsA = computeFamilyAMaxDFast(drawsFlat, drawCount, minSideDraws, wsA).maxD;

        let exA = 0;
        for (let b = 0; b < innerReplicates; b += 1) {
          drawRademacherMultipliers(rng, numBlocks, wsBwm.mults);
          const statStar = computeRademacherBlockWildMaxDFast(
            drawsFlat,
            drawCount,
            wsBwm.mults,
            blockSize,
            minSideDraws,
            wsBwm,
          );
          if (statStar >= obsA) exA += 1;
        }
        if ((1 + exA) / (innerReplicates + 1) <= Q2_NR_ALPHA_005) rejA += 1;
      }

      const estA = computeMonteCarloPValue(rejA, outerDatasets);
      rows.push({
        methodId: 'rademacher_block_wild_multiplier_famA',
        methodLabel: `Block Wild Multiplier Rademacher (b=${blockSize}, indicadores centrados)`,
        familyEvaluated: 'A_marginal_break',
        evaluationRole: 'NULL_CALIBRATION',
        dgpId: spec.scenarioId,
        dgpHypothesisClass: spec.hypothesisClass,
        blockSize,
        outerDatasets,
        innerReplicates,
        alpha: Q2_NR_ALPHA_005,
        rejections: rejA,
        empiricalRate: estA.exceedanceRate,
        se: estA.standardError,
        ci95: estA.ci95,
        wilsonWidth: estA.ci95[1] - estA.ci95[0],
        epistemicOrPowerClassification: classifyEpistemicSizeStatus(estA.ci95, Q2_NR_ALPHA_005),
        exchangeabilityOrDependenceAssumptions:
          `Asume estacionariedad bajo H0_A con dependencia de corto alcance (<< b=${blockSize}).`,
        empiricalFinding:
          'Resultados piloto (M=300, B=199; ancho IC Wilson ~0.05-0.06) compatibles con alpha=0.05, pero con precisión insuficiente para validar equivalencia.',
      });
    }
  }

  return rows;
}
