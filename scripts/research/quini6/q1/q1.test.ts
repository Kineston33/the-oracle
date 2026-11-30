import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { formatQuini6Ball } from '../normalizer.ts';
import { QUINI6_CANONICAL_MODALITIES } from '../types.ts';
import type { CanonicalModality, NormalizedDataset, NormalizedDraw } from '../types.ts';
import {
  Q1InputValidationError,
  loadAndValidateQ0Dataset,
  validateNormalizedDatasetInMemory,
} from './input-loader.ts';
import { buildGlobalPrimaryHolmSummary, runQuini6Q1Audit } from './monte-carlo.ts';
import {
  applyBenjaminiHochberg,
  applyBenjaminiYekutieli,
  applyHolmBonferroni,
  computeByHarmonicFactor,
  computeMonteCarloPValue,
} from './multiplicity.ts';
import {
  QUINI6_DRAW_SUM_VARIANCE,
  QUINI6_EXACT_HYPERGEOMETRIC_X2_MEAN,
  QUINI6_EXPECTED_ADJACENT_PAIRS,
  QUINI6_EXPECTED_CONSECUTIVE_INTERSECTION,
  QUINI6_EXPECTED_DRAW_SUM,
  QUINI6_EXPECTED_EVEN_COUNT,
  QUINI6_EXPECTED_RANGE,
  QUINI6_JACKPOT_PROB,
  QUINI6_PAIR_PROB,
  QUINI6_SINGLE_BALL_PROB,
  QUINI6_TOTAL_COMBINATIONS,
  QUINI6_TOTAL_PAIRS,
  QUINI6_TOTAL_TRIOS,
  QUINI6_TRIO_PROB,
  buildNullModelSpec,
  exactCombination,
  getExactNullShapeDistributions,
  pairIndex,
  trioIndex,
  untrioIndex,
} from './null-model.ts';
import {
  Xoshiro128StarStar,
  drawUniformIntBelowWithCounter,
  sampleDistinctWithoutReplacement,
  sampleSixFromFortySixInto,
} from './prng.ts';
import { renderQ1ReportMarkdown } from './report.ts';
import { formatQ1HelpText, parseQ1CliArgs, runQ1Pipeline } from './run-q1.ts';
import {
  Q1_CANONICAL_MANIFEST_SHA256,
  Q1_SAMPLING_ALGORITHM,
  Q1_SCHEMA_VERSION,
} from './types.ts';
import type { ModalityQ1Result, ValidatedQ0Input } from './types.ts';

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

function buildSyntheticDraw(drawId: number, date: string, numsByMod: Record<CanonicalModality, number[]>): NormalizedDraw {
  const modalities = {} as NormalizedDraw['modalities'];
  for (const mod of QUINI6_CANONICAL_MODALITIES) {
    const sorted = [...numsByMod[mod]].sort((a, b) => a - b);
    modalities[mod] = {
      numbers: sorted,
      formatted: sorted.map(formatQuini6Ball),
    };
  }
  return {
    drawId,
    date,
    year: Number(date.slice(0, 4)),
    dayOfWeek: 0,
    dayNameEs: 'domingo',
    modalities,
  };
}

function buildSyntheticDataset(
  draws: NormalizedDraw[],
  sourceSha256 = 'a'.repeat(64),
): NormalizedDataset {
  return {
    schemaVersion: 'quini6-q0-v1.1.0',
    game: 'quini6',
    ballDomain: {
      min: 0,
      max: 45,
      zeroRepresentation: {
        integer: 0,
        display: '00',
      },
    },
    ballsPerModality: 6,
    canonicalModalities: [...QUINI6_CANONICAL_MODALITIES],
    excludedModalities: ['pozo_extra', 'premio_extra'],
    representationNote: 'Sintético para test Q1',
    totalDraws: draws.length,
    drawIdSpan:
      draws.length > 0
        ? { min: draws[0].drawId, max: draws[draws.length - 1].drawId }
        : { min: 0, max: 0 },
    dateSpan:
      draws.length > 0
        ? { min: draws[0].date, max: draws[draws.length - 1].date }
        : { min: '', max: '' },
    sourceSha256,
    draws,
  };
}

function isoDateOffset(daysOffset: number): string {
  const base = Date.UTC(2024, 0, 3);
  const d = new Date(base + daysOffset * 86_400_000);
  return d.toISOString().slice(0, 10);
}

function buildSyntheticValidatedInput(draws: NormalizedDraw[]): ValidatedQ0Input {
  const ds = buildSyntheticDataset(draws);
  const { zeroBallCountObserved, fortyFiveBallCountObserved } = validateNormalizedDatasetInMemory(ds);
  return {
    dataset: ds,
    verification: {
      q0SchemaVersion: ds.schemaVersion,
      q0ManifestSchemaVersion: 'quini6-q0-manifest-v1.1.0',
      normalizedDatasetPath: 'synthetic/quini6-draws.json',
      normalizedDatasetSha256: 'b'.repeat(64),
      expectedNormalizedDatasetSha256: null,
      manifestPath: 'synthetic/manifest.json',
      manifestSha256: 'c'.repeat(64),
      expectedManifestSha256: null,
      rawCsvPath: 'synthetic/quini6.csv',
      rawCsvSha256FromManifest: ds.sourceSha256,
      rawCsvSha256Observed: ds.sourceSha256,
      rawCsvIntegrityChecked: true,
      totalDraws: ds.totalDraws,
      drawIdSpan: { ...ds.drawIdSpan },
      dateSpan: { ...ds.dateSpan },
      canonicalModalities: [...ds.canonicalModalities],
      excludedModalitiesVerifiedAbsent: [...ds.excludedModalities],
      zeroBallCountObserved,
      fortyFiveBallCountObserved,
    },
  };
}

