import { QUINI6_CANONICAL_MODALITIES, QUINI6_MODALITY_LABELS } from '../types.ts';
import type { CanonicalModality } from '../types.ts';
import {
  applyBenjaminiHochberg,
  applyBenjaminiYekutieli,
  applyHolmBonferroni,
  computeByHarmonicFactor,
  computeMonteCarloPValue,
} from './multiplicity.ts';
import {
  QUINI6_PAIR_PROB,
  QUINI6_SINGLE_BALL_PROB,
  QUINI6_TOTAL_PAIRS,
  QUINI6_UNIVERSE_SIZE,
  buildNullModelSpec,
  getExactNullShapeDistributions,
} from './null-model.ts';
import { Xoshiro128StarStar, sampleSixFromFortySixInto } from './prng.ts';
import {
  ADJ_BIN_LUT,
  EVEN_BIN_LUT,
  PAIR_INDEX_LUT,
  RANGE_BIN_LUT,
  SUM_BIN_LUT,
  computeObservedModalityMetrics,
  popcount32,
} from './statistics.ts';
import type { ObservedModalityMetrics, ObservedShapeCore } from './statistics.ts';
import {
  Q1_DEFAULT_ALPHA,
  Q1_DEFAULT_FDR_Q,
  Q1_DEFAULT_REPLICATES,
  Q1_DEFAULT_SEED,
  Q1_MIN_CONCLUSIVE_DRAWS,
  Q1_MIN_CONCLUSIVE_REPLICATES,
  Q1_SAMPLING_ALGORITHM,
  Q1_SCHEMA_VERSION,
} from './types.ts';
import type {
  BhSecondaryEntry,
  HolmFamilyEntry,
  MonteCarloPValueEstimate,
  ModalityQ1Result,
  PrimaryHolmFamilySummary,
  Q1AuditReport,
  Q1Verdict,
  ShapeFeatureResult,
  ValidatedQ0Input,
} from './types.ts';

const SHAPE_DISTS = getExactNullShapeDistributions();

