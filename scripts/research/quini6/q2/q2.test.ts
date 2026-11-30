import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { describe, expect, it } from 'vitest';

import { QUINI6_CANONICAL_MODALITIES } from '../types.ts';
import type { NormalizedDataset } from '../types.ts';
import { applyHolmBonferroni, computeMonteCarloPValue } from '../q1/multiplicity.ts';
import { Xoshiro128StarStar, sampleSixFromFortySixInto } from '../q1/prng.ts';
import { Q1InputValidationError } from '../q1/input-loader.ts';
import { buildSeriesSequencesFromDataset, loadAndValidateQ2Inputs } from './input.ts';
import type { Q0AuditReportShape } from './input.ts';
import {
  Q2_PREDEFINED_ALTERNATIVE_SCENARIOS,
  generateAlternativeSeriesInto,
  resolveAbruptChangePointIndex0Based,
  runCalibrationAndPowerSuite,
  sampleSixWeightedWithoutReplacementInto,
} from './power.ts';
import {
  buildQ2AuditReport,
  determineQ2Verdict,
  evaluateQ2PowerGate,
  renderQ2ProtocolImplementationMarkdown,
  renderQ2ReportMarkdown,
} from './report.ts';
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
import type {
  ExtractionSeries,
  Q2CalibrationAndPowerSummary,
  Q2ContrastResult,
  Q2PowerScenarioResult,
  Q2SeriesSequence,
} from './types.ts';
import {
  Q2_DEFAULT_MC_REPLICATES,
  Q2_DEFAULT_SEED,
  Q2_KEY_POWER_GATE_SCENARIO_IDS,
  Q2_MIN_ACCEPTABLE_POWER,
  Q2_PROTOCOL_VERSION,
  Q2_SCHEMA_VERSION,
} from './types.ts';

