import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { QUINI6_CANONICAL_MODALITIES } from '../types.ts';
import type { NormalizedDataset } from '../types.ts';
import { applyHolmBonferroni } from '../q1/multiplicity.ts';
import { Xoshiro128StarStar, sampleSixFromFortySixInto } from '../q1/prng.ts';
import { Q1InputValidationError } from '../q1/input-loader.ts';
import { buildSeriesSequencesFromDataset, loadAndValidateQ2Inputs } from './input.ts';
import type { Q0AuditReportShape } from './input.ts';
import { runCalibrationAndPowerSuite, sampleSixWeightedWithoutReplacementInto } from './power.ts';
import { buildQ2AuditReport, renderQ2ReportMarkdown } from './report.ts';
import { getQ2CliHelpText, parseQ2CliArgs, runQ2PilotBenchmark } from './run-q2.ts';
import { evaluateAndRunQ2Sensitivity } from './sensitivity.ts';
import {
  formatQ2ContrastSubSeed,
  generateUniformNullSequenceInto,
  runAllPrimaryQ2Contrasts,
} from './simulation.ts';
import {
  computeBlockCSeriesPairOverlaps,
  computeFamilyADirectAtCut,
  computeFamilyAMaxDFast,
  computeFamilyBMaxAbsZFast,
  computeFamilyDTemporalEvolution,
  computeLaggedPearsonReference,
  extractDrawShapeFeatures,
} from './statistics.ts';
import type { ExtractionSeries, Q2SeriesSequence } from './types.ts';
import { Q2_SCHEMA_VERSION } from './types.ts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

function makeSyntheticDrawsFlat(drawCount: number, seed: string): Uint8Array {
  const rng = new Xoshiro128StarStar(seed);
  const pool = new Uint8Array(46);
  const drawsFlat = new Uint8Array(drawCount * 6);
  const views = Array.from({ length: drawCount }, (_, t) => drawsFlat.subarray(t * 6, t * 6 + 6));
  generateUniformNullSequenceInto(rng, drawCount, views, pool);
  return drawsFlat;
}

function makeSyntheticSequence(
  series: ExtractionSeries,
  drawsFlat: Uint8Array,
  startYear = 2020,
): Q2SeriesSequence {
  const n = drawsFlat.length / 6;
  const drawIds = new Int32Array(n);
  const years = new Int32Array(n);
  const dates: string[] = [];
  for (let t = 0; t < n; t += 1) {
    drawIds[t] = 1000 + t;
    const yr = startYear + Math.floor(t / 20);
    years[t] = yr;
    dates.push(`${yr}-01-${String((t % 28) + 1).padStart(2, '0')}`);
  }
  return {
    series,
    drawCount: n,
    drawsFlat,
    drawIds,
    dates,
    years,
  };
}

function makeSyntheticDatasetObject(drawsCount: number, sourceSha256: string): NormalizedDataset {
  const draws: NormalizedDataset['draws'] = [];
  const rng = new Xoshiro128StarStar('q2-test-dataset-builder');
  const pool = new Uint8Array(46);
  const out6 = new Uint8Array(6);

  for (let t = 0; t < drawsCount; t += 1) {
    const modalities = {} as NormalizedDataset['draws'][number]['modalities'];
    for (const s of QUINI6_CANONICAL_MODALITIES) {
      if (t === 0 && s === 'tradicional') {
        out6.set([0, 5, 12, 23, 34, 45]);
      } else {
        sampleSixFromFortySixInto(rng, pool, out6);
      }
      const nums = [out6[0], out6[1], out6[2], out6[3], out6[4], out6[5]];
      modalities[s] = {
        numbers: nums,
        formatted: nums.map((v) => (v === 0 ? '00' : String(v).padStart(2, '0'))),
      };
    }
    const year = 2022 + Math.floor(t / 20);
    const month = String(1 + (Math.floor(t / 28) % 12)).padStart(2, '0');
    const day = String((t % 28) + 1).padStart(2, '0');
    draws.push({
      drawId: 2000 + t,
      date: `${year}-${month}-${day}`,
      year,
      dayOfWeek: 0,
      dayNameEs: 'domingo',
      modalities,
    });
  }

  return {
    schemaVersion: 'quini6-q0-v1.1.0',
    game: 'quini6',
    ballDomain: {
      min: 0,
      max: 45,
      zeroRepresentation: { integer: 0, display: '00' },
    },
    ballsPerModality: 6,
    canonicalModalities: [...QUINI6_CANONICAL_MODALITIES],
    excludedModalities: ['pozo_extra', 'premio_extra'],
    representationNote: 'Orden ascendente normalizado.',
    totalDraws: drawsCount,
    drawIdSpan: { min: 2000, max: 2000 + drawsCount - 1 },
    dateSpan: { min: draws[0].date, max: draws[draws.length - 1].date },
    sourceSha256,
    draws,
  };
}