function simulateSingleModality(
  observed: ObservedModalityMetrics,
  replicates: number,
  seedUsed: string,
): ModalityQ1Result {
  const n = observed.drawCount;
  const rng = new Xoshiro128StarStar(seedUsed);
  const scratchPool = new Uint8Array(QUINI6_UNIVERSE_SIZE);
  const out6 = new Uint8Array(6);

  const ballCounts = new Int32Array(QUINI6_UNIVERSE_SIZE);
  const pairCounts = new Int32Array(QUINI6_TOTAL_PAIRS);

  const sumBinCount = SHAPE_DISTS.sumBins.length;
  const evenBinCount = SHAPE_DISTS.evenCountBins.length;
  const rangeBinCount = SHAPE_DISTS.rangeBins.length;
  const adjBinCount = SHAPE_DISTS.consecutivePairBins.length;

  const sumBinCounts = new Int32Array(sumBinCount);
  const evenBinCounts = new Int32Array(evenBinCount);
  const rangeBinCounts = new Int32Array(rangeBinCount);
  const adjBinCounts = new Int32Array(adjBinCount);

  const sumExpectedBins = Float64Array.from(SHAPE_DISTS.sumBins, (b) => n * b.exactProbability);
  const evenExpectedBins = Float64Array.from(SHAPE_DISTS.evenCountBins, (b) => n * b.exactProbability);
  const rangeExpectedBins = Float64Array.from(SHAPE_DISTS.rangeBins, (b) => n * b.exactProbability);
  const adjExpectedBins = Float64Array.from(
    SHAPE_DISTS.consecutivePairBins,
    (b) => n * b.exactProbability,
  );

  const expBall = n * QUINI6_SINGLE_BALL_PROB;
  const sdBall = Math.sqrt(n * QUINI6_SINGLE_BALL_PROB * (1 - QUINI6_SINGLE_BALL_PROB));
  const expPair = n * QUINI6_PAIR_PROB;
  const sdPair = Math.sqrt(n * QUINI6_PAIR_PROB * (1 - QUINI6_PAIR_PROB));

  const obsSumAbsDelta = Math.abs(observed.sum.mean - observed.sum.theoreticalMean);
  const obsEvenAbsDelta = Math.abs(observed.evenCount.mean - observed.evenCount.theoreticalMean);
  const obsRangeAbsDelta = Math.abs(observed.range.mean - observed.range.theoreticalMean);
  const obsAdjAbsDelta = Math.abs(
    observed.consecutivePairs.mean - observed.consecutivePairs.theoreticalMean,
  );
  const obsTemporalAbsDelta = Math.abs(
    observed.observedIntersectionSum - observed.expectedIntersectionSum,
  );

  // Exceedance counters
  let excF1PearsonX2 = 0;
  let excF1MaxAbsZ = 0;
  let excF2PairDispersion = 0;
  let excF2MaxAbsZ = 0;
  let excSumMean = 0;
  let excSumChi2 = 0;
  let excEvenMean = 0;
  let excEvenChi2 = 0;
  let excRangeMean = 0;
  let excRangeChi2 = 0;
  let excAdjMean = 0;
  let excAdjChi2 = 0;
  let excTemporalSum = 0;

  for (let rep = 0; rep < replicates; rep += 1) {
    ballCounts.fill(0);
    pairCounts.fill(0);
    sumBinCounts.fill(0);
    evenBinCounts.fill(0);
    rangeBinCounts.fill(0);
    adjBinCounts.fill(0);

    let sumSum = 0;
    let evenSum = 0;
    let rangeSum = 0;
    let adjSum = 0;
    let simIntersectionSum = 0;
    let prevLo = 0;
    let prevHi = 0;

    for (let t = 0; t < n; t += 1) {
      sampleSixFromFortySixInto(rng, scratchPool, out6);
      const d0 = out6[0];
      const d1 = out6[1];
      const d2 = out6[2];
      const d3 = out6[3];
      const d4 = out6[4];
      const d5 = out6[5];

      ballCounts[d0] += 1;
      ballCounts[d1] += 1;
      ballCounts[d2] += 1;
      ballCounts[d3] += 1;
      ballCounts[d4] += 1;
      ballCounts[d5] += 1;

      const b0 = d0 * 46;
      const b1 = d1 * 46;
      const b2 = d2 * 46;
      const b3 = d3 * 46;
      const b4 = d4 * 46;
      pairCounts[PAIR_INDEX_LUT[b0 + d1]] += 1;
      pairCounts[PAIR_INDEX_LUT[b0 + d2]] += 1;
      pairCounts[PAIR_INDEX_LUT[b0 + d3]] += 1;
      pairCounts[PAIR_INDEX_LUT[b0 + d4]] += 1;
      pairCounts[PAIR_INDEX_LUT[b0 + d5]] += 1;
      pairCounts[PAIR_INDEX_LUT[b1 + d2]] += 1;
      pairCounts[PAIR_INDEX_LUT[b1 + d3]] += 1;
      pairCounts[PAIR_INDEX_LUT[b1 + d4]] += 1;
      pairCounts[PAIR_INDEX_LUT[b1 + d5]] += 1;
      pairCounts[PAIR_INDEX_LUT[b2 + d3]] += 1;
      pairCounts[PAIR_INDEX_LUT[b2 + d4]] += 1;
      pairCounts[PAIR_INDEX_LUT[b2 + d5]] += 1;
      pairCounts[PAIR_INDEX_LUT[b3 + d4]] += 1;
      pairCounts[PAIR_INDEX_LUT[b3 + d5]] += 1;
      pairCounts[PAIR_INDEX_LUT[b4 + d5]] += 1;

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
      evenSum += drawEven;
      rangeSum += drawRange;
      adjSum += drawAdj;

      sumBinCounts[SUM_BIN_LUT[drawSum]] += 1;
      evenBinCounts[EVEN_BIN_LUT[drawEven]] += 1;
      rangeBinCounts[RANGE_BIN_LUT[drawRange]] += 1;
      adjBinCounts[ADJ_BIN_LUT[drawAdj]] += 1;

      let curLo = 0;
      let curHi = 0;
      if (d0 < 32) curLo |= 1 << d0;
      else curHi |= 1 << (d0 - 32);
      if (d1 < 32) curLo |= 1 << d1;
      else curHi |= 1 << (d1 - 32);
      if (d2 < 32) curLo |= 1 << d2;
      else curHi |= 1 << (d2 - 32);
      if (d3 < 32) curLo |= 1 << d3;
      else curHi |= 1 << (d3 - 32);
      if (d4 < 32) curLo |= 1 << d4;
      else curHi |= 1 << (d4 - 32);
      if (d5 < 32) curLo |= 1 << d5;
      else curHi |= 1 << (d5 - 32);

      if (t > 0) {
        simIntersectionSum += popcount32(prevLo & curLo) + popcount32(prevHi & curHi);
      }
      prevLo = curLo;
      prevHi = curHi;
    }

    // F1 metrics
    let simX2Num = 0;
    let simMaxBallAbsDev = 0;
    for (let b = 0; b < QUINI6_UNIVERSE_SIZE; b += 1) {
      const dev = ballCounts[b] - expBall;
      simX2Num += dev * dev;
      const absDev = dev < 0 ? -dev : dev;
      if (absDev > simMaxBallAbsDev) simMaxBallAbsDev = absDev;
    }
    const simPearsonX2 = simX2Num / expBall;
    const simF1MaxAbsZ = sdBall > 0 ? simMaxBallAbsDev / sdBall : 0;
    if (simPearsonX2 >= observed.pearsonX2) excF1PearsonX2 += 1;
    if (simF1MaxAbsZ >= observed.f1MaxAbsZ) excF1MaxAbsZ += 1;

    // F2 metrics
    let simPairDispNum = 0;
    let simMaxPairAbsDev = 0;
    for (let p = 0; p < QUINI6_TOTAL_PAIRS; p += 1) {
      const dev = pairCounts[p] - expPair;
      simPairDispNum += dev * dev;
      const absDev = dev < 0 ? -dev : dev;
      if (absDev > simMaxPairAbsDev) simMaxPairAbsDev = absDev;
    }
    const simPairDispersion = simPairDispNum / expPair;
    const simF2MaxAbsZ = sdPair > 0 ? simMaxPairAbsDev / sdPair : 0;
    if (simPairDispersion >= observed.pairDispersion) excF2PairDispersion += 1;
    if (simF2MaxAbsZ >= observed.f2MaxAbsZ) excF2MaxAbsZ += 1;

    // F3 metrics (exploratory)
    if (Math.abs(sumSum / n - observed.sum.theoreticalMean) >= obsSumAbsDelta) excSumMean += 1;
    let simSumChi2 = 0;
    for (let i = 0; i < sumBinCount; i += 1) {
      const d = sumBinCounts[i] - sumExpectedBins[i];
      simSumChi2 += (d * d) / sumExpectedBins[i];
    }
    if (simSumChi2 >= observed.sum.distributionChi2) excSumChi2 += 1;

    if (Math.abs(evenSum / n - observed.evenCount.theoreticalMean) >= obsEvenAbsDelta) excEvenMean += 1;
    let simEvenChi2 = 0;
    for (let i = 0; i < evenBinCount; i += 1) {
      const d = evenBinCounts[i] - evenExpectedBins[i];
      simEvenChi2 += (d * d) / evenExpectedBins[i];
    }
    if (simEvenChi2 >= observed.evenCount.distributionChi2) excEvenChi2 += 1;

    if (Math.abs(rangeSum / n - observed.range.theoreticalMean) >= obsRangeAbsDelta) excRangeMean += 1;
    let simRangeChi2 = 0;
    for (let i = 0; i < rangeBinCount; i += 1) {
      const d = rangeBinCounts[i] - rangeExpectedBins[i];
      simRangeChi2 += (d * d) / rangeExpectedBins[i];
    }
    if (simRangeChi2 >= observed.range.distributionChi2) excRangeChi2 += 1;

    if (Math.abs(adjSum / n - observed.consecutivePairs.theoreticalMean) >= obsAdjAbsDelta) {
      excAdjMean += 1;
    }
    let simAdjChi2 = 0;
    for (let i = 0; i < adjBinCount; i += 1) {
      const d = adjBinCounts[i] - adjExpectedBins[i];
      simAdjChi2 += (d * d) / adjExpectedBins[i];
    }
    if (simAdjChi2 >= observed.consecutivePairs.distributionChi2) excAdjChi2 += 1;

    // F4 metric
    if (Math.abs(simIntersectionSum - observed.expectedIntersectionSum) >= obsTemporalAbsDelta) {
      excTemporalSum += 1;
    }
  }

  function buildShapeResult(
    feature: ShapeFeatureResult['feature'],
    labelEs: string,
    core: ObservedShapeCore,
    excMean: number,
    excChi2: number,
  ): ShapeFeatureResult {
    return {
      feature,
      labelEs,
      exploratory: true,
      observedMean: core.mean,
      theoreticalMean: core.theoreticalMean,
      observedSd: core.sd,
      theoreticalSd: core.theoreticalSd,
      distributionChi2: core.distributionChi2,
      bins: core.bins,
      mcMeanTwoSided: computeMonteCarloPValue(excMean, replicates),
      mcDistributionChi2: computeMonteCarloPValue(excChi2, replicates),
    };
  }

  return {
    modality: observed.modality,
    label: QUINI6_MODALITY_LABELS[observed.modality],
    drawCount: n,
    seedUsed,
    prng: rng.getMetadata(),
    f1Marginal: {
      pearsonX2: observed.pearsonX2,
      naiveChiSquareDf45MeanNote:
        'Bajo muestreo sin reemplazo (6 de 46), E[X²] exacto = 40 (no 45); por ello la calibración es exclusivamente Monte Carlo.',
      exactHypergeometricX2Mean: observed.exactHypergeometricX2Mean,
      maxAbsZ: observed.f1MaxAbsZ,
      maxAbsZBall: observed.f1MaxAbsZBall,
      maxAbsZFormatted: String(observed.f1MaxAbsZBall).padStart(2, '0'),
      balls: observed.ballRows,
      mcPearsonX2: computeMonteCarloPValue(excF1PearsonX2, replicates),
      mcMaxAbsZ: computeMonteCarloPValue(excF1MaxAbsZ, replicates),
    },
    f2Pairs: {
      totalPairsEvaluated: 1035,
      expectedCountPerPair: n * QUINI6_PAIR_PROB,
      sdPerPair: sdPair,
      pairDispersion: observed.pairDispersion,
      maxAbsZ: observed.f2MaxAbsZ,
      maxAbsZPair: observed.f2MaxAbsZPair,
      noteNonPredictive:
        'Listado estrictamente descriptivo; ocupar el primer puesto de frecuencia no constituye señal predictiva bajo H0.',
      topObservedPairsDescriptiveOnly: observed.topObservedPairsDescriptiveOnly,
      bottomObservedPairsDescriptiveOnly: observed.bottomObservedPairsDescriptiveOnly,
      mcPairDispersion: computeMonteCarloPValue(excF2PairDispersion, replicates),
      mcMaxAbsZ: computeMonteCarloPValue(excF2MaxAbsZ, replicates),
    },
    f3ShapeExploratory: {
      sum: buildShapeResult(
        'sum',
        'Suma de las 6 bolillas',
        observed.sum,
        excSumMean,
        excSumChi2,
      ),
      evenCount: buildShapeResult(
        'even_count',
        'Cantidad de números pares (00..44)',
        observed.evenCount,
        excEvenMean,
        excEvenChi2,
      ),
      range: buildShapeResult(
        'range',
        'Rango (máximo - mínimo)',
        observed.range,
        excRangeMean,
        excRangeChi2,
      ),
      consecutivePairs: buildShapeResult(
        'consecutive_pairs',
        'Pares de números consecutivos dentro del sorteo',
        observed.consecutivePairs,
        excAdjMean,
        excAdjChi2,
      ),
    },
    f4Temporal: {
      consecutiveTransitions: observed.consecutiveTransitions,
      observedIntersectionSum: observed.observedIntersectionSum,
      expectedIntersectionSum: observed.expectedIntersectionSum,
      expectedIntersectionSumSd: observed.expectedIntersectionSumSd,
      observedMeanIntersection: observed.observedMeanIntersection,
      theoreticalMeanIntersection: observed.consecutiveTransitions > 0 ? 36 / 46 : 0,
      overlapHistogram: observed.overlapHistogram,
      mcIntersectionSumTwoSided: computeMonteCarloPValue(excTemporalSum, replicates),
    },
    f5TriosDescriptive: observed.f5TriosDescriptive,
  };
}