const execFileAsync = promisify(execFile);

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
    const dt = new Date(Date.UTC(2022, 0, 1 + t));
    const isoDate = dt.toISOString().slice(0, 10);
    const year = dt.getUTCFullYear();
    draws.push({
      drawId: 2000 + t,
      date: isoDate,
      year,
      dayOfWeek: dt.getUTCDay(),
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

function buildSyntheticContrastStub(
  series: ExtractionSeries,
  family: 'A_marginal_break' | 'B_temporal_dependence',
  significant = false,
): Q2ContrastResult {
  const mcEstimate = computeMonteCarloPValue(significant ? 0 : 8000, Q2_DEFAULT_MC_REPLICATES);
  const rawP = mcEstimate.pValue;
  const holmP = significant ? rawP * 8 : Math.min(1, rawP * 8);
  return {
    contrastId: `${series}:${family}`,
    series,
    family,
    familyLabel: family,
    subSeed: formatQ2ContrastSubSeed(Q2_DEFAULT_SEED, series, family),
    samplingAlgorithm: 'partial-fisher-yates-without-replacement-modulo-rejection-v1',
    prngAlgorithm: 'xoshiro128**',
    totalUint32Generated: 1000,
    rejectionSamplingRetries: 0,
    observedStatistic: 10,
    mcEstimate,
    rawMcPValue: rawP,
    holmAdjustedPValue: holmP,
    significantAtGlobalHolmAlpha: holmP <= 0.05,
  };
}

function buildSyntheticPowerScenarioStub(
  scenarioId: string,
  rejectionsAt000625: number,
  replicates = 1000,
): Q2PowerScenarioResult {
  const spec = Q2_PREDEFINED_ALTERNATIVE_SCENARIOS.find((s) => s.scenarioId === scenarioId);
  const est005 = computeMonteCarloPValue(Math.min(replicates, rejectionsAt000625 + 40), replicates);
  const est000625 = computeMonteCarloPValue(rejectionsAt000625, replicates);
  return {
    scenarioId,
    alternativeType: spec?.alternativeType ?? 'abrupt_marginal',
    evaluatedContrastFamily: spec?.evaluatedContrastFamily ?? 'A_marginal_break',
    weight: spec?.weight ?? 1.5,
    changePointContest1Based: spec?.changePointContest1Based ?? null,
    rampRangeContests1Based: spec?.rampRangeContests1Based ?? null,
    replicates,
    referenceMcReplicates: Q2_DEFAULT_MC_REPLICATES,
    rejectionsAt005: est005.exceedances,
    powerAt005: est005.exceedanceRate,
    powerSeAt005: est005.standardError,
    powerCi95At005: est005.ci95,
    rejectionsAt000625,
    powerAt000625: est000625.exceedanceRate,
    powerSeAt000625: est000625.standardError,
    powerCi95At000625: est000625.ci95,
    noteInstrumentOnly: 'Sintético de regresión.',
  };
}

function makeCalibrationSummaryWithPower(
  powerScenarios: Q2PowerScenarioResult[],
): Q2CalibrationAndPowerSummary {
  return {
    calibrationMethodNote: 'Regresión sintética de compuerta de potencia.',
    referenceMcReplicatesPerContrast: Q2_DEFAULT_MC_REPLICATES,
    nullDatasetsPerContrast: 2000,
    powerReplicatesPerScenario: 1000,
    singleFindingConservativeAlpha: 0.00625,
    marginalCalibration: [],
    powerScenarios,
  };
}

describe('Quini 6 Fase Q2 (v1.0.2) — Regresión de compuerta conjuntiva de potencia', () => {
  it('identifica exactamente las 5 configuraciones distintas con peso 1.50 en los escenarios predefinidos', () => {
    const w150Ids = Q2_PREDEFINED_ALTERNATIVE_SCENARIOS.filter(
      (s) => Math.abs(s.weight - 1.5) < 1e-9,
    ).map((s) => s.scenarioId);
    expect(w150Ids).toHaveLength(5);
    expect(new Set(w150Ids)).toEqual(new Set(Q2_KEY_POWER_GATE_SCENARIO_IDS));
  });

  it('impide veredicto SIN_EVIDENCIA_DE_CAMBIO_DETECTABLE cuando un escenario w=1.50 tiene alta potencia y los restantes 4 son insuficientes', async () => {
    const { tmpDir, manifestSha256, normalizedSha256, q0Audit } = await createTempValidQ0Repo(520);
    try {
      const { validated } = await loadAndValidateQ2Inputs({
        repoRoot: tmpDir,
        expectedManifestSha256: manifestSha256,
        expectedNormalizedSha256: normalizedSha256,
      });

      const contrasts: Q2ContrastResult[] = [];
      for (const fam of ['A_marginal_break', 'B_temporal_dependence'] as const) {
        for (const s of QUINI6_CANONICAL_MODALITIES) {
          contrasts.push(buildSyntheticContrastStub(s, fam, false));
        }
      }

      // Caso crítico de revisión: 1 escenario con potencia altísima (0.96) y los 4 restantes con potencia inadecuada (0.28..0.40)
      const calPowOneStrongFourWeak = makeCalibrationSummaryWithPower([
        buildSyntheticPowerScenarioStub('abrupt_cp842_w1.50', 960),
        buildSyntheticPowerScenarioStub('abrupt_cp421_w1.50', 380),
        buildSyntheticPowerScenarioStub('abrupt_cp1262_w1.50', 350),
        buildSyntheticPowerScenarioStub('gradual_717_966_w1.50', 310),
        buildSyntheticPowerScenarioStub('temporal_lag1_prev6_w1.50', 280),
      ]);

      const decision = determineQ2Verdict({
        validated,
        q0AuditReport: q0Audit,
        replicates: Q2_DEFAULT_MC_REPLICATES,
        minSideDraws: 250,
        contrasts,
        calibrationAndPower: calPowOneStrongFourWeak,
      });

      expect(decision.verdict).toBe('INDETERMINADO_POR_POTENCIA');
      expect(decision.powerGate.allRequiredPresent).toBe(true);
      expect(decision.powerGate.allRequiredPassed).toBe(false);
      expect(decision.powerGate.checks.filter((c) => c.passed)).toHaveLength(1);
      expect(decision.powerGate.checks.filter((c) => !c.passed)).toHaveLength(4);
      expect(decision.rationale).toContain('temporal_lag1_prev6_w1.50');
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('usa el límite inferior de Wilson al 95% (bloquea estimación puntual 0.810 cuyo LB95 < 0.80) y exige los 5 escenarios presentes', async () => {
    const { tmpDir, manifestSha256, normalizedSha256, q0Audit } = await createTempValidQ0Repo(520);
    try {
      const { validated } = await loadAndValidateQ2Inputs({
        repoRoot: tmpDir,
        expectedManifestSha256: manifestSha256,
        expectedNormalizedSha256: normalizedSha256,
      });

      const contrasts: Q2ContrastResult[] = [];
      for (const fam of ['A_marginal_break', 'B_temporal_dependence'] as const) {
        for (const s of QUINI6_CANONICAL_MODALITIES) {
          contrasts.push(buildSyntheticContrastStub(s, fam, false));
        }
      }

      // 810/1000 = 0.810 >= 0.80 puntual, pero Wilson LB95 ≈ 0.7845 < 0.80
      const calPowBorderlineWilson = makeCalibrationSummaryWithPower(
        Q2_KEY_POWER_GATE_SCENARIO_IDS.map((id) => buildSyntheticPowerScenarioStub(id, 810)),
      );
      const borderline = determineQ2Verdict({
        validated,
        q0AuditReport: q0Audit,
        replicates: Q2_DEFAULT_MC_REPLICATES,
        minSideDraws: 250,
        contrasts,
        calibrationAndPower: calPowBorderlineWilson,
      });
      expect(borderline.verdict).toBe('INDETERMINADO_POR_POTENCIA');
      expect(borderline.powerGate.minPointEstimate).toBeCloseTo(0.81, 4);
      expect(borderline.powerGate.minWilsonLowerBound95!).toBeLessThan(Q2_MIN_ACCEPTABLE_POWER);

      // 850/1000 -> Wilson LB95 ≈ 0.8265 >= 0.80 en los 5 escenarios -> SIN_EVIDENCIA_DE_CAMBIO_DETECTABLE
      const calPowPassAll = makeCalibrationSummaryWithPower(
        Q2_KEY_POWER_GATE_SCENARIO_IDS.map((id) => buildSyntheticPowerScenarioStub(id, 850)),
      );
      const passDecision = determineQ2Verdict({
        validated,
        q0AuditReport: q0Audit,
        replicates: Q2_DEFAULT_MC_REPLICATES,
        minSideDraws: 250,
        contrasts,
        calibrationAndPower: calPowPassAll,
      });
      expect(passDecision.verdict).toBe('SIN_EVIDENCIA_DE_CAMBIO_DETECTABLE');
      expect(passDecision.powerGate.allRequiredPassed).toBe(true);
      expect(passDecision.powerGate.minWilsonLowerBound95!).toBeGreaterThanOrEqual(
        Q2_MIN_ACCEPTABLE_POWER,
      );

      // Escenario w=1.50 faltante -> fail-closed INDETERMINADO_POR_POTENCIA
      const missingOne = evaluateQ2PowerGate(
        makeCalibrationSummaryWithPower(
          Q2_KEY_POWER_GATE_SCENARIO_IDS.slice(0, 4).map((id) =>
            buildSyntheticPowerScenarioStub(id, 900),
          ),
        ),
      );
      expect(missingOne.allRequiredPresent).toBe(false);
      expect(missingOne.allRequiredPassed).toBe(false);
      expect(missingOne.missingScenarioIds).toEqual(['temporal_lag1_prev6_w1.50']);

      // Si existe rechazo global Holm significativo bajo resolución completa, prima EVIDENCIA_DE_CAMBIO_ESTADISTICO
      const contrastsWithHit = [...contrasts];
      contrastsWithHit[0] = buildSyntheticContrastStub('tradicional', 'A_marginal_break', true);
      const hitDecision = determineQ2Verdict({
        validated,
        q0AuditReport: q0Audit,
        replicates: Q2_DEFAULT_MC_REPLICATES,
        minSideDraws: 250,
        contrasts: contrastsWithHit,
        calibrationAndPower: calPowBorderlineWilson,
      });
      expect(hitDecision.verdict).toBe('EVIDENCIA_DE_CAMBIO_ESTADISTICO');
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Quini 6 Fase Q2 (v1.0.2) — Bloqueo de semilla confirmatoria y enmienda protocolaria', () => {
  it('rechaza cualquier sobrescritura de semilla en modo confirmatorio y restringe --pilot-seed al piloto', async () => {
    expect(() => parseQ2CliArgs(['--seed', 'custom-seed'])).toThrow(/bloqueada/i);
    expect(() => parseQ2CliArgs(['--seed=custom-seed'])).toThrow(/bloqueada/i);
    expect(() => parseQ2CliArgs(['--seed', Q2_DEFAULT_SEED])).toThrow(/bloqueada/i);
    expect(() => parseQ2CliArgs(['--pilot-seed=bench'])).toThrow(/exclusivo del modo piloto/i);

    const pilotOpts1 = parseQ2CliArgs(['--pilot', '--pilot-seed=bench-1']);
    expect(pilotOpts1.pilot).toBe(true);
    expect(pilotOpts1.pilotSeed).toBe('bench-1');

    const pilotOpts2 = parseQ2CliArgs(['--pilot-seed', 'bench-2', '--pilot']);
    expect(pilotOpts2.pilot).toBe(true);
    expect(pilotOpts2.pilotSeed).toBe('bench-2');

    // Verificar rechazo real de CLI en subproceso sin generar informe confirmatorio
    const cliPath = path.join(REPO_ROOT, 'scripts/research/quini6/q2/run-q2.ts');
    await expect(
      execFileAsync('node', [cliPath, '--seed=attacker-seed'], { cwd: REPO_ROOT }),
    ).rejects.toThrow();

    await expect(
      readFile(path.join(REPO_ROOT, 'research/quini6/q2/q2-report.json')),
    ).rejects.toThrow();
  });

  it('documenta la enmienda v1.0.2 y rechaza semillas no registradas en buildQ2AuditReport', async () => {
    const { tmpDir, manifestSha256, normalizedSha256, q0Audit } = await createTempValidQ0Repo(40);
    try {
      const { validated } = await loadAndValidateQ2Inputs({
        repoRoot: tmpDir,
        expectedManifestSha256: manifestSha256,
        expectedNormalizedSha256: normalizedSha256,
      });
      const primary = runAllPrimaryQ2Contrasts({
        sequences: buildSeriesSequencesFromDataset(validated.q0Dataset),
        rootSeed: Q2_DEFAULT_SEED,
        replicates: 15,
        minSideDraws: 15,
        maxLag: 5,
      });
      const calPow = makeCalibrationSummaryWithPower([]);
      const blockC = computeBlockCSeriesPairOverlaps(validated.seriesSequences);
      const famD = computeFamilyDTemporalEvolution(validated.seriesSequences);
      const sens = evaluateAndRunQ2Sensitivity({ validated, q0AuditReport: q0Audit });

      expect(() =>
        buildQ2AuditReport({
          validated,
          q0AuditReport: q0Audit,
          familyAObserved: primary.familyAObserved,
          familyBObserved: primary.familyBObserved,
          contrasts: primary.contrasts,
          calibrationAndPower: calPow,
          blockC,
          familyD: famD,
          sensitivity: sens,
          rootSeed: 'non-registered-seed',
          replicates: 15,
          minSideDraws: 15,
          maxLag: 5,
        }),
      ).toThrow(/Semilla confirmatoria bloqueada/i);

      const protocolDoc = renderQ2ProtocolImplementationMarkdown();
      expect(protocolDoc).toContain(Q2_PROTOCOL_VERSION);
      expect(protocolDoc).toContain('0.80');
      expect(protocolDoc).toContain(Q2_DEFAULT_SEED);
      expect(protocolDoc).toContain('objetivo convencional de diseño');
      expect(protocolDoc).toContain('no como umbral estadístico universalmente obligatorio');
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Quini 6 Fase Q2 (v1.0.3) — Frontera 1-based exacta de puntos de cambio abruptos y redacción de potencia 80%', () => {
  it('convierte changePointContest1Based a índice 0-based antes de generar y rechaza valores fuera de [2, N]', () => {
    expect(resolveAbruptChangePointIndex0Based(2, 10)).toBe(1);
    expect(resolveAbruptChangePointIndex0Based(10, 10)).toBe(9);
    expect(resolveAbruptChangePointIndex0Based(421, 1683)).toBe(420);
    expect(resolveAbruptChangePointIndex0Based(842, 1683)).toBe(841);
    expect(resolveAbruptChangePointIndex0Based(1262, 1683)).toBe(1261);

    expect(() => resolveAbruptChangePointIndex0Based(1, 10)).toThrow(RangeError);
    expect(() => resolveAbruptChangePointIndex0Based(0, 10)).toThrow(RangeError);
    expect(() => resolveAbruptChangePointIndex0Based(-3, 10)).toThrow(RangeError);
    expect(() => resolveAbruptChangePointIndex0Based(11, 10)).toThrow(RangeError);
    expect(() => resolveAbruptChangePointIndex0Based(5.5, 10)).toThrow(RangeError);
    expect(() => resolveAbruptChangePointIndex0Based(2, 1)).toThrow(RangeError);
  });

  it('verifica la transición exacta en la frontera para un escenario abrupto sintético', () => {
    const drawCount = 12;
    const changePointContest1Based = 7; // índice 0-based = 6 -> concursos 1..6 uniformes (t=0..5), 7..12 ponderados (t=6..11)
    const cpIdx = resolveAbruptChangePointIndex0Based(changePointContest1Based, drawCount);
    expect(cpIdx).toBe(6);

    const spec = {
      scenarioId: 'synth_abrupt_cp7_boundary',
      alternativeType: 'abrupt_marginal' as const,
      evaluatedContrastFamily: 'A_marginal_break' as const,
      weight: 1.5,
      changePointContest1Based,
      rampRangeContests1Based: null,
    };

    // 1. Comparación determinista byte a byte frente a la secuencia esperada (uniforme t<6, ponderado t>=6)
    const rngGen = new Xoshiro128StarStar('q2-abrupt-boundary-exact');
    const poolGen = new Uint8Array(46);
    const flatGen = new Uint8Array(drawCount * 6);
    const viewsGen = Array.from({ length: drawCount }, (_, t) => flatGen.subarray(t * 6, t * 6 + 6));
    const weightsGen = new Float64Array(46);
    generateAlternativeSeriesInto(rngGen, spec, drawCount, flatGen, viewsGen, poolGen, weightsGen);

    const rngRef = new Xoshiro128StarStar('q2-abrupt-boundary-exact');
    const poolRef = new Uint8Array(46);
    const flatRef = new Uint8Array(drawCount * 6);
    const viewsRef = Array.from({ length: drawCount }, (_, t) => flatRef.subarray(t * 6, t * 6 + 6));
    const weightsRef = new Float64Array(46).fill(1);
    const expectedTargetBall = rngRef.nextIntBelow(46);
    weightsRef[expectedTargetBall] = spec.weight;
    for (let t = 0; t < cpIdx; t += 1) {
      sampleSixFromFortySixInto(rngRef, poolRef, viewsRef[t]);
    }
    for (let t = cpIdx; t < drawCount; t += 1) {
      sampleSixWeightedWithoutReplacementInto(rngRef, weightsRef, poolRef, viewsRef[t]);
    }
    expect(flatGen).toEqual(flatRef);

    // 2. Verificación empírica con peso extremo: concurso 6 (t=5) permanece uniforme (~6/46),
    // mientras el concurso 7 (t=6) y siguientes (t=7..11) pertenecen al nuevo régimen ponderado.
    const reps = 400;
    const extremeSpec = { ...spec, weight: 1_000_000 };
    const hitsPerContest = new Int32Array(drawCount);

    for (let r = 0; r < reps; r += 1) {
      const targetCheckRng = new Xoshiro128StarStar(
        `q2-abrupt-boundary-extreme-rep-${r}`,
      );
      const spyRng = new Xoshiro128StarStar(
        `q2-abrupt-boundary-extreme-rep-${r}`,
      );
      const targetBall = spyRng.nextIntBelow(46);

      generateAlternativeSeriesInto(
        targetCheckRng,
        extremeSpec,
        drawCount,
        flatGen,
        viewsGen,
        poolGen,
        weightsGen,
      );

      for (let t = 0; t < drawCount; t += 1) {
        for (let k = 0; k < 6; k += 1) {
          if (flatGen[t * 6 + k] === targetBall) {
            hitsPerContest[t] += 1;
            break;
          }
        }
      }
    }

    // Concursos 1..6 (t=0..5) deben mantenerse alrededor de 6/46 ≈ 0.1304
    for (let t = 0; t < cpIdx; t += 1) {
      const rate = hitsPerContest[t] / reps;
      expect(rate).toBeLessThan(0.25);
    }
    // Concursos 7..12 (t=6..11) deben seleccionar targetBall en el 100% de las réplicas
    for (let t = cpIdx; t < drawCount; t += 1) {
      expect(hitsPerContest[t]).toBe(reps);
    }

    // 3. Validación de extremos válidos (cp=2 y cp=drawCount) e inválidos (cp=1 y cp=drawCount+1)
    for (const edgeCp of [2, drawCount]) {
      generateAlternativeSeriesInto(
        new Xoshiro128StarStar(`edge-${edgeCp}`),
        { ...spec, changePointContest1Based: edgeCp },
        drawCount,
        flatGen,
        viewsGen,
        poolGen,
        weightsGen,
      );
    }
    for (const badCp of [1, drawCount + 1]) {
      expect(() =>
        generateAlternativeSeriesInto(
          new Xoshiro128StarStar(`bad-${badCp}`),
          { ...spec, changePointContest1Based: badCp },
          drawCount,
          flatGen,
          viewsGen,
          poolGen,
          weightsGen,
        ),
      ).toThrow(RangeError);
    }
  });

  it('audita semánticamente los tres puntos de cambio abruptos predefinidos (421, 842 y 1262) sobre N=1683', () => {
    const drawCount = 1683;
    const expectedBreakpoints = [421, 842, 1262] as const;

    const allAbrupt = Q2_PREDEFINED_ALTERNATIVE_SCENARIOS.filter(
      (s) => s.alternativeType === 'abrupt_marginal',
    );
    expect(allAbrupt).toHaveLength(9);
    for (const s of allAbrupt) {
      expect(expectedBreakpoints).toContain(s.changePointContest1Based);
      expect(resolveAbruptChangePointIndex0Based(s.changePointContest1Based!, drawCount)).toBe(
        s.changePointContest1Based! - 1,
      );
    }

    const pool = new Uint8Array(46);
    const poolRef = new Uint8Array(46);
    const flat = new Uint8Array(drawCount * 6);
    const flatRef = new Uint8Array(drawCount * 6);
    const views = Array.from({ length: drawCount }, (_, t) => flat.subarray(t * 6, t * 6 + 6));
    const viewsRef = Array.from({ length: drawCount }, (_, t) => flatRef.subarray(t * 6, t * 6 + 6));
    const weights = new Float64Array(46);
    const weightsRef = new Float64Array(46);

    for (const cp of expectedBreakpoints) {
      const spec = Q2_PREDEFINED_ALTERNATIVE_SCENARIOS.find(
        (s) => s.scenarioId === `abrupt_cp${cp}_w1.50`,
      )!;
      expect(spec.changePointContest1Based).toBe(cp);
      const cpIdx = cp - 1;

      // 1. Verificación determinista bit a bit en N=1683
      const seed = `q2-audit-abrupt-${cp}`;
      const rng = new Xoshiro128StarStar(seed);
      generateAlternativeSeriesInto(rng, spec, drawCount, flat, views, pool, weights);

      const rngRef = new Xoshiro128StarStar(seed);
      const targetBall = rngRef.nextIntBelow(46);
      weightsRef.fill(1);
      weightsRef[targetBall] = spec.weight;
      for (let t = 0; t < cpIdx; t += 1) {
        sampleSixFromFortySixInto(rngRef, poolRef, viewsRef[t]);
      }
      for (let t = cpIdx; t < drawCount; t += 1) {
        sampleSixWeightedWithoutReplacementInto(rngRef, weightsRef, poolRef, viewsRef[t]);
      }
      expect(flat).toEqual(flatRef);

      // 2. Verificación empírica en la frontera exacta (cp-1 vs cp vs cp+1)
      const reps = 200;
      const extremeSpec = { ...spec, weight: 1_000_000 };
      let hitsBefore = 0;
      let hitsAtCp = 0;
      let hitsAfterCp = 0;

      for (let r = 0; r < reps; r += 1) {
        const repSeed = `q2-audit-abrupt-${cp}-ext-${r}`;
        const spy = new Xoshiro128StarStar(repSeed);
        const tb = spy.nextIntBelow(46);
        generateAlternativeSeriesInto(
          new Xoshiro128StarStar(repSeed),
          extremeSpec,
          drawCount,
          flat,
          views,
          pool,
          weights,
        );

        const idxBefore = cpIdx - 1; // concurso 1-based cp - 1 (420, 841, 1261)
        const idxAtCp = cpIdx; // concurso 1-based cp (421, 842, 1262)
        const idxAfterCp = cpIdx + 1; // concurso 1-based cp + 1 (422, 843, 1263)

        for (let k = 0; k < 6; k += 1) {
          if (flat[idxBefore * 6 + k] === tb) hitsBefore += 1;
          if (flat[idxAtCp * 6 + k] === tb) hitsAtCp += 1;
          if (flat[idxAfterCp * 6 + k] === tb) hitsAfterCp += 1;
        }
      }

      expect(hitsBefore / reps).toBeLessThan(0.25);
      expect(hitsAtCp).toBe(reps);
      expect(hitsAfterCp).toBe(reps);
    }
  });

  it('expresa la potencia del 80% como objetivo convencional de diseño adoptado y actualiza el esquema a v1.0.3', () => {
    expect(Q2_SCHEMA_VERSION).toBe('quini6-q2-v1.0.3');
    expect(Q2_PROTOCOL_VERSION).toBe('v1.0.3');

    const gate = evaluateQ2PowerGate(makeCalibrationSummaryWithPower([]));
    expect(gate.thresholdRationale).toContain('objetivo convencional de diseño');
    expect(gate.thresholdRationale).toContain('no como un umbral estadístico universalmente obligatorio');
    expect(gate.thresholdRationale).not.toContain('estándar estadístico confirmatorio clásico fija');

    const doc = renderQ2ProtocolImplementationMarkdown();
    expect(doc).toContain('quini6-q2-v1.0.3');
    expect(doc).toContain('v1.0.2` → `v1.0.3');
    expect(doc).toContain('421` (índice `420`');
    expect(doc).toContain('842` (índice `841`');
    expect(doc).toContain('1262` (índice `1261`');
  });
});

