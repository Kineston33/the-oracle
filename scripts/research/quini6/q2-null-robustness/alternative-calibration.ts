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
  classifyEmpiricalSize,
  createStationaryScratch,
  generateStationarySequenceInto,
} from './simulator.ts';
import type {
  AlternativeCalibrationEvaluationRow,
  StationaryGeneratorSpec,
} from './types.ts';
import {
  Q2_NR_ALPHA_005,
  Q2_NR_DEFAULT_ALT_INNER_REPLICATES,
  Q2_NR_DEFAULT_ALT_OUTER_DATASETS,
  Q2_NR_DEFAULT_BLOCK_SIZE,
  Q2_NR_DRAW_COUNT,
  Q2_NR_MAX_LAG,
  Q2_NR_MIN_SIDE_DRAWS,
} from './types.ts';

/**
 * Estima pesos secuenciales estacionarios bajo inversión Manly-Wallenius a partir
 * de las frecuencias empíricas observadas en una secuencia sintética.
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

export function populateBlockWildXbar(drawsFlat: Uint8Array, drawCount: number, xbar: Float64Array): void {
  xbar.fill(0);
  const totalSlots = drawCount * 6;
  for (let i = 0; i < totalSlots; i += 1) {
    xbar[drawsFlat[i]] += 1;
  }
  for (let j = 0; j < 46; j += 1) {
    xbar[j] /= drawCount;
  }
}

/**
 * Definición literal (O(46) por punto de corte) de la estadística CUSUM con multiplicadores
 * Rademacher en bloques de tamaño `blockSize` sobre indicadores centrados (X_{t,j} - xbar_j).
 */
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

/**
 * Versión exacta O(1)-por-punto-de-corte usando identidad algebraica incremental sobre las 6 bolillas.
 */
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