export interface RunQ1AuditOptions {
  replicates?: number;
  seed?: string;
  alpha?: number;
  fdrQ?: number;
  generatedAt?: string;
}

export interface PrimaryFamilyDefinition {
  familyId: PrimaryHolmFamilySummary['familyId'];
  familyLabel: string;
  statisticName: string;
  extractor: (r: ModalityQ1Result) => { observedValue: number; estimate: MonteCarloPValueEstimate };
}

export const PRIMARY_FAMILY_DEFINITIONS: readonly PrimaryFamilyDefinition[] = [
  {
    familyId: 'F1_pearson_x2',
    familyLabel: 'F1 — Frecuencia marginal (Pearson X² calibrado por MC)',
    statisticName: 'pearsonX2',
    extractor: (r) => ({ observedValue: r.f1Marginal.pearsonX2, estimate: r.f1Marginal.mcPearsonX2 }),
  },
  {
    familyId: 'F1_max_abs_z',
    familyLabel: 'F1 — Frecuencia marginal (máx |z| sobre 46 bolillas)',
    statisticName: 'maxAbsZ_balls',
    extractor: (r) => ({ observedValue: r.f1Marginal.maxAbsZ, estimate: r.f1Marginal.mcMaxAbsZ }),
  },
  {
    familyId: 'F2_pair_dispersion',
    familyLabel: 'F2 — Coocurrencia de pares (dispersión global sobre 1.035 pares)',
    statisticName: 'pairDispersion',
    extractor: (r) => ({
      observedValue: r.f2Pairs.pairDispersion,
      estimate: r.f2Pairs.mcPairDispersion,
    }),
  },
  {
    familyId: 'F2_max_abs_z',
    familyLabel: 'F2 — Coocurrencia de pares (máx |z| sobre 1.035 pares)',
    statisticName: 'maxAbsZ_pairs',
    extractor: (r) => ({ observedValue: r.f2Pairs.maxAbsZ, estimate: r.f2Pairs.mcMaxAbsZ }),
  },
  {
    familyId: 'F4_temporal_intersection_sum',
    familyLabel: 'F4 — Dependencia temporal (suma de intersecciones consecutivas)',
    statisticName: 'consecutiveIntersectionSum',
    extractor: (r) => ({
      observedValue: r.f4Temporal.observedIntersectionSum,
      estimate: r.f4Temporal.mcIntersectionSumTwoSided,
    }),
  },
];

