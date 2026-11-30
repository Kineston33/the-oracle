import { QUINI6_CANONICAL_MODALITIES } from '../types.ts';
import { computeMonteCarloPValue } from '../q1/multiplicity.ts';
import { Xoshiro128StarStar, sampleSixFromFortySixInto } from '../q1/prng.ts';
import {
  computeMcPValueFromSortedReference,
  generateSortedNullReferenceDistribution,
  generateUniformNullSequenceInto,
} from './simulation.ts';
import {
  computeFamilyAMaxDFast,
  computeFamilyBMaxAbsZFast,
  createFamilyAWorkspace,
  createFamilyBWorkspace,
} from './statistics.ts';
import type {
  ExtractionSeries,
  Q2AlternativeFamily,
  Q2CalibrationAndPowerSummary,
  Q2CalibrationContrastRow,
  Q2PowerScenarioResult,
  Q2PrimaryFamily,
} from './types.ts';
import {
  Q2_ALPHA,
  Q2_DEFAULT_CALIBRATION_NULL_DATASETS,
  Q2_DEFAULT_MC_REPLICATES,
  Q2_DEFAULT_POWER_REPLICATES,
  Q2_DEFAULT_SEED,
  Q2_FAMILY_A_MIN_SIDE_DRAWS,
  Q2_FAMILY_B_MAX_LAG,
  Q2_SINGLE_CONTRAST_ALPHA,
} from './types.ts';

export interface Q2AlternativeScenarioSpec {
  scenarioId: string;
  alternativeType: Q2AlternativeFamily;
  evaluatedContrastFamily: Q2PrimaryFamily;
  weight: number;
  /**
   * Primer concurso 1-based (`1..N`) perteneciente al nuevo régimen ponderado para `abrupt_marginal`.
   * Los concursos `1..(changePointContest1Based - 1)` siguen el régimen nulo uniforme H0, y
   * `changePointContest1Based..N` utilizan el régimen ponderado. `null` fuera de `abrupt_marginal`.
   */
  changePointContest1Based: number | null;
  rampRangeContests1Based: [number, number] | null;
}