describe('Quini 6 Q1 — Modelo matemático exacto', () => {
  it('calcula combinatoria exacta C(46,6), pares, tríos y probabilidades fundamentales sin aproximaciones arbitrarias', () => {
    expect(exactCombination(46, 6)).toBe(9_366_819);
    expect(QUINI6_TOTAL_COMBINATIONS).toBe(9_366_819);
    expect(QUINI6_TOTAL_PAIRS).toBe(1_035);
    expect(QUINI6_TOTAL_TRIOS).toBe(15_180);

    expect(QUINI6_JACKPOT_PROB).toBeCloseTo(1 / 9_366_819, 15);
    expect(QUINI6_SINGLE_BALL_PROB).toBeCloseTo(6 / 46, 15);
    expect(QUINI6_SINGLE_BALL_PROB).toBeCloseTo(3 / 23, 15);
    expect(QUINI6_PAIR_PROB).toBeCloseTo(1 / 69, 15);
    expect(QUINI6_TRIO_PROB).toBeCloseTo(1 / 759, 15);

    expect(QUINI6_EXPECTED_CONSECUTIVE_INTERSECTION).toBeCloseTo(36 / 46, 15);
    expect(QUINI6_EXPECTED_DRAW_SUM).toBe(135);
    expect(QUINI6_DRAW_SUM_VARIANCE).toBeCloseTo(940, 12);
    expect(QUINI6_EXPECTED_EVEN_COUNT).toBe(3);
    expect(QUINI6_EXPECTED_RANGE).toBeCloseTo(235 / 7, 12);
    expect(QUINI6_EXPECTED_ADJACENT_PAIRS).toBeCloseTo(15 / 23, 12);
    expect(QUINI6_EXACT_HYPERGEOMETRIC_X2_MEAN).toBeCloseTo(40, 12);

    const spec1683 = buildNullModelSpec(1683);
    expect(spec1683.perDrawCountExpectations.expectedBallCount).toBeCloseTo(219.52173913, 6);
    expect(spec1683.perDrawCountExpectations.expectedPairCount).toBeCloseTo(24.39130435, 6);
    expect(spec1683.perDrawCountExpectations.expectedTrioCount).toBeCloseTo(2.2173913, 6);
    expect(spec1683.perDrawCountExpectations.expectedConsecutiveIntersectionSum).toBeCloseTo(
      1682 * (36 / 46),
      8,
    );

    // Biyecciones exactas de índices de pares y tríos
    const pairSet = new Set<number>();
    for (let a = 0; a < 46; a += 1) {
      for (let b = a + 1; b < 46; b += 1) {
        pairSet.add(pairIndex(a, b));
      }
    }
    expect(pairSet.size).toBe(1035);
    expect(pairIndex(0, 1)).toBe(0);
    expect(pairIndex(44, 45)).toBe(1034);

    expect(trioIndex(0, 1, 2)).toBe(0);
    expect(trioIndex(43, 44, 45)).toBe(15179);
    expect(untrioIndex(0)).toEqual([0, 1, 2]);
    expect(untrioIndex(15179)).toEqual([43, 44, 45]);
    expect(trioIndex(...untrioIndex(7777))).toBe(7777);

    // Distribuciones exactas de forma suman exactamente 1.0
    const shapes = getExactNullShapeDistributions();
    const sumProbTotal = shapes.sumBins.reduce((a, b) => a + b.exactProbability, 0);
    const evenProbTotal = shapes.evenCountBins.reduce((a, b) => a + b.exactProbability, 0);
    const rangeProbTotal = shapes.rangeBins.reduce((a, b) => a + b.exactProbability, 0);
    const adjProbTotal = shapes.consecutivePairBins.reduce((a, b) => a + b.exactProbability, 0);
    const overlapProbTotal = shapes.overlapExactProbs.reduce((a, b) => a + b, 0);

    expect(sumProbTotal).toBeCloseTo(1, 12);
    expect(evenProbTotal).toBeCloseTo(1, 12);
    expect(rangeProbTotal).toBeCloseTo(1, 12);
    expect(adjProbTotal).toBeCloseTo(1, 12);
    expect(overlapProbTotal).toBeCloseTo(1, 12);
    expect(shapes.sumTheoreticalMean).toBeCloseTo(135, 10);
    expect(shapes.sumTheoreticalSd).toBeCloseTo(Math.sqrt(940), 10);
  });
});

function makeFreshValidDraw(): NormalizedDraw {
  return buildSyntheticDraw(1, '2024-01-03', {
    tradicional: [0, 5, 10, 20, 30, 45],
    la_segunda: [1, 6, 11, 21, 31, 44],
    revancha: [2, 7, 12, 22, 32, 43],
    siempre_sale: [3, 8, 13, 23, 33, 42],
  });
}