export function buildGlobalPrimaryHolmSummary(
  modalityResults: Record<CanonicalModality, ModalityQ1Result>,
  alpha = Q1_DEFAULT_ALPHA,
): {
  method: 'holm_bonferroni_global_20_primary_tests';
  totalPrimaryTests: number;
  families: PrimaryHolmFamilySummary[];
  anyPrimaryDeviationAfterHolm: boolean;
} {
  const flatRaw: Array<{
    familyId: PrimaryHolmFamilySummary['familyId'];
    modality: CanonicalModality;
    statisticName: string;
    observedValue: number;
    estimate: MonteCarloPValueEstimate;
  }> = [];

  for (const def of PRIMARY_FAMILY_DEFINITIONS) {
    for (const mod of QUINI6_CANONICAL_MODALITIES) {
      const extracted = def.extractor(modalityResults[mod]);
      flatRaw.push({
        familyId: def.familyId,
        modality: mod,
        statisticName: def.statisticName,
        observedValue: extracted.observedValue,
        estimate: extracted.estimate,
      });
    }
  }

  // Corrección global de Holm-Bonferroni sobre los 20 contrastes primarios (5 familias × 4 modalidades)
  const globalHolmPValues = applyHolmBonferroni(flatRaw.map((item) => item.estimate.pValue));

  const perModCount = QUINI6_CANONICAL_MODALITIES.length;
  const families: PrimaryHolmFamilySummary[] = PRIMARY_FAMILY_DEFINITIONS.map((def, famIdx) => {
    const start = famIdx * perModCount;
    const entries: HolmFamilyEntry[] = [];
    for (let offset = 0; offset < perModCount; offset += 1) {
      const flatIdx = start + offset;
      const item = flatRaw[flatIdx];
      const globalP = globalHolmPValues[flatIdx];
      entries.push({
        familyId: item.familyId,
        modality: item.modality,
        statisticName: item.statisticName,
        observedValue: item.observedValue,
        rawMcPValue: item.estimate.pValue,
        globalHolmAdjustedPValue: globalP,
        significantAtAlpha: globalP <= alpha,
        mcEstimate: item.estimate,
      });
    }
    return {
      familyId: def.familyId,
      familyLabel: def.familyLabel,
      alpha,
      entries,
      anySignificantAfterHolm: entries.some((e) => e.significantAtAlpha),
    };
  });

  const anyPrimaryDeviationAfterHolm = families.some((f) => f.anySignificantAfterHolm);

  return {
    method: 'holm_bonferroni_global_20_primary_tests',
    totalPrimaryTests: flatRaw.length,
    families,
    anyPrimaryDeviationAfterHolm,
  };
}