async function createTempValidQ0Repo(drawsCount = 40): Promise<{
  tmpDir: string;
  manifestSha256: string;
  normalizedSha256: string;
  q0Audit: Q0AuditReportShape;
}> {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'quini6-q2-test-'));
  await mkdir(path.join(tmpDir, 'research/quini6/raw'), { recursive: true });
  await mkdir(path.join(tmpDir, 'research/quini6/normalized'), { recursive: true });
  await mkdir(path.join(tmpDir, 'research/quini6/audit'), { recursive: true });

  const csvHeader = 'sorteo,fecha,modalidad,numero1,numero2,numero3,numero4,numero5,numero6\n';
  const tempDataset = makeSyntheticDatasetObject(drawsCount, '0'.repeat(64));
  const csvLines: string[] = [];
  for (const d of tempDataset.draws) {
    for (const s of QUINI6_CANONICAL_MODALITIES) {
      csvLines.push(
        `${d.drawId},${d.date},${s},${d.modalities[s].formatted.join(',')}`,
      );
    }
  }
  const rawCsvBuf = Buffer.from(csvHeader + csvLines.join('\n') + '\n', 'utf8');
  const rawSha = createHash('sha256').update(rawCsvBuf).digest('hex');
  await writeFile(path.join(tmpDir, 'research/quini6/raw/quini6.csv'), rawCsvBuf);

  const dataset = makeSyntheticDatasetObject(drawsCount, rawSha);
  const normBuf = Buffer.from(JSON.stringify(dataset, null, 2), 'utf8');
  const normSha = createHash('sha256').update(normBuf).digest('hex');
  await writeFile(path.join(tmpDir, 'research/quini6/normalized/quini6-draws.json'), normBuf);

  const manifest = {
    schemaVersion: 'quini6-q0-manifest-v1.1.0',
    dataset: 'quini6',
    rawArtifact: {
      path: 'research/quini6/raw/quini6.csv',
      sha256: rawSha,
      drawCount: drawsCount,
      drawIdSpan: dataset.drawIdSpan,
      dateSpan: dataset.dateSpan,
    },
    canonicalArtifacts: {
      normalizedDataset: 'research/quini6/normalized/quini6-draws.json',
    },
  };
  const manifestBuf = Buffer.from(JSON.stringify(manifest, null, 2), 'utf8');
  const manifestSha256 = createHash('sha256').update(manifestBuf).digest('hex');
  await writeFile(path.join(tmpDir, 'research/quini6/manifest.json'), manifestBuf);

  const q0Audit: Q0AuditReportShape = {
    schemaVersion: 'quini6-q0-v1.1.0',
    generatedAt: '2026-11-30T00:00:00.000Z',
    source: { path: 'research/quini6/raw/quini6.csv', sha256: rawSha },
    verdict: 'APROBADO_CON_OBSERVACIONES',
    integrityClean: true,
    fatalErrorCount: 0,
    warningCount: 0,
    infoCount: 1,
    findings: [
      {
        code: 'unexpected_weekday',
        severity: 'info',
        drawId: 2001,
        message: 'Feriado operativo sintético.',
      },
    ],
    contrast: {
      corpusVsDatasetMismatchesCount: 0,
      documentaryConflicts: [],
    },
  };
  await writeFile(
    path.join(tmpDir, 'research/quini6/audit/q0-audit-report.json'),
    JSON.stringify(q0Audit, null, 2),
  );

  return { tmpDir, manifestSha256, normalizedSha256: normSha, q0Audit };
}