describe('Quini 6 Q1 — Validación de entrada, hashes e integridad fail-closed', () => {
  it('conserva estrictamente 00 y 45 y rechaza fuera de rango, duplicados, conteo distinto de 6, Premio Extra y dataset incompleto', () => {
    const okDs = buildSyntheticDataset([makeFreshValidDraw()]);
    const okRes = validateNormalizedDatasetInMemory(okDs);
    expect(okRes.zeroBallCountObserved.tradicional).toBe(1);
    expect(okRes.fortyFiveBallCountObserved.tradicional).toBe(1);
    expect(okRes.dataset.draws[0].modalities.tradicional.formatted[0]).toBe('00');
    expect(okRes.dataset.draws[0].modalities.tradicional.formatted[5]).toBe('45');

    // Fuera de rango (-1 y 46)
    const dsNeg = buildSyntheticDataset([makeFreshValidDraw()]);
    dsNeg.draws[0].modalities.tradicional.numbers[0] = -1;
    expect(() => validateNormalizedDatasetInMemory(dsNeg)).toThrow(Q1InputValidationError);

    const ds46 = buildSyntheticDataset([
      buildSyntheticDraw(1, '2024-01-03', {
        tradicional: [0, 5, 10, 20, 30, 46],
        la_segunda: [1, 6, 11, 21, 31, 44],
        revancha: [2, 7, 12, 22, 32, 43],
        siempre_sale: [3, 8, 13, 23, 33, 42],
      }),
    ]);
    expect(() => validateNormalizedDatasetInMemory(ds46)).toThrow(/out_of_range_ball/);

    // Duplicados dentro de una extracción
    const dsDup = buildSyntheticDataset([makeFreshValidDraw()]);
    dsDup.draws[0].modalities.tradicional.numbers = [0, 5, 5, 20, 30, 45];
    dsDup.draws[0].modalities.tradicional.formatted = ['00', '05', '05', '20', '30', '45'];
    expect(() => validateNormalizedDatasetInMemory(dsDup)).toThrow(/duplicate_ball_in_draw/);

    // Cantidad distinta de 6 valores por modalidad
    const dsFive = buildSyntheticDataset([makeFreshValidDraw()]);
    dsFive.draws[0].modalities.revancha.numbers = [2, 7, 12, 22, 32];
    dsFive.draws[0].modalities.revancha.formatted = ['02', '07', '12', '22', '32'];
    expect(() => validateNormalizedDatasetInMemory(dsFive)).toThrow(/wrong_ball_count/);

    // Inclusión ilegal de premio_extra / pozo_extra dentro de draw.modalities
    const dsPremioExtra = buildSyntheticDataset([makeFreshValidDraw()]);
    (dsPremioExtra.draws[0].modalities as Record<string, unknown>).premio_extra = {
      numbers: [0, 1, 2, 5, 6, 7],
      formatted: ['00', '01', '02', '05', '06', '07'],
    };
    expect(() => validateNormalizedDatasetInMemory(dsPremioExtra)).toThrow(
      /forbidden_or_unknown_modality/,
    );

    // Dataset incompleto (falta modalidad)
    const dsIncomplete = buildSyntheticDataset([makeFreshValidDraw()]);
    delete (dsIncomplete.draws[0].modalities as Record<string, unknown>).siempre_sale;
    expect(() => validateNormalizedDatasetInMemory(dsIncomplete)).toThrow(/incomplete_draw/);

    // Versión Q0 incorrecta
    const dsBadVersion = buildSyntheticDataset([makeFreshValidDraw()]);
    dsBadVersion.schemaVersion = 'quini6-q0-v0.0.1';
    expect(() => validateNormalizedDatasetInMemory(dsBadVersion)).toThrow(/invalid_schema_version/);
  });

  it('valida hashes de dataset normalizado y CSV bruto y aborta sin escribir informes ante mismatch', async () => {
    const tmpRoot = await mkdtemp(path.join(tmpdir(), 'quini6-q1-hash-'));
    tempDirs.push(tmpRoot);

    const researchDir = path.join(tmpRoot, 'research', 'quini6');
    await mkdir(path.join(researchDir, 'raw'), { recursive: true });
    await mkdir(path.join(researchDir, 'normalized'), { recursive: true });

    const csvContent = 'sorteo,fecha,modalidad,numero1,numero2,numero3,numero4,numero5,numero6\n';
    const csvSha = createHash('sha256').update(csvContent, 'utf8').digest('hex');
    await writeFile(path.join(researchDir, 'raw', 'quini6.csv'), csvContent, 'utf8');

    const draw = buildSyntheticDraw(1, '2024-01-03', {
      tradicional: [0, 5, 10, 20, 30, 45],
      la_segunda: [1, 6, 11, 21, 31, 44],
      revancha: [2, 7, 12, 22, 32, 43],
      siempre_sale: [3, 8, 13, 23, 33, 42],
    });
    const normDs = buildSyntheticDataset([draw], csvSha);
    const normText = JSON.stringify(normDs, null, 2);
    const normSha = createHash('sha256').update(normText, 'utf8').digest('hex');
    await writeFile(path.join(researchDir, 'normalized', 'quini6-draws.json'), normText, 'utf8');

    const manifest = {
      schemaVersion: 'quini6-q0-manifest-v1.1.0',
      dataset: 'quini6',
      rawArtifact: {
        path: 'research/quini6/raw/quini6.csv',
        sha256: csvSha,
        drawCount: 1,
        drawIdSpan: { min: 1, max: 1 },
        dateSpan: { min: '2024-01-03', max: '2024-01-03' },
      },
      canonicalArtifacts: {
        normalizedDataset: 'research/quini6/normalized/quini6-draws.json',
      },
    };
    const manifestText = JSON.stringify(manifest, null, 2);
    const manifestSha = createHash('sha256').update(manifestText, 'utf8').digest('hex');
    await writeFile(path.join(researchDir, 'manifest.json'), manifestText, 'utf8');

    // Caso 0a: Manifiesto y dataset válidos con hashes inyectados -> carga exitosa con trazabilidad esperada y observada
    const okLoaded = await loadAndValidateQ0Dataset({
      repoRoot: tmpRoot,
      expectedManifestSha256: manifestSha,
      expectedNormalizedSha256: normSha,
    });
    expect(okLoaded.verification.manifestSha256).toBe(manifestSha);
    expect(okLoaded.verification.expectedManifestSha256).toBe(manifestSha);

    // Caso 0b: Manifiesto alterado por 1 byte -> aborta con manifest_sha256_mismatch y no crea informes Q1
    await writeFile(path.join(researchDir, 'manifest.json'), `${manifestText} `, 'utf8');
    await expect(
      runQ1Pipeline({
        repoRoot: tmpRoot,
        replicates: 100,
        expectedManifestSha256: manifestSha,
        expectedNormalizedSha256: normSha,
      }),
    ).rejects.toThrow(/manifest_sha256_mismatch/);
    expect(await readdir(researchDir)).not.toContain('q1');

    // Caso 0c: Manifiesto con versión correcta ('quini6-q0-manifest-v1.1.0') pero hash no canónico (control por defecto sin override) -> aborta sin informes
    await writeFile(path.join(researchDir, 'manifest.json'), manifestText, 'utf8');
    await expect(
      runQ1Pipeline({
        repoRoot: tmpRoot,
        replicates: 100,
      }),
    ).rejects.toThrow(/manifest_sha256_mismatch/);
    expect(await readdir(researchDir)).not.toContain('q1');

    // Caso 1: Hash normalizado esperado incorrecto -> aborta y NO crea research/quini6/q1
    await expect(
      runQ1Pipeline({
        repoRoot: tmpRoot,
        replicates: 100,
        expectedManifestSha256: manifestSha,
        expectedNormalizedSha256: 'f'.repeat(64),
      }),
    ).rejects.toThrow(/normalized_sha256_mismatch/);
    expect(await readdir(researchDir)).not.toContain('q1');

    // Caso 2: CSV bruto alterado respecto al manifiesto -> aborta
    await writeFile(path.join(researchDir, 'raw', 'quini6.csv'), `${csvContent}#tampered\n`, 'utf8');
    await expect(
      loadAndValidateQ0Dataset({
        repoRoot: tmpRoot,
        expectedManifestSha256: manifestSha,
        expectedNormalizedSha256: normSha,
      }),
    ).rejects.toThrow(/raw_csv_sha256_mismatch/);

    // Caso 3: Restaurar CSV, pero alterar sourceSha256 interno -> aborta
    await writeFile(path.join(researchDir, 'raw', 'quini6.csv'), csvContent, 'utf8');
    const badSourceDs = buildSyntheticDataset([draw], 'e'.repeat(64));
    await writeFile(
      path.join(researchDir, 'normalized', 'quini6-draws.json'),
      JSON.stringify(badSourceDs),
      'utf8',
    );
    await expect(
      loadAndValidateQ0Dataset({
        repoRoot: tmpRoot,
        expectedManifestSha256: manifestSha,
        expectedNormalizedSha256: null,
      }),
    ).rejects.toThrow(/source_sha256_mismatch/);
  });
});