export const Q2_PREDEFINED_ALTERNATIVE_SCENARIOS: readonly Q2AlternativeScenarioSpec[] = [
  // 9 escenarios abruptos marginales:
  // changePointContest1Based (421, 842, 1262) es el primer concurso 1-based del nuevo régimen ponderado:
  // - cp=421  -> índice 0-based 420 (concursos 1..420 uniformes; 421..1683 ponderados)
  // - cp=842  -> índice 0-based 841 (concursos 1..841 uniformes; 842..1683 ponderados)
  // - cp=1262 -> índice 0-based 1261 (concursos 1..1261 uniformes; 1262..1683 ponderados)
  {
    scenarioId: 'abrupt_cp421_w1.10',
    alternativeType: 'abrupt_marginal',
    evaluatedContrastFamily: 'A_marginal_break',
    weight: 1.1,
    changePointContest1Based: 421,
    rampRangeContests1Based: null,
  },
  {
    scenarioId: 'abrupt_cp421_w1.25',
    alternativeType: 'abrupt_marginal',
    evaluatedContrastFamily: 'A_marginal_break',
    weight: 1.25,
    changePointContest1Based: 421,
    rampRangeContests1Based: null,
  },
  {
    scenarioId: 'abrupt_cp421_w1.50',
    alternativeType: 'abrupt_marginal',
    evaluatedContrastFamily: 'A_marginal_break',
    weight: 1.5,
    changePointContest1Based: 421,
    rampRangeContests1Based: null,
  },
  {
    scenarioId: 'abrupt_cp842_w1.10',
    alternativeType: 'abrupt_marginal',
    evaluatedContrastFamily: 'A_marginal_break',
    weight: 1.1,
    changePointContest1Based: 842,
    rampRangeContests1Based: null,
  },
  {
    scenarioId: 'abrupt_cp842_w1.25',
    alternativeType: 'abrupt_marginal',
    evaluatedContrastFamily: 'A_marginal_break',
    weight: 1.25,
    changePointContest1Based: 842,
    rampRangeContests1Based: null,
  },
  {
    scenarioId: 'abrupt_cp842_w1.50',
    alternativeType: 'abrupt_marginal',
    evaluatedContrastFamily: 'A_marginal_break',
    weight: 1.5,
    changePointContest1Based: 842,
    rampRangeContests1Based: null,
  },
  {
    scenarioId: 'abrupt_cp1262_w1.10',
    alternativeType: 'abrupt_marginal',
    evaluatedContrastFamily: 'A_marginal_break',
    weight: 1.1,
    changePointContest1Based: 1262,
    rampRangeContests1Based: null,
  },
  {
    scenarioId: 'abrupt_cp1262_w1.25',
    alternativeType: 'abrupt_marginal',
    evaluatedContrastFamily: 'A_marginal_break',
    weight: 1.25,
    changePointContest1Based: 1262,
    rampRangeContests1Based: null,
  },
  {
    scenarioId: 'abrupt_cp1262_w1.50',
    alternativeType: 'abrupt_marginal',
    evaluatedContrastFamily: 'A_marginal_break',
    weight: 1.5,
    changePointContest1Based: 1262,
    rampRangeContests1Based: null,
  },
  // 3 escenarios graduales (rampa lineal concursos 717..966 inclusive, luego constante)
  {
    scenarioId: 'gradual_717_966_w1.10',
    alternativeType: 'gradual_marginal',
    evaluatedContrastFamily: 'A_marginal_break',
    weight: 1.1,
    changePointContest1Based: null,
    rampRangeContests1Based: [717, 966],
  },
  {
    scenarioId: 'gradual_717_966_w1.25',
    alternativeType: 'gradual_marginal',
    evaluatedContrastFamily: 'A_marginal_break',
    weight: 1.25,
    changePointContest1Based: null,
    rampRangeContests1Based: [717, 966],
  },
  {
    scenarioId: 'gradual_717_966_w1.50',
    alternativeType: 'gradual_marginal',
    evaluatedContrastFamily: 'A_marginal_break',
    weight: 1.5,
    changePointContest1Based: null,
    rampRangeContests1Based: [717, 966],
  },
  // 3 escenarios de persistencia temporal (6 bolillas previas con peso 1.10, 1.25 o 1.50)
  {
    scenarioId: 'temporal_lag1_prev6_w1.10',
    alternativeType: 'temporal_persistence',
    evaluatedContrastFamily: 'B_temporal_dependence',
    weight: 1.1,
    changePointContest1Based: null,
    rampRangeContests1Based: null,
  },
  {
    scenarioId: 'temporal_lag1_prev6_w1.25',
    alternativeType: 'temporal_persistence',
    evaluatedContrastFamily: 'B_temporal_dependence',
    weight: 1.25,
    changePointContest1Based: null,
    rampRangeContests1Based: null,
  },
  {
    scenarioId: 'temporal_lag1_prev6_w1.50',
    alternativeType: 'temporal_persistence',
    evaluatedContrastFamily: 'B_temporal_dependence',
    weight: 1.5,
    changePointContest1Based: null,
    rampRangeContests1Based: null,
  },
];

const BASE_POOL_46 = Uint8Array.from({ length: 46 }, (_, i) => i);

/**
 * Muestreo secuencial sin reemplazo de 6 bolillas en [0..45] proporcional a los pesos
 * de las bolillas restantes, usando xoshiro128**.
 */
export function sampleSixWeightedWithoutReplacementInto(
  rng: Xoshiro128StarStar,
  weights: Float64Array,
  scratchPool: Uint8Array,
  out6: Uint8Array,
): void {
  scratchPool.set(BASE_POOL_46);
  let remainingTotalWeight = 0;
  for (let i = 0; i < 46; i += 1) {
    remainingTotalWeight += weights[i];
  }

  for (let k = 0; k < 6; k += 1) {
    const u = rng.nextUint32() / 4294967296; // [0, 1)
    const target = u * remainingTotalWeight;
    let acc = 0;
    let chosenIdx = 45;
    for (let i = k; i < 46; i += 1) {
      acc += weights[scratchPool[i]];
      if (acc > target) {
        chosenIdx = i;
        break;
      }
    }
    const chosenBall = scratchPool[chosenIdx];
    scratchPool[chosenIdx] = scratchPool[k];
    scratchPool[k] = chosenBall;
    out6[k] = chosenBall;
    remainingTotalWeight -= weights[chosenBall];
  }
}