describe('Quini 6 Fase Q2 — Validación fail-closed y representación', () => {
  it('falla de forma cerrada si el CSV bruto, dataset o manifiesto presentan discrepancia de hash', async () => {
    const { tmpDir, manifestSha256, normalizedSha256 } = await createTempValidQ0Repo(20);
    try {
      const ok = await loadAndValidateQ2Inputs({
        repoRoot: tmpDir,
        expectedManifestSha256: manifestSha256,
        expectedNormalizedSha256: normalizedSha256,
      });
      expect(ok.validated.q0Dataset.draws[0].modalities.tradicional.numbers).toEqual([
        0, 5, 12, 23, 34, 45,
      ]);

      // Alterar CSV bruto -> debe abortar con raw_csv_sha256_mismatch
      const csvPath = path.join(tmpDir, 'research/quini6/raw/quini6.csv');
      const prev = await readFile(csvPath, 'utf8');
      await writeFile(csvPath, prev + ' ', 'utf8');
      await expect(
        loadAndValidateQ2Inputs({
          repoRoot: tmpDir,
          expectedManifestSha256: manifestSha256,
          expectedNormalizedSha256: normalizedSha256,
        }),
      ).rejects.toThrow(Q1InputValidationError);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('aborta si el informe Q0 audit JSON tiene source.sha256 incompatible', async () => {
    const { tmpDir, manifestSha256, normalizedSha256, q0Audit } = await createTempValidQ0Repo(20);
    try {
      q0Audit.source!.sha256 = 'f'.repeat(64);
      await writeFile(
        path.join(tmpDir, 'research/quini6/audit/q0-audit-report.json'),
        JSON.stringify(q0Audit),
      );
      await expect(
        loadAndValidateQ2Inputs({
          repoRoot: tmpDir,
          expectedManifestSha256: manifestSha256,
          expectedNormalizedSha256: normalizedSha256,
        }),
      ).rejects.toThrow(/sha256/i);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Quini 6 Fase Q2 — Estadístico Familia A (D(s,t))', () => {
  it('coincide con la definición directa sum_j (pL-pR)^2 / (p(1-p)(1/nL+1/nR)) en todos los cortes', () => {
    const n = 60;
    const minSide = 15;
    const flat = makeSyntheticDrawsFlat(n, 'q2-fam-a-exact-check');
    const fast = computeFamilyAMaxDFast(flat, n, minSide);

    let bruteMax = -1;
    let bruteArgmax = minSide;
    for (let cut = minSide; cut <= n - minSide; cut += 1) {
      const direct = computeFamilyADirectAtCut(flat, n, cut);
      if (direct.dStat > bruteMax) {
        bruteMax = direct.dStat;
        bruteArgmax = cut;
      }
    }

    expect(fast.admissibleCutpoints).toBe(n - 2 * minSide + 1);
    expect(fast.maxD).toBeCloseTo(bruteMax, 10);
    expect(fast.argmaxLeftCount).toBe(bruteArgmax);
    expect(computeFamilyADirectAtCut(flat, n, fast.argmaxLeftCount).dStat).toBeCloseTo(
      fast.maxD,
      10,
    );
  });

  it('lanza error explícito si N < 2 * minSideDraws', () => {
    const flat = makeSyntheticDrawsFlat(30, 'q2-fam-a-short');
    expect(() => computeFamilyAMaxDFast(flat, 30, 20)).toThrow(/admisibles/i);
  });

  it('detecta un quiebre abrupto sintético fuerte frente al nulo uniforme', () => {
    const n = 120;
    const minSide = 25;
    const rng = new Xoshiro128StarStar('q2-break-synth');
    const pool = new Uint8Array(46);
    const flat = new Uint8Array(n * 6);
    const w = new Float64Array(46).fill(1);
    for (let t = 0; t < n; t += 1) {
      if (t >= 60) w[0] = 6.0;
      const view = flat.subarray(t * 6, t * 6 + 6);
      sampleSixWeightedWithoutReplacementInto(rng, w, pool, view);
    }
    const obs = computeFamilyAMaxDFast(flat, n, minSide);
    const nullFlat = makeSyntheticDrawsFlat(n, 'q2-break-null-sample');
    const nullStat = computeFamilyAMaxDFast(nullFlat, n, minSide);
    expect(obs.maxD).toBeGreaterThan(nullStat.maxD);
    expect(obs.argmaxLeftCount).toBeGreaterThanOrEqual(45);
    expect(obs.argmaxLeftCount).toBeLessThanOrEqual(75);
  });
});

describe('Quini 6 Fase Q2 — Estadístico Familia B (max |Z| en retardos 1..10)', () => {
  it('coincide con la autocorrelación de Pearson de referencia en las 500 parejas (señal, retardo)', () => {
    const n = 55;
    const maxLag = 10;
    const flat = makeSyntheticDrawsFlat(n, 'q2-fam-b-exact');
    const fast = computeFamilyBMaxAbsZFast(flat, n, maxLag, undefined, true);

    let refMaxAbsZ = 0;
    let refUndefined = 0;

    // 46 indicadores binarios
    for (let b = 0; b < 46; b += 1) {
      const series = new Float64Array(n);
      for (let t = 0; t < n; t += 1) {
        let hit = 0;
        for (let k = 0; k < 6; k += 1) {
          if (flat[t * 6 + k] === b) hit = 1;
        }
        series[t] = hit;
      }
      for (let lag = 1; lag <= maxLag; lag += 1) {
        const res = computeLaggedPearsonReference(series, lag);
        if (res.undefinedReason !== null) refUndefined += 1;
        if (res.absZ > refMaxAbsZ) refMaxAbsZ = res.absZ;
      }
    }

    // 4 rasgos por concurso
    const featArrs = Array.from({ length: 4 }, () => new Float64Array(n));
    for (let t = 0; t < n; t += 1) {
      const f = extractDrawShapeFeatures(flat, t * 6);
      featArrs[0][t] = f.sum;
      featArrs[1][t] = f.evenCount;
      featArrs[2][t] = f.range;
      featArrs[3][t] = f.consecutivePairs;
    }
    for (let fi = 0; fi < 4; fi += 1) {
      for (let lag = 1; lag <= maxLag; lag += 1) {
        const res = computeLaggedPearsonReference(featArrs[fi], lag);
        if (res.undefinedReason !== null) refUndefined += 1;
        if (res.absZ > refMaxAbsZ) refMaxAbsZ = res.absZ;
      }
    }

    expect(fast.signalLagPairsEvaluated).toBe(500);
    expect(fast.undefinedOrZeroVarianceCount).toBe(refUndefined);
    expect(fast.maxAbsZ).toBeCloseTo(refMaxAbsZ, 12);
  });

  it('maneja varianza cero y pares insuficientes sin producir NaN ni Infinity', () => {
    // Serie completamente constante -> varianza cero en los 46 indicadores y los 4 rasgos
    const n = 25;
    const flatConst = new Uint8Array(n * 6);
    for (let t = 0; t < n; t += 1) {
      flatConst.set([0, 1, 2, 3, 4, 5], t * 6);
    }
    const resConst = computeFamilyBMaxAbsZFast(flatConst, n, 10, undefined, true);
    expect(Number.isFinite(resConst.maxAbsZ)).toBe(true);
    expect(resConst.maxAbsZ).toBe(0);
    expect(resConst.signalLagPairsEvaluated).toBe(500);
    expect(resConst.undefinedOrZeroVarianceCount).toBe(500);
    expect(resConst.undefinedRecords).toHaveLength(500);

    // Serie demasiado corta donde lag >= N - 1
    const resShort = computeFamilyBMaxAbsZFast(flatConst.subarray(0, 8 * 6), 8, 10, undefined, true);
    expect(Number.isFinite(resShort.maxAbsZ)).toBe(true);
    expect(resShort.undefinedOrZeroVarianceCount).toBe(500);
    expect(resShort.undefinedRecords.some((r) => r.reason === 'insufficient_pairs')).toBe(true);
  });

  it('detecta persistencia temporal sintética en retardo 1 frente al nulo uniforme', () => {
    const n = 120;
    const rng = new Xoshiro128StarStar('q2-fam-b-persistence');
    const pool = new Uint8Array(46);
    const flatPersist = new Uint8Array(n * 6);
    const w = new Float64Array(46).fill(1);
    sampleSixFromFortySixInto(rng, pool, flatPersist.subarray(0, 6));
    for (let t = 1; t < n; t += 1) {
      const prevOff = (t - 1) * 6;
      for (let k = 0; k < 6; k += 1) w[flatPersist[prevOff + k]] = 4.0;
      sampleSixWeightedWithoutReplacementInto(rng, w, pool, flatPersist.subarray(t * 6, t * 6 + 6));
      for (let k = 0; k < 6; k += 1) w[flatPersist[prevOff + k]] = 1;
    }
    const obsPersist = computeFamilyBMaxAbsZFast(flatPersist, n, 10, undefined, true);
    const nullFlat = makeSyntheticDrawsFlat(n, 'q2-fam-b-null');
    const obsNull = computeFamilyBMaxAbsZFast(nullFlat, n, 10, undefined, false);
    expect(obsPersist.maxAbsZ).toBeGreaterThan(obsNull.maxAbsZ);
    expect(obsPersist.argmaxLag).toBe(1);
  });
});

describe('Quini 6 Fase Q2 — Determinismo, multiplicidad global y subsemillas', () => {
  it('es 100% determinista con subsemillas distintas por contraste y aplica Holm-Bonferroni global (m=8)', () => {
    const n = 60;
    const seqs = {} as Record<ExtractionSeries, Q2SeriesSequence>;
    for (const s of QUINI6_CANONICAL_MODALITIES) {
      seqs[s] = makeSyntheticSequence(s, makeSyntheticDrawsFlat(n, `synth-seq-${s}`));
    }

    const run1 = runAllPrimaryQ2Contrasts({
      sequences: seqs,
      rootSeed: 'q2-test-root',
      replicates: 30,
      minSideDraws: 15,
      maxLag: 10,
    });
    const run2 = runAllPrimaryQ2Contrasts({
      sequences: seqs,
      rootSeed: 'q2-test-root',
      replicates: 30,
      minSideDraws: 15,
      maxLag: 10,
    });

    expect(run1.contrasts).toEqual(run2.contrasts);
    expect(run1.contrasts).toHaveLength(8);
    const subSeeds = new Set(run1.contrasts.map((c) => c.subSeed));
    expect(subSeeds.size).toBe(8);
    expect(run1.contrasts[0].subSeed).toBe(
      formatQ2ContrastSubSeed('q2-test-root', 'tradicional', 'A_marginal_break'),
    );

    const expectedHolm = applyHolmBonferroni(run1.contrasts.map((c) => c.rawMcPValue));
    for (let i = 0; i < 8; i += 1) {
      expect(run1.contrasts[i].holmAdjustedPValue).toBeCloseTo(expectedHolm[i], 12);
    }
  });
});

describe('Quini 6 Fase Q2 — Bloques descriptivos C y D', () => {
  it('Bloque C calcula las 6 parejas exactas sin p-valores ni afirmaciones de independencia', () => {
    const flatA = new Uint8Array([
      0, 1, 2, 3, 4, 5,
      0, 1, 2, 3, 4, 5,
      10, 11, 12, 13, 14, 15,
      20, 21, 22, 23, 24, 25,
    ]);
    const flatB = new Uint8Array([
      0, 1, 2, 3, 4, 5, // 6 coinc
      0, 1, 20, 21, 22, 23, // 2 coinc
      30, 31, 32, 33, 34, 35, // 0 coinc
      20, 40, 41, 42, 43, 44, // 1 coinc
    ]);
    const seqs: Record<ExtractionSeries, Q2SeriesSequence> = {
      tradicional: makeSyntheticSequence('tradicional', flatA),
      la_segunda: makeSyntheticSequence('la_segunda', flatB),
      revancha: makeSyntheticSequence('revancha', flatA),
      siempre_sale: makeSyntheticSequence('siempre_sale', flatB),
    };
    const blockC = computeBlockCSeriesPairOverlaps(seqs);
    expect(blockC.totalPairs).toBe(6);
    expect(blockC.pValuesComputed).toBe(false);
    expect(blockC.independenceOrDependenceClaimed).toBe(false);
    expect(blockC.mathematicalUniformIndependenceReference).toBeCloseTo(36 / 46, 10);

    const pairAB = blockC.pairs.find(
      (p) => p.seriesA === 'tradicional' && p.seriesB === 'la_segunda',
    )!;
    expect(pairAB.meanOverlap).toBeCloseTo((6 + 2 + 0 + 1) / 4, 10);
    expect(pairAB.minOverlap).toBe(0);
    expect(pairAB.maxOverlap).toBe(6);
    expect('pValue' in pairAB).toBe(false);
  });

  it('Familia D agrupa por años calendario naturales y reporta tamaños de efecto descriptivos', () => {
    const seqs = {} as Record<ExtractionSeries, Q2SeriesSequence>;
    for (const s of QUINI6_CANONICAL_MODALITIES) {
      seqs[s] = makeSyntheticSequence(s, makeSyntheticDrawsFlat(40, `fam-d-${s}`), 2021);
    }
    const famD = computeFamilyDTemporalEvolution(seqs);
    expect(famD.groupingUnit).toBe('calendar_year');
    expect(famD.exploratoryDescriptiveOnly).toBe(true);
    expect(famD.confirmatory).toBe(false);
    expect(famD.postHocCutpointsPromoted).toBe(false);
    expect(famD.periods.map((p) => p.year)).toEqual([2021, 2022]);
    expect(famD.effectSizes).toHaveLength(4);
    for (const es of famD.effectSizes) {
      expect(es.etaSquaredAcrossYears).toBeGreaterThanOrEqual(0);
      expect(es.etaSquaredAcrossYears).toBeLessThanOrEqual(1);
    }
  });
});

describe('Quini 6 Fase Q2 — Muestreador secuencial ponderado y suite de calibración/potencia', () => {
  it('extrae exactamente 6 bolillas distintas en [0..45] respetando el sesgo de peso secuencial', () => {
    const rng = new Xoshiro128StarStar('q2-weighted-sampler-test');
    const weights = new Float64Array(46).fill(1);
    weights[0] = 3.5; // bolilla 0 ("00") fuertemente favorecida
    const pool = new Uint8Array(46);
    const out6 = new Uint8Array(6);

    let zeroHits = 0;
    const reps = 4000;
    for (let r = 0; r < reps; r += 1) {
      sampleSixWeightedWithoutReplacementInto(rng, weights, pool, out6);
      const uniq = new Set(out6);
      expect(uniq.size).toBe(6);
      for (const b of out6) {
        expect(b).toBeGreaterThanOrEqual(0);
        expect(b).toBeLessThanOrEqual(45);
        if (b === 0) zeroHits += 1;
      }
    }
    const empiricalZeroProb = zeroHits / reps;
    // Uniforme sería 6/46 ≈ 0.1304; con w=3.5 debe superar ampliamente 0.30
    expect(empiricalZeroProb).toBeGreaterThan(0.3);
  });

  it('ejecuta la suite pequeña de calibración y potencia sin NaN y con IC de Wilson válidos', () => {
    const summary = runCalibrationAndPowerSuite({
      drawCount: 60,
      rootSeed: 'q2-cal-pow-unit',
      referenceMcReplicates: 40,
      nullDatasetsPerContrast: 20,
      powerReplicatesPerScenario: 20,
      minSideDraws: 15,
      maxLag: 5,
      scenarios: [
        {
          scenarioId: 'unit_abrupt_cp30_w1.50',
          alternativeType: 'abrupt_marginal',
          evaluatedContrastFamily: 'A_marginal_break',
          weight: 1.5,
          changePointContest1Based: 30,
          rampRangeContests1Based: null,
        },
        {
          scenarioId: 'unit_gradual_20_40_w1.50',
          alternativeType: 'gradual_marginal',
          evaluatedContrastFamily: 'A_marginal_break',
          weight: 1.5,
          changePointContest1Based: null,
          rampRangeContests1Based: [20, 40],
        },
        {
          scenarioId: 'unit_temporal_w1.50',
          alternativeType: 'temporal_persistence',
          evaluatedContrastFamily: 'B_temporal_dependence',
          weight: 1.5,
          changePointContest1Based: null,
          rampRangeContests1Based: null,
        },
      ],
    });
    expect(summary.marginalCalibration).toHaveLength(8);
    expect(summary.powerScenarios).toHaveLength(3);
    for (const row of summary.marginalCalibration) {
      expect(Number.isFinite(row.empiricalFprAt005)).toBe(true);
      expect(row.fprCi95At005[0]).toBeLessThanOrEqual(row.empiricalFprAt005);
      expect(row.fprCi95At005[1]).toBeGreaterThanOrEqual(row.empiricalFprAt005);
    }
    for (const sc of summary.powerScenarios) {
      expect(Number.isFinite(sc.powerAt005)).toBe(true);
      expect(sc.powerCi95At005[0]).toBeLessThanOrEqual(sc.powerCi95At005[1]);
    }
  });
});

describe('Quini 6 Fase Q2 — Sensibilidad Q0 y CLI/protocolo', () => {
  it('reporta NO_EJECUTABLE cuando los findings son únicamente notas info y EJECUTABLE ante warning inequívoco', async () => {
    const { tmpDir, manifestSha256, normalizedSha256, q0Audit } = await createTempValidQ0Repo(40);
    try {
      const { validated } = await loadAndValidateQ2Inputs({
        repoRoot: tmpDir,
        expectedManifestSha256: manifestSha256,
        expectedNormalizedSha256: normalizedSha256,
      });

      // Caso 1: solo info -> NO_EJECUTABLE
      const sensInfo = evaluateAndRunQ2Sensitivity({
        validated,
        q0AuditReport: q0Audit,
      });
      expect(sensInfo.status).toBe('NO_EJECUTABLE');
      expect(sensInfo.primaryCorpusPreservedIntact).toBe(true);
      expect(sensInfo.excludedDrawIds).toEqual([]);

      // Caso 2: warning sin drawId -> NO_EJECUTABLE
      const sensUnmapped = evaluateAndRunQ2Sensitivity({
        validated,
        q0AuditReport: {
          ...q0Audit,
          warningCount: 1,
          findings: [{ code: 'ambiguous_doc', severity: 'warning', message: 'Sin drawId' }],
        },
      });
      expect(sensUnmapped.status).toBe('NO_EJECUTABLE');

      // Caso 3: warning con drawId inequívoco -> EJECUTABLE sin alterar el corpus primario
      const sensExec = evaluateAndRunQ2Sensitivity({
        validated,
        q0AuditReport: {
          ...q0Audit,
          warningCount: 1,
          findings: [
            { code: 'suspect_draw', severity: 'warning', drawId: 2005, message: 'Registro aislado' },
          ],
        },
        replicates: 10,
        minSideDraws: 15,
        maxLag: 5,
      });
      expect(sensExec.status).toBe('EJECUTABLE');
      expect(sensExec.excludedDrawIds).toEqual([2005]);
      expect(sensExec.sensitivityContrasts).toHaveLength(8);
      expect(validated.q0Dataset.draws).toHaveLength(40);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('valida los inputs reales Q0 en modo solo lectura verificando que la sensibilidad real es NO_EJECUTABLE', async () => {
    const { validated, q0AuditReport } = await loadAndValidateQ2Inputs({ repoRoot: REPO_ROOT });
    expect(validated.q0Dataset.draws).toHaveLength(1683);
    const sens = evaluateAndRunQ2Sensitivity({
      validated,
      q0AuditReport,
      executeIfExecutable: false,
    });
    expect(sens.status).toBe('NO_EJECUTABLE');
    expect(sens.findingsSummary.totalFindings).toBe(43);
    expect(sens.findingsSummary.fatalErrorCount).toBe(0);
    expect(sens.findingsSummary.warningCount).toBe(0);
    expect(sens.findingsSummary.infoCount).toBe(43);
  });

  it('hace cumplir opciones CLI, --help y banderas no predictivas del informe', async () => {
    expect(parseQ2CliArgs(['--help']).help).toBe(true);
    expect(getQ2CliHelpText()).toContain('20000');
    expect(() => parseQ2CliArgs(['--replicates=50'])).toThrow(/Prohibido alterar/i);

    const { tmpDir, manifestSha256, normalizedSha256, q0Audit } = await createTempValidQ0Repo(40);
    try {
      const { validated } = await loadAndValidateQ2Inputs({
        repoRoot: tmpDir,
        expectedManifestSha256: manifestSha256,
        expectedNormalizedSha256: normalizedSha256,
      });
      const primary = runAllPrimaryQ2Contrasts({
        sequences: buildSeriesSequencesFromDataset(validated.q0Dataset),
        rootSeed: 'q2-report-test',
        replicates: 20,
        minSideDraws: 15,
        maxLag: 5,
      });
      const calPow = runCalibrationAndPowerSuite({
        drawCount: 40,
        rootSeed: 'q2-report-test',
        referenceMcReplicates: 20,
        nullDatasetsPerContrast: 10,
        powerReplicatesPerScenario: 10,
        minSideDraws: 15,
        maxLag: 5,
        scenarios: [],
      });
      const blockC = computeBlockCSeriesPairOverlaps(validated.seriesSequences);
      const famD = computeFamilyDTemporalEvolution(validated.seriesSequences);
      const sens = evaluateAndRunQ2Sensitivity({ validated, q0AuditReport: q0Audit });
      const report = buildQ2AuditReport({
        validated,
        q0AuditReport: q0Audit,
        familyAObserved: primary.familyAObserved,
        familyBObserved: primary.familyBObserved,
        contrasts: primary.contrasts,
        calibrationAndPower: calPow,
        blockC,
        familyD: famD,
        sensitivity: sens,
        replicates: 20,
        minSideDraws: 15,
        maxLag: 5,
      });

      expect(report.schemaVersion).toBe(Q2_SCHEMA_VERSION);
      expect(report.predictionGenerated).toBe(false);
      expect(report.numberRecommendationsGenerated).toBe(false);
      expect(report.liveExternalHttpFetchesDuringRun).toBe(0);
      expect(report.inputs.zeroBallCountObserved.tradicional).toBeGreaterThanOrEqual(1);
      expect(report.inputs.fortyFiveBallCountObserved.tradicional).toBeGreaterThanOrEqual(1);
      expect(report.verdict).toBe('INDETERMINADO_POR_POTENCIA');
      const md = renderQ2ReportMarkdown(report);
      expect(md).toContain('series de extracción por concurso');
      expect(md).not.toContain('modalidades de apuesta independientes');
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('el modo piloto emite exclusivamente ANALISIS_NO_CONFIRMATORIO y nunca escribe informe confirmatorio', async () => {
    const pilotTmp = await mkdtemp(path.join(os.tmpdir(), 'quini6-q2-pilot-unit-'));
    try {
      const res = await runQ2PilotBenchmark({
        repoRoot: REPO_ROOT,
        outputDir: pilotTmp,
        pilotReplicates: 8,
        pilotNulls: 4,
        pilotPower: 4,
      });
      expect(res.report.verdict).toBe('ANALISIS_NO_CONFIRMATORIO');
      expect(res.report.confirmatory).toBe(false);
      expect(res.report.historicalConfirmatoryExecuted).toBe(false);
      expect(res.report.predictionGenerated).toBe(false);
      expect(res.report.numberRecommendationsGenerated).toBe(false);
      expect(res.report.liveExternalHttpFetchesDuringRun).toBe(0);
      expect(res.jsonPath).toContain('q2-pilot-benchmark.json');
      expect(res.mdPath).toContain('Q2-PILOT-BENCHMARK.md');
      await expect(readFile(path.join(pilotTmp, 'q2-report.json'))).rejects.toThrow();
      await expect(readFile(path.join(pilotTmp, 'Q2-REPORT.md'))).rejects.toThrow();
    } finally {
      await rm(pilotTmp, { recursive: true, force: true });
    }
  });
});