describe('Quini 6 Q1 — PRNG determinista, muestreo sin reemplazo y multiplicidad', () => {
  it('es reproducible con igual semilla, cambia con distinta semilla y muestrea sin reemplazo ni sesgo de módulo', () => {
    const rngA = new Xoshiro128StarStar('seed-test-1');
    const rngB = new Xoshiro128StarStar('seed-test-1');
    const rngC = new Xoshiro128StarStar('seed-test-2');

    const seqA = Array.from({ length: 200 }, () => sampleDistinctWithoutReplacement(rngA));
    const seqB = Array.from({ length: 200 }, () => sampleDistinctWithoutReplacement(rngB));
    const seqC = Array.from({ length: 200 }, () => sampleDistinctWithoutReplacement(rngC));

    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqC);

    const scratch = new Uint8Array(46);
    const out6 = new Uint8Array(6);
    for (let i = 0; i < 1000; i += 1) {
      sampleSixFromFortySixInto(rngA, scratch, out6);
      const arr = Array.from(out6);
      expect(arr).toHaveLength(6);
      expect(new Set(arr).size).toBe(6);
      for (let k = 0; k < 6; k += 1) {
        expect(arr[k]).toBeGreaterThanOrEqual(0);
        expect(arr[k]).toBeLessThanOrEqual(45);
        if (k > 0) expect(arr[k]).toBeGreaterThan(arr[k - 1]);
      }
    }

    // Prueba exacta de rechazo sin sesgo de módulo para bound=46:
    // 2^32 = 4294967296 = 93368854 * 46 + 12 => threshold = 12.
    // Valores u in [0, 11] DEBEN rechazarse; u = 12 -> 12, u = 4294967283 -> 45, u = 4294967295 -> 11.
    const boundaryStream = [0, 5, 11, 12, 4_294_967_283, 4_294_967_295];
    let pos = 0;
    let rejects = 0;
    const nextMock = () => boundaryStream[pos++];
    const val1 = drawUniformIntBelowWithCounter(nextMock, 46, () => {
      rejects += 1;
    });
    expect(rejects).toBe(3);
    expect(val1).toBe(12);
    const val2 = drawUniformIntBelowWithCounter(nextMock, 46, () => {
      rejects += 1;
    });
    expect(val2).toBe(45);
    const val3 = drawUniformIntBelowWithCounter(nextMock, 46, () => {
      rejects += 1;
    });
    expect(val3).toBe(11);

    // Nomenclatura exacta del muestreador (rechazo por módulo, nunca Lemire)
    expect(Q1_SAMPLING_ALGORITHM).toBe('partial-fisher-yates-without-replacement-modulo-rejection-v1');
    const meta = rngA.getMetadata();
    expect(meta.samplingAlgorithm).toBe('partial-fisher-yates-without-replacement-modulo-rejection-v1');
    expect(meta.samplingAlgorithm.toLowerCase()).not.toContain('lemire');
  });

  it('aplica exactamente p_MC plus-one, incertidumbre binomial B/R sin pseudoconteo, Holm global 20 pruebas, BH y BY', () => {
    const Z = 1.959963984540054;
    const z2 = Z * Z;

    // Límite B = 0: p_MC = 1/(R+1), exceedanceRate = 0, SE = 0, Wilson solo sobre 0/R (no 1/(R+1))
    const mcZero = computeMonteCarloPValue(0, 999);
    expect(mcZero.pValue).toBeCloseTo(1 / 1000, 12);
    expect(mcZero.exceedanceRate).toBe(0);
    expect(mcZero.standardError).toBe(0);
    expect(mcZero.ci95[0]).toBe(0);
    expect(mcZero.ci95[1]).toBeCloseTo(z2 / (999 + z2), 12);
    expect(mcZero.ci95[1]).toBeLessThan(0.005);

    // Límite B = R: p_MC = 1, exceedanceRate = 1, SE = 0, Wilson [R/(R+z^2), 1]
    const mcFull = computeMonteCarloPValue(5000, 5000);
    expect(mcFull.pValue).toBe(1);
    expect(mcFull.exceedanceRate).toBe(1);
    expect(mcFull.standardError).toBe(0);
    expect(mcFull.ci95[0]).toBeCloseTo(5000 / (5000 + z2), 12);
    expect(mcFull.ci95[1]).toBe(1);

    // Caso intermedio B = 125, R = 500: p_MC = 126/501, phat = 0.25, SE = sqrt(0.25*0.75/500)
    const mcMid = computeMonteCarloPValue(125, 500);
    expect(mcMid.pValue).toBeCloseTo(126 / 501, 12);
    expect(mcMid.exceedanceRate).toBeCloseTo(0.25, 12);
    expect(mcMid.standardError).toBeCloseTo(Math.sqrt((0.25 * 0.75) / 500), 12);
    expect(mcMid.ci95[0]).toBeGreaterThan(0.2);
    expect(mcMid.ci95[1]).toBeLessThan(0.3);

    // Límite R = 1 (tanto B = 0 como B = 1), todos los valores dentro de [0, 1]
    const mcR1B0 = computeMonteCarloPValue(0, 1);
    expect(mcR1B0.pValue).toBeCloseTo(0.5, 12);
    expect(mcR1B0.exceedanceRate).toBe(0);
    expect(mcR1B0.standardError).toBe(0);
    expect(mcR1B0.ci95[0]).toBe(0);
    expect(mcR1B0.ci95[1]).toBeCloseTo(z2 / (1 + z2), 12);

    const mcR1B1 = computeMonteCarloPValue(1, 1);
    expect(mcR1B1.pValue).toBe(1);
    expect(mcR1B1.exceedanceRate).toBe(1);
    expect(mcR1B1.standardError).toBe(0);
    expect(mcR1B1.ci95[0]).toBeCloseTo(1 / (1 + z2), 12);
    expect(mcR1B1.ci95[1]).toBe(1);

    // Holm, BH y BY en 4 pruebas
    const raw = [0.01, 0.04, 0.03, 0.005];
    const holm = applyHolmBonferroni(raw);
    expect(holm[3]).toBeCloseTo(0.02, 12);
    expect(holm[0]).toBeCloseTo(0.03, 12);
    expect(holm[2]).toBeCloseTo(0.06, 12);
    expect(holm[1]).toBeCloseTo(0.06, 12);

    const bh = applyBenjaminiHochberg(raw);
    expect(bh[3]).toBeCloseTo(0.02, 12);
    expect(bh[0]).toBeCloseTo(0.02, 12);
    expect(bh[2]).toBeCloseTo(0.04, 12);
    expect(bh[1]).toBeCloseTo(0.04, 12);

    // BY con m=4: c(4) = 1 + 1/2 + 1/3 + 1/4 = 25/12
    const c4 = computeByHarmonicFactor(4);
    expect(c4).toBeCloseTo(25 / 12, 12);
    const by = applyBenjaminiYekutieli(raw);
    expect(by[3]).toBeCloseTo(0.02 * c4, 12);
    expect(by[0]).toBeCloseTo(0.02 * c4, 12);
    expect(by[2]).toBeCloseTo(0.04 * c4, 12);
    expect(by[1]).toBeCloseTo(0.04 * c4, 12);
    for (let i = 0; i < raw.length; i += 1) {
      expect(by[i]).toBeGreaterThanOrEqual(bh[i] - 1e-12);
      expect(by[i]).toBeLessThanOrEqual(1);
      expect(by[i]).toBeGreaterThanOrEqual(0);
    }

    // Corrección global de Holm sobre los 20 contrastes primarios (5 familias × 4 modalidades)
    const mkModStub = (pF1X2: number, pF1Z: number, pF2D: number, pF2Z: number, pF4: number) =>
      ({
        f1Marginal: {
          pearsonX2: 10,
          maxAbsZ: 1,
          mcPearsonX2: { replicates: 1000, exceedances: 1, pValue: pF1X2, exceedanceRate: 0.001, standardError: 0, ci95: [0, 1], ciMethod: 'wilson_95' },
          mcMaxAbsZ: { replicates: 1000, exceedances: 1, pValue: pF1Z, exceedanceRate: 0.001, standardError: 0, ci95: [0, 1], ciMethod: 'wilson_95' },
        },
        f2Pairs: {
          pairDispersion: 100,
          maxAbsZ: 1,
          mcPairDispersion: { replicates: 1000, exceedances: 1, pValue: pF2D, exceedanceRate: 0.001, standardError: 0, ci95: [0, 1], ciMethod: 'wilson_95' },
          mcMaxAbsZ: { replicates: 1000, exceedances: 1, pValue: pF2Z, exceedanceRate: 0.001, standardError: 0, ci95: [0, 1], ciMethod: 'wilson_95' },
        },
        f4Temporal: {
          observedIntersectionSum: 50,
          mcIntersectionSumTwoSided: { replicates: 1000, exceedances: 1, pValue: pF4, exceedanceRate: 0.001, standardError: 0, ci95: [0, 1], ciMethod: 'wilson_95' },
        },
      }) as unknown as ModalityQ1Result;

    // Caso de frontera falsa-alarma parcial: p=0.01 en una única familia/modalidad
    // Con ajuste parcial por 4 modalidades sería 4*0.01=0.04 <= 0.05; con Holm global de 20 es 20*0.01=0.20 > 0.05!
    const globalSummary = buildGlobalPrimaryHolmSummary(
      {
        tradicional: mkModStub(0.5, 0.4, 0.3, 0.2, 0.6),
        la_segunda: mkModStub(0.45, 0.35, 0.25, 0.01, 0.55),
        revancha: mkModStub(0.7, 0.8, 0.9, 0.15, 0.65),
        siempre_sale: mkModStub(0.75, 0.85, 0.95, 0.02, 0.68),
      },
      0.05,
    );
    expect(globalSummary.method).toBe('holm_bonferroni_global_20_primary_tests');
    expect(globalSummary.totalPrimaryTests).toBe(20);
    expect(globalSummary.anyPrimaryDeviationAfterHolm).toBe(false);

    const all20 = globalSummary.families.flatMap((f) => f.entries);
    expect(all20).toHaveLength(20);
    // Verifica conservación de índices, ordenamiento y monotonicidad global de Holm
    const sortedByRaw = [...all20].sort((a, b) => a.rawMcPValue - b.rawMcPValue);
    expect(sortedByRaw[0].familyId).toBe('F2_max_abs_z');
    expect(sortedByRaw[0].modality).toBe('la_segunda');
    expect(sortedByRaw[0].globalHolmAdjustedPValue).toBeCloseTo(0.01 * 20, 12);
    expect(sortedByRaw[0].significantAtAlpha).toBe(false);
    expect(sortedByRaw[1].modality).toBe('siempre_sale');
    expect(sortedByRaw[1].globalHolmAdjustedPValue).toBeCloseTo(0.02 * 19, 12);
    for (let k = 1; k < sortedByRaw.length; k += 1) {
      expect(sortedByRaw[k].globalHolmAdjustedPValue).toBeGreaterThanOrEqual(
        sortedByRaw[k - 1].globalHolmAdjustedPValue - 1e-12,
      );
    }
  });
});