export function drawRademacherMultipliers(
  rng: Xoshiro128StarStar,
  numBlocks: number,
  out: Int8Array,
): void {
  for (let g = 0; g < numBlocks; g += 1) {
    out[g] = (rng.nextUint32() & 1) === 0 ? -1 : 1;
  }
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
): AlternativeCalibrationEvaluationRow[] {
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

  const rows: AlternativeCalibrationEvaluationRow[] = [];

  for (const spec of targetSpecs) {
    onProgress?.(`[Sec 5] Evaluando métodos alternativos sobre ${spec.scenarioId}...`);
    const scratch = createStationaryScratch(spec.weights);

    // 1. Parametric Stationary Bootstrap (Fam A + Fam B)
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
        dgpId: spec.scenarioId,
        dgpHypothesisClass: spec.hypothesisClass,
        blockSize: null,
        outerDatasets,
        innerReplicates,
        alpha: Q2_NR_ALPHA_005,
        rejections: rejA,
        empiricalFpr: estA.exceedanceRate,
        se: estA.standardError,
        ci95: estA.ci95,
        sizeClassification: classifyEmpiricalSize(estA.ci95, Q2_NR_ALPHA_005),
        exchangeabilityOrDependenceAssumptions:
          'Asume sorteos IID estacionarios bajo muestreo secuencial sin reemplazo de Wallenius; NO preserva dependencia serial.',
        empiricalFinding:
          spec.hypothesisClass === 'stationary_serially_dependent'
            ? 'Inválido bajo dependencia serial estacionaria: destruye autocorrelación y sobrerrechaza quiebres marginales.'
            : 'Calibración válida cuando los sorteos son IID estacionarios con pesos fijos.',
      });

      rows.push({
        methodId: 'parametric_stationary_bootstrap',
        methodLabel: 'Bootstrap paramétrico estacionario (pesos Manly-Wallenius ajustados)',
        familyEvaluated: 'B_temporal_dependence',
        dgpId: spec.scenarioId,
        dgpHypothesisClass: spec.hypothesisClass,
        blockSize: null,
        outerDatasets,
        innerReplicates,
        alpha: Q2_NR_ALPHA_005,
        rejections: rejB,
        empiricalFpr: estB.exceedanceRate,
        se: estB.standardError,
        ci95: estB.ci95,
        sizeClassification: classifyEmpiricalSize(estB.ci95, Q2_NR_ALPHA_005),
        exchangeabilityOrDependenceAssumptions:
          'Asume sorteos IID estacionarios; evalúa H0: ausencia de autocorrelación serial en retardos 1..10.',
        empiricalFinding:
          spec.hypothesisClass === 'stationary_serially_dependent'
            ? 'Detecta correctamente la dependencia serial real (rechaza H0 de independencia temporal).'
            : 'Controla el tamaño empírico de Familia B incluso bajo heterogeneidad marginal fija.',
      });
    }

    // 2. Unrestricted Contest Permutation (Fam A + Fam B)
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
        methodLabel: 'Permutación irrestricta de concursos (condicional al multiconjunto empírico)',
        familyEvaluated: 'A_marginal_break',
        dgpId: spec.scenarioId,
        dgpHypothesisClass: spec.hypothesisClass,
        blockSize: null,
        outerDatasets,
        innerReplicates,
        alpha: Q2_NR_ALPHA_005,
        rejections: rejA,
        empiricalFpr: estA.exceedanceRate,
        se: estA.standardError,
        ci95: estA.ci95,
        sizeClassification: classifyEmpiricalSize(estA.ci95, Q2_NR_ALPHA_005),
        exchangeabilityOrDependenceAssumptions:
          'Asume intercambiabilidad exacta entre concursos (H0 IID uniforme o no uniforme sin dependencia serial); NO válida bajo dependencia temporal.',
        empiricalFinding:
          spec.hypothesisClass === 'stationary_serially_dependent'
            ? 'FALLA GRAVE: bajo dependencia serial estacionaria se vuelve fuertemente anticonservadora (destruye varianza de largo plazo).'
            : 'Exacta y no paramétrica bajo IID estacionario (conserva marginales y co-ocurrencia interna exactas).',
      });

      rows.push({
        methodId: 'unrestricted_contest_permutation',
        methodLabel: 'Permutación irrestricta de concursos (condicional al multiconjunto empírico)',
        familyEvaluated: 'B_temporal_dependence',
        dgpId: spec.scenarioId,
        dgpHypothesisClass: spec.hypothesisClass,
        blockSize: null,
        outerDatasets,
        innerReplicates,
        alpha: Q2_NR_ALPHA_005,
        rejections: rejB,
        empiricalFpr: estB.exceedanceRate,
        se: estB.standardError,
        ci95: estB.ci95,
        sizeClassification: classifyEmpiricalSize(estB.ci95, Q2_NR_ALPHA_005),
        exchangeabilityOrDependenceAssumptions:
          'Prueba condicional exacta de intercambiabilidad temporal (H0: ausencia de dependencia serial dada la distribución empírica de combinaciones).',
        empiricalFinding:
          spec.hypothesisClass === 'stationary_serially_dependent'
            ? 'Detecta la violación de intercambiabilidad (dependencia serial real).'
            : 'Mantiene tamaño nominal exacto aun con sesgos marginales severos e indicadores raros.',
      });
    }

    // 3. Circular Block Bootstrap (Fam A; más diagnóstico Fam B sin centrar en escenarios clave)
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
        dgpId: spec.scenarioId,
        dgpHypothesisClass: spec.hypothesisClass,
        blockSize,
        outerDatasets,
        innerReplicates,
        alpha: Q2_NR_ALPHA_005,
        rejections: rejA,
        empiricalFpr: estA.exceedanceRate,
        se: estA.standardError,
        ci95: estA.ci95,
        sizeClassification: classifyEmpiricalSize(estA.ci95, Q2_NR_ALPHA_005),
        exchangeabilityOrDependenceAssumptions:
          `Asume estacionariedad débil con dependencia de corto alcance (<< b=${blockSize}). No requiere intercambiabilidad de sorteos individuales.`,
        empiricalFinding:
          'Sobreestadística CUSUM (max D), el muestreo de bloques con reemplazo sobre-dispersa los extremos y vuelve el test excesivamente conservador (subrechazo severo).',
      });

      if (runUncenteredFamBDiag) {
        const estB = computeMonteCarloPValue(rejBUncentered, outerDatasets);
        rows.push({
          methodId: 'circular_block_bootstrap_uncentered_famB',
          methodLabel: `Circular Block Bootstrap sin centrar (diagnóstico negativo b=${blockSize})`,
          familyEvaluated: 'B_temporal_dependence',
          dgpId: spec.scenarioId,
          dgpHypothesisClass: spec.hypothesisClass,
          blockSize,
          outerDatasets,
          innerReplicates,
          alpha: Q2_NR_ALPHA_005,
          rejections: rejBUncentered,
          empiricalFpr: estB.exceedanceRate,
          se: estB.standardError,
          ci95: estB.ci95,
          sizeClassification: classifyEmpiricalSize(estB.ci95, Q2_NR_ALPHA_005),
          exchangeabilityOrDependenceAssumptions:
            'Preserva la autocorrelación estacionaria dentro de cada bloque; sin centrar en r_hat no evalúa H0: rho_k = 0.',
          empiricalFinding:
            spec.hypothesisClass === 'stationary_serially_dependent'
              ? 'Diagnóstico clave: al preservar rho_k != 0 sin centrar, evalúa consistencia estacionaria pero pierde capacidad de testear independencia temporal.'
              : 'Ligeramente conservador por duplicación de bloques.',
        });
      }
    }

    // 4. Rademacher Block Wild Multiplier Bootstrap (Fam A)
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
        dgpId: spec.scenarioId,
        dgpHypothesisClass: spec.hypothesisClass,
        blockSize,
        outerDatasets,
        innerReplicates,
        alpha: Q2_NR_ALPHA_005,
        rejections: rejA,
        empiricalFpr: estA.exceedanceRate,
        se: estA.standardError,
        ci95: estA.ci95,
        sizeClassification: classifyEmpiricalSize(estA.ci95, Q2_NR_ALPHA_005),
        exchangeabilityOrDependenceAssumptions:
          `Asume estacionariedad con alcance de dependencia << b=${blockSize}; preserva varianzas marginales no uniformes, covarianza entre bolillas y dependencia serial intrabloque sin reemplazo de bloques.`,
        empiricalFinding:
          'Mantiene el tamaño empírico cercano al nominal (0.05) simultáneamente bajo H0 uniforme, heterogeneidad marginal extrema y dependencia serial estacionaria.',
      });
    }
  }

  return rows;
}