/**
 * Convierte `changePointContest1Based` (definido explícitamente como el primer concurso 1-based
 * perteneciente al nuevo régimen ponderado) en su índice 0-based dentro del arreglo de sorteos.
 * Exige que exista al menos un concurso previo bajo régimen nulo uniforme (`changePointContest1Based >= 2`)
 * y al menos un concurso en el nuevo régimen (`changePointContest1Based <= drawCount`).
 */
export function resolveAbruptChangePointIndex0Based(
  changePointContest1Based: number,
  drawCount: number,
): number {
  if (
    !Number.isSafeInteger(changePointContest1Based) ||
    !Number.isSafeInteger(drawCount) ||
    drawCount < 2 ||
    changePointContest1Based < 2 ||
    changePointContest1Based > drawCount
  ) {
    throw new RangeError(
      `Punto de cambio abrupto inválido (changePointContest1Based=${changePointContest1Based}) para drawCount=${drawCount}; ` +
        `debe ser un entero en [2, ${drawCount}] (primer concurso perteneciente al nuevo régimen ponderado).`,
    );
  }
  return changePointContest1Based - 1;
}

export function generateAlternativeSeriesInto(
  rng: Xoshiro128StarStar,
  spec: Q2AlternativeScenarioSpec,
  drawCount: number,
  drawsFlat: Uint8Array,
  rowViews: Uint8Array[],
  scratchPool: Uint8Array,
  weights: Float64Array,
): void {
  if (spec.alternativeType === 'abrupt_marginal') {
    const targetBall = rng.nextIntBelow(46);
    const changePointContest1Based =
      spec.changePointContest1Based ?? Math.floor(drawCount / 2) + 1;
    const changePointIndex0Based = resolveAbruptChangePointIndex0Based(
      changePointContest1Based,
      drawCount,
    );

    weights.fill(1);
    weights[targetBall] = spec.weight;

    // Concursos 1..(changePointContest1Based - 1) [índices 0..(changePointIndex0Based - 1)]: régimen nulo uniforme
    for (let t = 0; t < changePointIndex0Based; t += 1) {
      sampleSixFromFortySixInto(rng, scratchPool, rowViews[t]);
    }
    // Concursos changePointContest1Based..drawCount [índices changePointIndex0Based..(drawCount - 1)]: nuevo régimen ponderado
    for (let t = changePointIndex0Based; t < drawCount; t += 1) {
      sampleSixWeightedWithoutReplacementInto(rng, weights, scratchPool, rowViews[t]);
    }
    return;
  }

  if (spec.alternativeType === 'gradual_marginal') {
    const targetBall = rng.nextIntBelow(46);
    const [start1, end1] = spec.rampRangeContests1Based ?? [1, drawCount];
    if (
      !Number.isSafeInteger(start1) ||
      !Number.isSafeInteger(end1) ||
      start1 < 1 ||
      end1 > drawCount ||
      start1 >= end1
    ) {
      throw new RangeError(
        `Rango gradual inválido [${start1}, ${end1}] para drawCount=${drawCount}.`,
      );
    }
    const span = end1 - start1;
    weights.fill(1);
    for (let t = 0; t < drawCount; t += 1) {
      const t1 = t + 1;
      if (t1 < start1) {
        sampleSixFromFortySixInto(rng, scratchPool, rowViews[t]);
      } else {
        const w =
          t1 >= end1
            ? spec.weight
            : 1 + ((t1 - start1) / span) * (spec.weight - 1);
        weights[targetBall] = w;
        sampleSixWeightedWithoutReplacementInto(rng, weights, scratchPool, rowViews[t]);
      }
    }
    return;
  }

  // temporal_persistence: las 6 bolillas del concurso t-1 reciben peso `spec.weight` en t.
  weights.fill(1);
  sampleSixFromFortySixInto(rng, scratchPool, rowViews[0]);
  for (let t = 1; t < drawCount; t += 1) {
    const prevOff = (t - 1) * 6;
    for (let k = 0; k < 6; k += 1) {
      weights[drawsFlat[prevOff + k]] = spec.weight;
    }
    sampleSixWeightedWithoutReplacementInto(rng, weights, scratchPool, rowViews[t]);
    for (let k = 0; k < 6; k += 1) {
      weights[drawsFlat[prevOff + k]] = 1;
    }
  }
}