describe('Quini 6 Q1 — Detección de desviaciones sintéticas, separación modal y veredictos', () => {
  it('detecta desviación marginal F1 en tradicional manteniendo las demás modalidades limpias', () => {
    const rng = new Xoshiro128StarStar('synthetic-f1-null-generator');
    const draws: NormalizedDraw[] = [];
    const n = 120;
    for (let i = 0; i < n; i += 1) {
      // Planted strong F1 bias in tradicional: ball 0 ("00") forced into 90 of 120 draws (E ≈ 15.65)
      let trad: number[];
      if (i < 90) {
        const rest = sampleDistinctWithoutReplacement(rng, 45, 5, 1);
        trad = [0, ...rest];
      } else {
        trad = sampleDistinctWithoutReplacement(rng, 46, 6, 0);
      }
      draws.push(
        buildSyntheticDraw(2000 + i, isoDateOffset(i), {
          tradicional: trad,
          la_segunda: sampleDistinctWithoutReplacement(rng, 46, 6, 0),
          revancha: sampleDistinctWithoutReplacement(rng, 46, 6, 0),
          siempre_sale: sampleDistinctWithoutReplacement(rng, 46, 6, 0),
        }),
      );
    }

    const report = runQuini6Q1Audit(buildSyntheticValidatedInput(draws), {
      replicates: 500,
      seed: 'test-f1-bias',
    });

    expect(report.predictionGenerated).toBe(false);
    expect(report.numberRecommendationsGenerated).toBe(false);
    expect(report.verdict).toBe('DESVIACION_DETECTADA');
    expect(report.primaryMultiplicity.anyPrimaryDeviationAfterHolm).toBe(true);

    const f1X2Fam = report.primaryMultiplicity.families.find((f) => f.familyId === 'F1_pearson_x2')!;
    const f1Trad = f1X2Fam.entries.find((e) => e.modality === 'tradicional')!;
    const f1Otros = f1X2Fam.entries.filter((e) => e.modality !== 'tradicional');
    expect(report.primaryMultiplicity.method).toBe('holm_bonferroni_global_20_primary_tests');
    expect(report.primaryMultiplicity.totalPrimaryTests).toBe(20);
    expect(f1Trad.significantAtAlpha).toBe(true);
    expect(f1Trad.globalHolmAdjustedPValue).toBeLessThan(0.05);
    expect(f1Otros.every((e) => !e.significantAtAlpha)).toBe(true);
  });

  it('detecta desviación F2 de coocurrencia de pares plantada exclusivamente en la_segunda', () => {
    const rng = new Xoshiro128StarStar('synthetic-f2-pair-generator');
    const draws: NormalizedDraw[] = [];
    const n = 120;
    for (let i = 0; i < n; i += 1) {
      // Planted strong F2 pair bias in la_segunda: pair [7, 19] forced into 30 draws (E ≈ 1.74)
      let laSeg: number[];
      if (i < 30) {
        const rest: number[] = [];
        while (rest.length < 4) {
          const candidate = rng.nextIntBelow(46);
          if (candidate !== 7 && candidate !== 19 && !rest.includes(candidate)) {
            rest.push(candidate);
          }
        }
        laSeg = [7, 19, ...rest].sort((a, b) => a - b);
      } else {
        laSeg = sampleDistinctWithoutReplacement(rng, 46, 6, 0);
      }
      draws.push(
        buildSyntheticDraw(3000 + i, isoDateOffset(i), {
          tradicional: sampleDistinctWithoutReplacement(rng, 46, 6, 0),
          la_segunda: laSeg,
          revancha: sampleDistinctWithoutReplacement(rng, 46, 6, 0),
          siempre_sale: sampleDistinctWithoutReplacement(rng, 46, 6, 0),
        }),
      );
    }

    const report = runQuini6Q1Audit(buildSyntheticValidatedInput(draws), {
      replicates: 500,
      seed: 'test-f2-bias',
    });

    expect(report.verdict).toBe('DESVIACION_DETECTADA');
    const f2MaxFam = report.primaryMultiplicity.families.find((f) => f.familyId === 'F2_max_abs_z')!;
    const laSegEntry = f2MaxFam.entries.find((e) => e.modality === 'la_segunda')!;
    expect(laSegEntry.significantAtAlpha).toBe(true);
    expect(report.modalityResults.la_segunda.f2Pairs.maxAbsZPair).toBe('07-19');
    expect(
      f2MaxFam.entries.filter((e) => e.modality !== 'la_segunda').every((e) => !e.significantAtAlpha),
    ).toBe(true);
  });

  it('detecta desviación temporal F4 en revancha sin sesgar frecuencias marginales F1', () => {
    const rng = new Xoshiro128StarStar('synthetic-f4-temporal-generator');
    const draws: NormalizedDraw[] = [];
    const n = 120;
    // Generate 40 distinct uniform-looking draws, and repeat each 3 consecutive times in revancha!
    // Every marginal & pair frequency remains balanced around 3x blocks, while consecutive overlap jumps to ≈ 6 vs 0.78!
    const poolBase = Array.from({ length: 40 }, () =>
      sampleDistinctWithoutReplacement(rng, 46, 6, 0),
    );
    for (let i = 0; i < n; i += 1) {
      const rev = poolBase[Math.floor(i / 3)];
      draws.push(
        buildSyntheticDraw(4000 + i, isoDateOffset(i), {
          tradicional: sampleDistinctWithoutReplacement(rng, 46, 6, 0),
          la_segunda: sampleDistinctWithoutReplacement(rng, 46, 6, 0),
          revancha: rev,
          siempre_sale: sampleDistinctWithoutReplacement(rng, 46, 6, 0),
        }),
      );
    }

    const report = runQuini6Q1Audit(buildSyntheticValidatedInput(draws), {
      replicates: 500,
      seed: 'test-f4-bias',
    });

    expect(report.verdict).toBe('DESVIACION_DETECTADA');
    const f4Fam = report.primaryMultiplicity.families.find(
      (f) => f.familyId === 'F4_temporal_intersection_sum',
    )!;
    const revF4 = f4Fam.entries.find((e) => e.modality === 'revancha')!;
    expect(revF4.significantAtAlpha).toBe(true);
    expect(report.modalityResults.revancha.f4Temporal.observedMeanIntersection).toBeGreaterThan(4.0);
  });

  it('controla falsos positivos sobre los 20 contrastes globales aunque un ajuste parcial de 4 modalidades hubiera marcado significancia', () => {
    const rng = new Xoshiro128StarStar('boundary-scan-7');
    const draws: NormalizedDraw[] = [];
    for (let i = 0; i < 120; i += 1) {
      draws.push(
        buildSyntheticDraw(5000 + i, isoDateOffset(i), {
          tradicional: sampleDistinctWithoutReplacement(rng, 46, 6, 0),
          la_segunda: sampleDistinctWithoutReplacement(rng, 46, 6, 0),
          revancha: sampleDistinctWithoutReplacement(rng, 46, 6, 0),
          siempre_sale: sampleDistinctWithoutReplacement(rng, 46, 6, 0),
        }),
      );
    }

    const report = runQuini6Q1Audit(buildSyntheticValidatedInput(draws), {
      replicates: 500,
      seed: 'boundary-seed-check',
    });

    const all20 = report.primaryMultiplicity.families.flatMap((f) => f.entries);
    const minEntry = all20.reduce((a, b) => (a.rawMcPValue < b.rawMcPValue ? a : b));
    expect(minEntry.rawMcPValue).toBeCloseTo(5 / 501, 12);
    // Un ajuste parcial por familia (m=4) habría dado 4*(5/501) ≈ 0.0399 <= 0.05;
    // el ajuste global de Holm (m=20) da 20*(5/501) ≈ 0.1996 > 0.05 y evita el falso positivo:
    expect(4 * minEntry.rawMcPValue).toBeLessThanOrEqual(0.05);
    expect(minEntry.globalHolmAdjustedPValue).toBeCloseTo(20 * minEntry.rawMcPValue, 12);
    expect(minEntry.globalHolmAdjustedPValue).toBeGreaterThan(0.05);
    expect(minEntry.significantAtAlpha).toBe(false);
    expect(report.primaryMultiplicity.anyPrimaryDeviationAfterHolm).toBe(false);
    expect(report.verdict).toBe('COMPATIBLE_CON_H0');
  });

  it('devuelve INCONCLUSO si las réplicas o la muestra son insuficientes y rechaza recomendaciones predictivas', () => {
    const rng = new Xoshiro128StarStar('synthetic-small');
    const draws = Array.from({ length: 10 }, (_, i) =>
      buildSyntheticDraw(100 + i, isoDateOffset(i), {
        tradicional: sampleDistinctWithoutReplacement(rng, 46, 6, 0),
        la_segunda: sampleDistinctWithoutReplacement(rng, 46, 6, 0),
        revancha: sampleDistinctWithoutReplacement(rng, 46, 6, 0),
        siempre_sale: sampleDistinctWithoutReplacement(rng, 46, 6, 0),
      }),
    );

    const smallReport = runQuini6Q1Audit(buildSyntheticValidatedInput(draws), {
      replicates: 50,
      seed: 'small-test',
    });
    expect(smallReport.verdict).toBe('INCONCLUSO');
    expect(smallReport.predictionGenerated).toBe(false);
    expect(smallReport.numberRecommendationsGenerated).toBe(false);
    expect(smallReport.modalityResults.tradicional.f5TriosDescriptive.individualHypothesisTestsRun).toBe(0);

    const md = renderQ1ReportMarkdown(smallReport);
    expect(md).toContain('predictionGenerated:** `false`');
    expect(md).toContain('numberRecommendationsGenerated:** `false`');
    expect(md).not.toMatch(/apuesta recomendada|números calientes recomendados|jugar esta combinación/i);
  });

  it('parsea argumentos CLI y verifica el artefacto real Q1 generado sobre el dataset Q0 v1.1.0', async () => {
    expect(parseQ1CliArgs([])).toEqual({
      replicates: 5000,
      seed: 'quini6-q1-v0.1.0',
      outputDir: 'research/quini6/q1',
      help: false,
    });
    expect(
      parseQ1CliArgs(['--replicates=1000', '--seed=abc', '--output-dir=/tmp/out']),
    ).toEqual({
      replicates: 1000,
      seed: 'abc',
      outputDir: '/tmp/out',
      help: false,
    });
    expect(parseQ1CliArgs(['--help']).help).toBe(true);
    expect(formatQ1HelpText()).toContain('--replicates=<N>');
    expect(formatQ1HelpText()).toContain('por defecto: 5000');
    expect(() => parseQ1CliArgs(['--replicates=0'])).toThrow();
    expect(() => parseQ1CliArgs(['--unknown'])).toThrow();
    expect(() => parseQ1CliArgs(['--skip-manifest-check'])).toThrow();
    expect(() => parseQ1CliArgs(['--expected-manifest-sha256=any'])).toThrow();

    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
    const validatedReal = await loadAndValidateQ0Dataset({ repoRoot });
    expect(validatedReal.verification.totalDraws).toBe(1683);
    expect(validatedReal.verification.drawIdSpan).toEqual({ min: 1748, max: 3430 });
    expect(validatedReal.verification.manifestSha256).toBe(Q1_CANONICAL_MANIFEST_SHA256);
    expect(validatedReal.verification.expectedManifestSha256).toBe(Q1_CANONICAL_MANIFEST_SHA256);
    expect(validatedReal.verification.rawCsvSha256Observed).toBe(
      'd8fd4dd5cbb5a12f0f541f21f1e4a6a51d2a38e3d172bf28084ac0ed122034be',
    );
    expect(validatedReal.verification.normalizedDatasetSha256).toBe(
      '87d7e2d2d34df8fed4acaa004971e544654d5796489f8ca5d202110aaf5359db',
    );

    // Verifica que el reporte real Q1 persistido (v0.1.1, 5000 réplicas) concuerde exactamente y no contenga predicciones
    const persistedRawJson = await readFile(path.join(repoRoot, 'research/quini6/q1/q1-report.json'), 'utf8');
    const persistedMd = await readFile(path.join(repoRoot, 'research/quini6/q1/Q1-REPORT.md'), 'utf8');
    const persistedJson = JSON.parse(persistedRawJson);
    expect(persistedJson.schemaVersion).toBe(Q1_SCHEMA_VERSION);
    expect(persistedJson.schemaVersion).toBe('quini6-q1-v0.1.1');
    expect(persistedJson.predictionGenerated).toBe(false);
    expect(persistedJson.numberRecommendationsGenerated).toBe(false);
    expect(persistedJson.simulationConfig.replicatesPerModality).toBe(5000);
    expect(persistedJson.simulationConfig.rootSeed).toBe('quini6-q1-v0.1.0');
    expect(persistedJson.simulationConfig.samplingAlgorithm).toBe(
      'partial-fisher-yates-without-replacement-modulo-rejection-v1',
    );
    expect(persistedJson.simulationConfig.liveExternalHttpFetchesDuringRun).toBe(0);
    expect(persistedRawJson.toLowerCase()).not.toContain('lemire');
    expect(persistedMd.toLowerCase()).not.toContain('lemire');
    expect(persistedMd).toContain('partial-fisher-yates-without-replacement-modulo-rejection-v1');
    expect(persistedJson.inputs.totalDraws).toBe(1683);
    expect(persistedJson.inputs.manifestSha256).toBe(Q1_CANONICAL_MANIFEST_SHA256);
    expect(persistedJson.inputs.expectedManifestSha256).toBe(Q1_CANONICAL_MANIFEST_SHA256);
    expect(persistedJson.inputs.normalizedDatasetSha256).toBe(
      validatedReal.verification.normalizedDatasetSha256,
    );
    expect(persistedJson.inputs.rawCsvSha256FromManifest).toBe(
      validatedReal.verification.rawCsvSha256FromManifest,
    );
    expect(persistedJson.primaryMultiplicity.method).toBe('holm_bonferroni_global_20_primary_tests');
    expect(persistedJson.primaryMultiplicity.totalPrimaryTests).toBe(20);
    for (const fam of persistedJson.primaryMultiplicity.families) {
      for (const entry of fam.entries) {
        expect(typeof entry.globalHolmAdjustedPValue).toBe('number');
        expect(entry.significantAtAlpha).toBe(entry.globalHolmAdjustedPValue <= 0.05);
        expect(entry.mcEstimate.exceedanceRate).toBeCloseTo(
          entry.mcEstimate.exceedances / entry.mcEstimate.replicates,
          12,
        );
      }
    }
    // Verifica BH + sensibilidad BY en las 32 pruebas exploratorias F3
    expect(persistedJson.secondaryExploratoryFdr.totalSecondaryTests).toBe(32);
    expect(persistedJson.secondaryExploratoryFdr.exploratoryOnly).toBe(true);
    expect(persistedJson.secondaryExploratoryFdr.byNormalizationConstantCm).toBeCloseTo(
      computeByHarmonicFactor(32),
      12,
    );
    for (const sec of persistedJson.secondaryExploratoryFdr.entries) {
      expect(sec.exploratory).toBe(true);
      expect(sec.byAdjustedQValue).toBeGreaterThanOrEqual(sec.bhAdjustedQValue - 1e-12);
      expect(sec.significantAtFdrBy).toBe(sec.byAdjustedQValue <= 0.05);
    }
    expect(persistedMd).toContain('Benjamini-Hochberg (BH)');
    expect(persistedMd).toContain('Benjamini-Yekutieli (BY');
    expect(persistedJson.verdict).toBe('COMPATIBLE_CON_H0');

    // Re-ejecuta pipeline determinista sobre dataset real con 150 réplicas para verificar reproducibilidad exacta con igual semilla
    const quickRealA = runQuini6Q1Audit(validatedReal, {
      replicates: 150,
      seed: 'quini6-q1-v0.1.0',
      generatedAt: '2026-11-30T00:00:00.000Z',
    });
    const quickRealB = runQuini6Q1Audit(validatedReal, {
      replicates: 150,
      seed: 'quini6-q1-v0.1.0',
      generatedAt: '2026-11-30T00:00:00.000Z',
    });
    expect(quickRealA).toEqual(quickRealB);
    expect(quickRealA.modalityResults.tradicional.f1Marginal.pearsonX2).toBeCloseTo(
      persistedJson.modalityResults.tradicional.f1Marginal.pearsonX2,
      10,
    );
    expect(quickRealA.modalityResults.revancha.f4Temporal.observedIntersectionSum).toBe(
      persistedJson.modalityResults.revancha.f4Temporal.observedIntersectionSum,
    );

    // Verifica runQ1Pipeline escribiendo en outputDir personalizado temporal
    const outTmp = await mkdtemp(path.join(tmpdir(), 'quini6-q1-out-'));
    tempDirs.push(outTmp);
    const pipeRes = await runQ1Pipeline({
      repoRoot,
      replicates: 50,
      seed: 'cli-smoke-seed',
      outputDir: outTmp,
      generatedAt: '2026-11-30T00:00:00.000Z',
    });
    expect(pipeRes.report.verdict).toBe('INCONCLUSO');
    const writtenFiles = await readdir(outTmp);
    expect(writtenFiles).toContain('q1-report.json');
    expect(writtenFiles).toContain('Q1-REPORT.md');
  }, 20_000);
});