export function runQuini6Q1Audit(
  validatedInput: ValidatedQ0Input,
  options?: RunQ1AuditOptions,
): Q1AuditReport {
  const replicates = options?.replicates ?? Q1_DEFAULT_REPLICATES;
  const rootSeed = options?.seed ?? Q1_DEFAULT_SEED;
  const alpha = options?.alpha ?? Q1_DEFAULT_ALPHA;
  const fdrQ = options?.fdrQ ?? Q1_DEFAULT_FDR_Q;

  if (!Number.isInteger(replicates) || replicates <= 0) {
    throw new RangeError(`--replicates debe ser un entero positivo; recibido '${String(replicates)}'.`);
  }
  if (!rootSeed || rootSeed.trim().length === 0) {
    throw new RangeError('--seed debe ser una cadena no vacía.');
  }

  const draws = validatedInput.dataset.draws;
  const modalityResults = {} as Record<CanonicalModality, ModalityQ1Result>;

  for (const modality of QUINI6_CANONICAL_MODALITIES) {
    const seq = draws.map((d) => d.modalities[modality].numbers);
    const obs = computeObservedModalityMetrics(modality, seq);
    const seedUsed = `${rootSeed}:${modality}`;
    modalityResults[modality] = simulateSingleModality(obs, replicates, seedUsed);
  }

  const primaryMultiplicity = buildGlobalPrimaryHolmSummary(modalityResults, alpha);
  const { families: primaryFamilies, anyPrimaryDeviationAfterHolm } = primaryMultiplicity;

  // Secondary Exploratory Multiplicity: Benjamini-Hochberg (independence/PRDS) + Benjamini-Yekutieli (arbitrary dependence)
  const secondaryRaw: Array<{
    testId: string;
    modality: CanonicalModality;
    feature: ShapeFeatureResult['feature'];
    aspect: 'mean_two_sided' | 'distribution_chi2';
    observedValue: number;
    estimate: MonteCarloPValueEstimate;
  }> = [];

  for (const mod of QUINI6_CANONICAL_MODALITIES) {
    const f3 = modalityResults[mod].f3ShapeExploratory;
    const features: ShapeFeatureResult[] = [f3.sum, f3.evenCount, f3.range, f3.consecutivePairs];
    for (const feat of features) {
      secondaryRaw.push({
        testId: `${mod}.${feat.feature}.mean`,
        modality: mod,
        feature: feat.feature,
        aspect: 'mean_two_sided',
        observedValue: feat.observedMean,
        estimate: feat.mcMeanTwoSided,
      });
      secondaryRaw.push({
        testId: `${mod}.${feat.feature}.distribution_chi2`,
        modality: mod,
        feature: feat.feature,
        aspect: 'distribution_chi2',
        observedValue: feat.distributionChi2,
        estimate: feat.mcDistributionChi2,
      });
    }
  }

  const secondaryRawPValues = secondaryRaw.map((it) => it.estimate.pValue);
  const bhQValues = applyBenjaminiHochberg(secondaryRawPValues);
  const byQValues = applyBenjaminiYekutieli(secondaryRawPValues);
  const byCm = computeByHarmonicFactor(secondaryRawPValues.length);

  const bhEntries: BhSecondaryEntry[] = secondaryRaw.map((it, idx) => ({
    testId: it.testId,
    modality: it.modality,
    feature: it.feature,
    aspect: it.aspect,
    exploratory: true,
    observedValue: it.observedValue,
    rawMcPValue: it.estimate.pValue,
    bhAdjustedQValue: bhQValues[idx],
    significantAtFdr: bhQValues[idx] <= fdrQ,
    byAdjustedQValue: byQValues[idx],
    significantAtFdrBy: byQValues[idx] <= fdrQ,
    mcEstimate: it.estimate,
  }));

  const significantCountAfterBh = bhEntries.filter((e) => e.significantAtFdr).length;
  const significantCountAfterBy = bhEntries.filter((e) => e.significantAtFdrBy).length;

  let verdict: Q1Verdict;
  let verdictRationale: string;

  if (replicates < Q1_MIN_CONCLUSIVE_REPLICATES || draws.length < Q1_MIN_CONCLUSIVE_DRAWS) {
    verdict = 'INCONCLUSO';
    verdictRationale = `Potencia o resolución insuficiente para inferencia concluyente (replicates=${replicates}, mínimo=${Q1_MIN_CONCLUSIVE_REPLICATES}; draws=${draws.length}, mínimo=${Q1_MIN_CONCLUSIVE_DRAWS}).`;
  } else if (anyPrimaryDeviationAfterHolm) {
    const flagged = primaryFamilies
      .filter((f) => f.anySignificantAfterHolm)
      .flatMap((f) =>
        f.entries
          .filter((e) => e.significantAtAlpha)
          .map((e) => `${f.familyId}:${e.modality} (p_Holm_global=${e.globalHolmAdjustedPValue.toFixed(6)})`),
      );
    verdict = 'DESVIACION_DETECTADA';
    verdictRationale = `Se detectó al menos una desviación primaria estadísticamente significativa tras corrección global de Holm-Bonferroni sobre los 20 contrastes primarios (${flagged.join(', ')}). Esto NO implica capacidad predictiva ni recomendación de combinaciones.`;
  } else {
    verdict = 'COMPATIBLE_CON_H0';
    verdictRationale = `Ninguno de los 20 contrastes primarios (5 familias × 4 modalidades: F1 Pearson X², F1 máx|z|, F2 dispersión de pares, F2 máx|z| de pares, F4 intersección temporal) mostró desviación significativa tras calibración Monte Carlo (${replicates} réplicas por modalidad) y corrección global de Holm-Bonferroni (alpha=${alpha}, m=20). Esto indica compatibilidad empírica con H0 y NO constituye prueba absoluta de aleatoriedad física.`;
  }

  const limitations: string[] = [
    'La compatibilidad estadística con H0 (COMPATIBLE_CON_H0) nunca prueba aleatoriedad física absoluta del bolillero ni garantiza estabilidad futura del proceso.',
    'La detección de una desviación estadística (DESVIACION_DETECTADA) tampoco implicaría capacidad predictiva ni ventaja esperada para apuestas.',
    'Las 4 modalidades por concurso se analizan estrictamente por separado; Q1 no asume ni prueba independencia conjunta inter-modalidad mediante agrupación de p-valores.',
    'Las pruebas de forma de extracción (F3) son estrictamente secundarias/exploratorias (BH q=0.05 bajo independencia o dependencia positiva PRDS; sensibilidad conservadora BY q=0.05 bajo dependencia arbitraria) y no reemplazan ni se convierten en familias confirmatorias.',
    'Los 15.180 tríos (F5) se reportan exclusivamente de forma descriptiva (sin miles de pruebas de hipótesis individuales) para evitar inflación extrema de falsos positivos.',
    'En Q0 quedaron 2 comunicados PAC parciales no reproducibles (#3136 y #3267) y 18 PDFs 2026 sin SHA-256 binario en sandbox; Q1 hereda la cobertura muestral de Q0 v1.1.0.',
    'La resolución Monte Carlo plus-one tiene cota inferior p_min = 1 / (R + 1) (para R=5.000, p_min ≈ 0.0002), mientras que el error estándar y el intervalo Wilson del 95% se calculan estrictamente sobre los B éxitos reales observados en R réplicas.',
  ];

  return {
    schemaVersion: Q1_SCHEMA_VERSION,
    generatedAt: options?.generatedAt ?? new Date().toISOString(),
    predictionGenerated: false,
    numberRecommendationsGenerated: false,
    scientificNotice:
      'Auditoría estadística bajo hipótesis nula uniforme sin reemplazo C(46,6)=9.366.819. No genera predicciones, rankings caliente/frío ni combinaciones recomendadas.',
    reproducibilityNote:
      'Versión quini6-q1-v0.1.1: conserva intactos el dataset Q0 v1.1.0, el manifiesto canónico, la semilla raíz (quini6-q1-v0.1.0), el PRNG xoshiro128**, las R=5000 réplicas por modalidad y el muestreo sin reemplazo respecto de v0.1.0. Toda variación frente a v0.1.0 en valores p ajustados se debe exclusivamente a la corrección global de Holm-Bonferroni sobre los 20 contrastes primarios (en lugar de ajustes parciales de 4 modalidades), a la separación de incertidumbre Wilson sobre B/R sin pseudoconteo plus-one y a la inclusión de la sensibilidad BY en F3.',
    inputs: validatedInput.verification,
    nullModel: buildNullModelSpec(draws.length),
    simulationConfig: {
      algorithm: 'xoshiro128**',
      version: 'xoshiro128**-splitmix32-sha256-v1',
      samplingAlgorithm: Q1_SAMPLING_ALGORITHM,
      rootSeed,
      replicatesPerModality: replicates,
      alpha,
      fdrQ,
      liveExternalHttpFetchesDuringRun: 0,
    },
    modalityResults,
    primaryMultiplicity,
    secondaryExploratoryFdr: {
      fdrQ,
      totalSecondaryTests: bhEntries.length,
      exploratoryOnly: true,
      byNormalizationConstantCm: byCm,
      bhAssumptionNote:
        'Benjamini-Hochberg (q=0.05): control FDR exploratorio bajo supuestos de independencia o dependencia positiva (PRDS). No convierte a F3 en familia confirmatoria.',
      bySensitivityNote:
        'Benjamini-Yekutieli (q=0.05): sensibilidad conservadora válida bajo dependencia arbitraria entre las 32 pruebas secundarias F3 mediante factor armónico c(m). No convierte a F3 en familia confirmatoria.',
      entries: bhEntries,
      significantCountAfterBh,
      significantCountAfterBy,
    },
    verdict,
    verdictRationale,
    limitations,
  };
}