export interface RunCalibrationAndPowerOptions {
  drawCount: number;
  rootSeed?: string;
  referenceMcReplicates?: number;
  nullDatasetsPerContrast?: number;
  powerReplicatesPerScenario?: number;
  minSideDraws?: number;
  maxLag?: number;
  scenarios?: readonly Q2AlternativeScenarioSpec[];
}

export function runCalibrationAndPowerSuite(
  options: RunCalibrationAndPowerOptions,
): Q2CalibrationAndPowerSummary {
  const {
    drawCount,
    rootSeed = Q2_DEFAULT_SEED,
    referenceMcReplicates = Q2_DEFAULT_MC_REPLICATES,
    nullDatasetsPerContrast = Q2_DEFAULT_CALIBRATION_NULL_DATASETS,
    powerReplicatesPerScenario = Q2_DEFAULT_POWER_REPLICATES,
    minSideDraws = Q2_FAMILY_A_MIN_SIDE_DRAWS,
    maxLag = Q2_FAMILY_B_MAX_LAG,
    scenarios = Q2_PREDEFINED_ALTERNATIVE_SCENARIOS,
  } = options;

  // 1. Generar distribuciones nulas de referencia (R = 20.000 por defecto) para los 8 contrastes
  const referenceTables = new Map<string, Float64Array>();
  const marginalCalibration: Q2CalibrationContrastRow[] = [];

  const scratchPool = new Uint8Array(46);
  const drawsFlat = new Uint8Array(drawCount * 6);
  const rowViews = Array.from({ length: drawCount }, (_, t) =>
    drawsFlat.subarray(t * 6, t * 6 + 6),
  );
  const wsA = createFamilyAWorkspace(drawCount);
  const wsB = createFamilyBWorkspace(drawCount, maxLag);

  const refSe005 = Math.sqrt((Q2_ALPHA * (1 - Q2_ALPHA)) / referenceMcReplicates);
  const refSe000625 = Math.sqrt(
    (Q2_SINGLE_CONTRAST_ALPHA * (1 - Q2_SINGLE_CONTRAST_ALPHA)) / referenceMcReplicates,
  );

  for (const family of ['A_marginal_break', 'B_temporal_dependence'] as const) {
    for (const series of QUINI6_CANONICAL_MODALITIES) {
      const contrastId = `${series}:${family}`;
      const refSeed = `${rootSeed}:cal_ref:${series}:${family}`;
      const sortedRef = generateSortedNullReferenceDistribution({
        family,
        drawCount,
        replicates: referenceMcReplicates,
        seed: refSeed,
        minSideDraws,
        maxLag,
      });
      referenceTables.set(contrastId, sortedRef);

      // 2. Evaluar calibración marginal sobre `nullDatasetsPerContrast` (2.000) datasets nulos independientes
      const calRng = new Xoshiro128StarStar(`${rootSeed}:cal_null:${series}:${family}`);
      let fp005 = 0;
      let fp000625 = 0;

      for (let d = 0; d < nullDatasetsPerContrast; d += 1) {
        generateUniformNullSequenceInto(calRng, drawCount, rowViews, scratchPool);
        const stat =
          family === 'A_marginal_break'
            ? computeFamilyAMaxDFast(drawsFlat, drawCount, minSideDraws, wsA).maxD
            : computeFamilyBMaxAbsZFast(drawsFlat, drawCount, maxLag, wsB, false).maxAbsZ;
        const pMc = computeMcPValueFromSortedReference(sortedRef, stat);
        if (pMc <= Q2_ALPHA) fp005 += 1;
        if (pMc <= Q2_SINGLE_CONTRAST_ALPHA) fp000625 += 1;
      }

      const est005 = computeMonteCarloPValue(fp005, nullDatasetsPerContrast);
      const est000625 = computeMonteCarloPValue(fp000625, nullDatasetsPerContrast);

      marginalCalibration.push({
        contrastId,
        series,
        family,
        nullDatasetsEvaluated: nullDatasetsPerContrast,
        referenceMcReplicates,
        falsePositivesAt005: fp005,
        empiricalFprAt005: est005.exceedanceRate,
        fprSeAt005: est005.standardError,
        fprCi95At005: est005.ci95,
        falsePositivesAt000625: fp000625,
        empiricalFprAt000625: est000625.exceedanceRate,
        fprSeAt000625: est000625.standardError,
        fprCi95At000625: est000625.ci95,
        referenceQuantileMcSeAt005: refSe005,
        referenceQuantileMcSeAt000625: refSe000625,
      });
    }
  }

  // 3. Evaluar potencia empírica para cada uno de los 15 escenarios alternativos
  const weights = new Float64Array(46);
  const powerScenarios: Q2PowerScenarioResult[] = [];

  for (const spec of scenarios) {
    const powerRng = new Xoshiro128StarStar(`${rootSeed}:power:${spec.scenarioId}`);
    let rej005 = 0;
    let rej000625 = 0;

    for (let rep = 0; rep < powerReplicatesPerScenario; rep += 1) {
      // Seleccionar una serie objetivo de manera uniforme y generar la secuencia alternativa sintética
      const seriesIdx = powerRng.nextIntBelow(QUINI6_CANONICAL_MODALITIES.length);
      const targetSeries: ExtractionSeries = QUINI6_CANONICAL_MODALITIES[seriesIdx];
      const refTable = referenceTables.get(`${targetSeries}:${spec.evaluatedContrastFamily}`)!;

      generateAlternativeSeriesInto(
        powerRng,
        spec,
        drawCount,
        drawsFlat,
        rowViews,
        scratchPool,
        weights,
      );

      const stat =
        spec.evaluatedContrastFamily === 'A_marginal_break'
          ? computeFamilyAMaxDFast(drawsFlat, drawCount, minSideDraws, wsA).maxD
          : computeFamilyBMaxAbsZFast(drawsFlat, drawCount, maxLag, wsB, false).maxAbsZ;
      const pMc = computeMcPValueFromSortedReference(refTable, stat);
      if (pMc <= Q2_ALPHA) rej005 += 1;
      if (pMc <= Q2_SINGLE_CONTRAST_ALPHA) rej000625 += 1;
    }

    const est005 = computeMonteCarloPValue(rej005, powerReplicatesPerScenario);
    const est000625 = computeMonteCarloPValue(rej000625, powerReplicatesPerScenario);

    powerScenarios.push({
      scenarioId: spec.scenarioId,
      alternativeType: spec.alternativeType,
      evaluatedContrastFamily: spec.evaluatedContrastFamily,
      weight: spec.weight,
      changePointContest1Based: spec.changePointContest1Based,
      rampRangeContests1Based: spec.rampRangeContests1Based,
      replicates: powerReplicatesPerScenario,
      referenceMcReplicates,
      rejectionsAt005: rej005,
      powerAt005: est005.exceedanceRate,
      powerSeAt005: est005.standardError,
      powerCi95At005: est005.ci95,
      rejectionsAt000625: rej000625,
      powerAt000625: est000625.exceedanceRate,
      powerSeAt000625: est000625.standardError,
      powerCi95At000625: est000625.ci95,
      noteInstrumentOnly:
        'Potencia empírica sobre escenarios sintéticos predefinidos (marginal alpha=0.05 y umbral conservador alpha/8=0.00625); describe capacidad de detección del instrumento, nunca propiedad física del Quini 6.',
    });
  }

  return {
    calibrationMethodNote:
      `Cada contraste serie-familia evalúa su tasa de falsos positivos (M=${nullDatasetsPerContrast} datasets nulos independientes) ` +
      `y su potencia empírica (M=${powerReplicatesPerScenario} réplicas por escenario) frente a una distribución nula de referencia independiente ` +
      `de R=${referenceMcReplicates} réplicas Monte Carlo (resolución p_min = 1/(R+1) = ${(1 / (referenceMcReplicates + 1)).toFixed(6)}, ` +
      `evitando M*R = 620M simulaciones anidadas). La incertidumbre binomial externa (Wilson 95% y SE sobre M) y la precisión Monte Carlo del cuantil de referencia ` +
      `(SE_ref(0.05)=${refSe005.toFixed(5)}, SE_ref(0.00625)=${refSe000625.toFixed(5)}) se reportan explícitamente.`,
    referenceMcReplicatesPerContrast: referenceMcReplicates,
    nullDatasetsPerContrast,
    powerReplicatesPerScenario,
    singleFindingConservativeAlpha: Q2_SINGLE_CONTRAST_ALPHA,
    marginalCalibration,
    powerScenarios,
  };
}
