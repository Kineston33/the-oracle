import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { auditQuini6Dataset } from './audit.ts';
import { verifyContrastCorpus } from './contrast.ts';
import { parseCsvLine, parseStrictInt } from './csv-parser.ts';
import { formatQuini6Ball, isValidIsoCalendarDate, normalizeQuini6Csv } from './normalizer.ts';
import { renderQ0AuditMarkdown } from './report.ts';
import type { ContrastCorpus, UpstreamParitySpec } from './types.ts';

const HEADER = 'sorteo,fecha,modalidad,numero1,numero2,numero3,numero4,numero5,numero6';

function csvRow(
  drawId: number | string,
  date: string,
  modality: string,
  nums: Array<number | string>,
): string {
  return [drawId, date, modality, ...nums].map((v) => `"${String(v)}"`).join(',');
}

function makeCompleteDrawCsv(drawId: number, date: string, seedOffset = 0): string[] {
  return [
    csvRow(drawId, date, 'Tradicional', [0, 5, 10 + seedOffset, 20, 30, 45]),
    csvRow(drawId, date, 'La Segunda', [1, 6, 11 + seedOffset, 21, 31, 44]),
    csvRow(drawId, date, 'Revancha', [2, 7, 12 + seedOffset, 22, 32, 43]),
    csvRow(drawId, date, 'Siempre Sale', [3, 8, 13 + seedOffset, 23, 33, 42]),
  ];
}

function runSyntheticAudit(lines: string[]) {
  const csv = [HEADER, ...lines].join('\n');
  const sha = createHash('sha256').update(csv, 'utf8').digest('hex');
  const norm = normalizeQuini6Csv(csv, sha);
  const report = auditQuini6Dataset(norm, {
    sourcePath: 'synthetic-fixture.csv',
    sourceBytes: Buffer.byteLength(csv, 'utf8'),
    license: 'CC BY 4.0',
    generatedAt: '2026-11-30T00:00:00.000Z',
  });
  return { norm, report };
}

describe('Quini 6 Q0 — parser, normalización y casos de fallo', () => {
  it('preserva estrictamente el entero 0 / display "00", alias oficiales y excluye Pozo Extra', () => {
    expect(parseStrictInt('0')).toBe(0);
    expect(parseStrictInt('00')).toBe(0);
    expect(parseStrictInt('45')).toBe(45);
    expect(parseStrictInt('3.14')).toBeNull();
    expect(parseStrictInt('')).toBeNull();
    expect(parseStrictInt('NaN')).toBeNull();
    expect(formatQuini6Ball(0)).toBe('00');
    expect(formatQuini6Ball(9)).toBe('09');
    expect(formatQuini6Ball(45)).toBe('45');

    expect(isValidIsoCalendarDate('2024-02-29')).toBe(true);
    expect(isValidIsoCalendarDate('2023-02-29')).toBe(false);
    expect(isValidIsoCalendarDate('2026-04-31')).toBe(false);

    const parsedLine = parseCsvLine('"1748","2010-07-11","Tradicional","0","1","2","3","4","45"');
    expect(parsedLine).toEqual({
      ok: true,
      fields: ['1748', '2010-07-11', 'Tradicional', '0', '1', '2', '3', '4', '45'],
    });

    const csv = `\uFEFF${HEADER}\r\n${[
      csvRow(1, '2026-11-25', 'Tradicional Primer Sorteo', ['45', '00', '12', '3', '7', '19']),
      csvRow(1, '2026-11-25', 'Tradicional La Segunda del Quini', [0, 8, 14, 21, 27, 31]),
      csvRow(1, '2026-11-25', 'La Revancha', [0, 7, 8, 17, 38, 41]),
      csvRow(1, '2026-11-25', 'El Quini que Siempre Sale', [3, 6, 8, 38, 39, 43]),
      csvRow(1, '2026-11-25', 'Pozo Extra', [0, 3, 7, 8, 12, 14]),
    ].join('\r\n')}`;

    const norm = normalizeQuini6Csv(csv, 'test-sha');
    const report = auditQuini6Dataset(norm, {
      sourcePath: 'fixture.csv',
      sourceBytes: Buffer.byteLength(csv),
      license: 'CC BY 4.0',
    });

    expect(norm.dataset.totalDraws).toBe(1);
    expect(norm.excludedModalityRowsIgnored).toBe(1);
    expect(norm.dataset.draws[0].modalities.tradicional.numbers).toEqual([0, 3, 7, 12, 19, 45]);
    expect(norm.dataset.draws[0].modalities.tradicional.formatted).toEqual([
      '00',
      '03',
      '07',
      '12',
      '19',
      '45',
    ]);
    expect(norm.dataset.excludedModalities).toEqual(['pozo_extra', 'premio_extra']);
    expect(report.checkCounts.excludedModalityRowsIgnored).toBe(1);
    expect(report.checkCounts.unsortedModalityRows).toBe(1);
    expect(report.fatalErrorCount).toBe(0);
    expect(report.integrityClean).toBe(true);
    expect(report.verdict).toBe('APTO_CON_OBSERVACIONES');
  });

  it('devuelve APTO sin observaciones cuando la serie inicia en #1 y sólo usa mié/dom continuos', () => {
    const { report } = runSyntheticAudit([
      ...makeCompleteDrawCsv(1, '2026-11-22', 0),
      ...makeCompleteDrawCsv(2, '2026-11-25', 1),
    ]);
    expect(report.integrityClean).toBe(true);
    expect(report.verdict).toBe('APTO');
    expect(report.fatalErrorCount).toBe(0);
    expect(report.warningCount).toBe(0);
  });

  it('detecta sorteo incompleto (incomplete_draw)', () => {
    const lines = makeCompleteDrawCsv(1748, '2010-07-11').slice(0, 3);
    const { norm, report } = runSyntheticAudit(lines);

    expect(norm.dataset.totalDraws).toBe(0);
    expect(report.checkCounts.incompleteDraws).toBe(1);
    expect(report.fatalErrorCount).toBeGreaterThan(0);
    expect(report.integrityClean).toBe(false);
    expect(report.verdict).toBe('NO_APTO');
  });

  it('detecta modalidad duplicada con valores distintos (duplicate_modality)', () => {
    const lines = [
      ...makeCompleteDrawCsv(1748, '2010-07-11'),
      csvRow(1748, '2010-07-11', 'Tradicional', [1, 2, 3, 4, 5, 6]),
    ];
    const { report } = runSyntheticAudit(lines);

    expect(report.checkCounts.duplicateModalities).toBe(1);
    expect(report.checkCounts.duplicateRecords).toBe(0);
    expect(report.integrityClean).toBe(false);
    expect(report.verdict).toBe('NO_APTO');
  });

  it('detecta registro duplicado exacto (duplicate_record)', () => {
    const lines = [
      ...makeCompleteDrawCsv(1748, '2010-07-11'),
      csvRow(1748, '2010-07-11', 'Tradicional', [0, 5, 10, 20, 30, 45]),
    ];
    const { report } = runSyntheticAudit(lines);

    expect(report.checkCounts.duplicateRecords).toBe(1);
    expect(report.checkCounts.duplicateModalities).toBe(0);
    expect(report.integrityClean).toBe(false);
    expect(report.verdict).toBe('NO_APTO');
  });

  it('detecta bolillas fuera de rango [0, 45] y valores no enteros (out_of_range_number)', () => {
    const linesNeg = [
      csvRow(1748, '2010-07-11', 'Tradicional', [-1, 5, 10, 20, 30, 45]),
      ...makeCompleteDrawCsv(1748, '2010-07-11').slice(1),
    ];
    const resNeg = runSyntheticAudit(linesNeg);
    expect(resNeg.report.checkCounts.outOfRangeNumbers).toBe(1);
    expect(resNeg.report.verdict).toBe('NO_APTO');

    const linesHigh = [
      csvRow(1748, '2010-07-11', 'Tradicional', [0, 5, 10, 20, 30, 46]),
      ...makeCompleteDrawCsv(1748, '2010-07-11').slice(1),
    ];
    const resHigh = runSyntheticAudit(linesHigh);
    expect(resHigh.report.checkCounts.outOfRangeNumbers).toBe(1);
    expect(resHigh.report.verdict).toBe('NO_APTO');

    const linesFloat = [
      csvRow(1748, '2010-07-11', 'Tradicional', [0, 5, '10.5', 20, 30, 45]),
      ...makeCompleteDrawCsv(1748, '2010-07-11').slice(1),
    ];
    const resFloat = runSyntheticAudit(linesFloat);
    expect(resFloat.report.checkCounts.outOfRangeNumbers).toBe(1);
    expect(resFloat.report.verdict).toBe('NO_APTO');
  });

  it('detecta bolillas duplicadas dentro de una misma modalidad (duplicate_number)', () => {
    const lines = [
      csvRow(1748, '2010-07-11', 'Tradicional', [0, 5, 5, 20, 30, 45]),
      ...makeCompleteDrawCsv(1748, '2010-07-11').slice(1),
    ];
    const { report } = runSyntheticAudit(lines);

    expect(report.checkCounts.duplicateNumbers).toBe(1);
    expect(report.integrityClean).toBe(false);
    expect(report.verdict).toBe('NO_APTO');
  });

  it('detecta conteo distinto de 6 bolillas por modalidad (wrong_ball_count)', () => {
    const fiveBall = runSyntheticAudit([
      csvRow(1748, '2010-07-11', 'Tradicional', [0, 5, 10, 20, 30]),
      ...makeCompleteDrawCsv(1748, '2010-07-11').slice(1),
    ]);
    expect(fiveBall.report.checkCounts.wrongBallCounts).toBe(1);
    expect(fiveBall.report.verdict).toBe('NO_APTO');

    const sevenBall = runSyntheticAudit([
      csvRow(1748, '2010-07-11', 'Tradicional', [0, 5, 10, 20, 30, 40, 45]),
      ...makeCompleteDrawCsv(1748, '2010-07-11').slice(1),
    ]);
    expect(sevenBall.report.checkCounts.wrongBallCounts).toBe(1);
    expect(sevenBall.report.verdict).toBe('NO_APTO');
  });

  it('detecta fechas inconsistentes entre modalidades, fechas inválidas e inversiones temporales', () => {
    const mixedDates = runSyntheticAudit([
      csvRow(1748, '2010-07-11', 'Tradicional', [0, 5, 10, 20, 30, 45]),
      csvRow(1748, '2010-07-14', 'La Segunda', [1, 6, 11, 21, 31, 44]),
      csvRow(1748, '2010-07-11', 'Revancha', [2, 7, 12, 22, 32, 43]),
      csvRow(1748, '2010-07-11', 'Siempre Sale', [3, 8, 13, 23, 33, 42]),
    ]);
    expect(mixedDates.report.checkCounts.inconsistentDates).toBe(1);
    expect(mixedDates.report.verdict).toBe('NO_APTO');

    const badCalendar = runSyntheticAudit([
      csvRow(1748, '2021-02-29', 'Tradicional', [0, 5, 10, 20, 30, 45]),
      ...makeCompleteDrawCsv(1748, '2021-02-28').slice(1),
    ]);
    expect(badCalendar.report.checkCounts.invalidDates).toBe(1);
    expect(badCalendar.report.verdict).toBe('NO_APTO');

    const inverted = runSyntheticAudit([
      ...makeCompleteDrawCsv(1748, '2010-07-14', 0),
      ...makeCompleteDrawCsv(1749, '2010-07-11', 1),
    ]);
    expect(inverted.report.checkCounts.nonMonotonicDrawDates).toBe(1);
    expect(inverted.report.verdict).toBe('NO_APTO');
  });

  it('detecta saltos en numeración de concurso (draw_id_gap) y los reporta explícitamente', () => {
    const { report } = runSyntheticAudit([
      ...makeCompleteDrawCsv(1748, '2010-07-11', 0),
      ...makeCompleteDrawCsv(1751, '2010-07-21', 1),
    ]);

    expect(report.checkCounts.drawIdGaps).toBe(1);
    expect(report.checkCounts.missingDrawIdsTotal).toBe(2);
    const gapFinding = report.findings.find((f) => f.code === 'draw_id_gap');
    expect(gapFinding).toBeDefined();
    expect(gapFinding?.details?.missingIds).toEqual([1749, 1750]);
    expect(report.verdict).toBe('APTO_CON_OBSERVACIONES');
  });

  it('verifica discrepancias de contraste en fecha, bolilla, sorteo faltante y Premio Extra', () => {
    const { norm } = runSyntheticAudit([...makeCompleteDrawCsv(3430, '2026-11-29')]);
    const validCorpus: ContrastCorpus = {
      schemaVersion: 'test',
      description: 'test',
      records: [
        {
          drawId: 3430,
          date: '2026-11-29',
          tier: 'official_primary',
          sourceKind: 'test_pdf',
          sourceUrl: 'https://www.loteriasantafe.gov.ar/test',
          modalities: {
            tradicional: [0, 5, 10, 20, 30, 45],
            la_segunda: [1, 6, 11, 21, 31, 44],
            revancha: [2, 7, 12, 22, 32, 43],
            siempre_sale: [3, 8, 13, 23, 33, 42],
          },
          premioExtraMultiset: [0, 1, 2, 5, 6, 7, 10, 11, 12, 20, 21, 22, 30, 31, 32, 43, 44, 45],
        },
      ],
    };
    const okSummary = verifyContrastCorpus(norm.dataset.draws, validCorpus);
    expect(okSummary.mismatches).toEqual([]);
    expect(okSummary.totalPremioExtraMultisetsChecked).toBe(1);

    const brokenCorpus: ContrastCorpus = {
      schemaVersion: 'test',
      description: 'test',
      records: [
        {
          drawId: 3430,
          date: '2026-11-28',
          tier: 'official_primary',
          sourceKind: 'test_pdf',
          sourceUrl: 'https://www.loteriasantafe.gov.ar/test',
          modalities: {
            revancha: [2, 7, 12, 22, 33, 43],
          },
          premioExtraMultiset: [0, 1, 2, 5, 6, 7, 10, 11, 12, 20, 21, 22, 30, 31, 33, 43, 44, 45],
        },
        {
          drawId: 9999,
          date: '2026-12-02',
          tier: 'secondary_archive',
          sourceKind: 'test_secondary',
          sourceUrl: 'https://resultados-de-loteria.com/test',
          modalities: { tradicional: [1, 2, 3, 4, 5, 6] },
        },
      ],
    };
    const failSummary = verifyContrastCorpus(norm.dataset.draws, brokenCorpus);
    expect(failSummary.mismatches.map((m) => m.field)).toEqual([
      'date',
      'revancha',
      'premio_extra_multiset',
      'drawId',
    ]);
  });
});

describe('Quini 6 Q0 — regresión offline completa del corpus real', () => {
  it('audita el dataset histórico real (#1748–#3430), paridad upstream y 91 registros de contraste', async () => {
    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
    const csvBuffer = await readFile(path.join(repoRoot, 'research/quini6/raw/quini6.csv'));
    const manifest = JSON.parse(
      await readFile(path.join(repoRoot, 'research/quini6/manifest.json'), 'utf8'),
    ) as {
      rawArtifact: { bytes: number; lines: number; sha256: string };
      upstreamParity: UpstreamParitySpec;
    };
    const contrastCorpus = JSON.parse(
      await readFile(path.join(repoRoot, 'research/quini6/contrast/contrast-corpus.json'), 'utf8'),
    ) as ContrastCorpus;

    const actualSha256 = createHash('sha256').update(csvBuffer).digest('hex');
    expect(csvBuffer.byteLength).toBe(manifest.rawArtifact.bytes);
    expect(actualSha256).toBe(manifest.rawArtifact.sha256);

    const norm = normalizeQuini6Csv(csvBuffer.toString('utf8'), actualSha256);
    const contrastSummary = verifyContrastCorpus(norm.dataset.draws, contrastCorpus);
    const report = auditQuini6Dataset(norm, {
      sourcePath: 'research/quini6/raw/quini6.csv',
      sourceBytes: csvBuffer.byteLength,
      license: 'CC BY 4.0',
      generatedAt: '2026-11-30T00:00:00.000Z',
      upstreamParity: manifest.upstreamParity,
      contrast: contrastSummary,
    });

    expect(report.integrityClean).toBe(true);
    expect(report.verdict).toBe('APTO_CON_OBSERVACIONES');
    expect(report.fatalErrorCount).toBe(0);
    expect(report.warningCount).toBe(0);
    expect(report.summary.normalizedDraws).toBe(1683);
    expect(report.summary.drawIdSpan).toEqual({ min: 1748, max: 3430 });
    expect(report.summary.dateSpan).toEqual({ min: '2010-07-11', max: '2026-11-29' });
    expect(report.summary.zeroBallCount).toBe(901);
    expect(report.summary.fortyFiveBallCount).toBe(893);
    expect(report.summary.observedMinBall).toBe(0);
    expect(report.summary.observedMaxBall).toBe(45);
    expect(report.checkCounts.drawIdGaps).toBe(0);
    expect(report.checkCounts.unexpectedWeekdays).toBe(38);
    expect(report.checkCounts.multiDayScheduleGaps).toBe(5);
    expect(report.upstreamParity.passed).toBe(true);
    expect(contrastSummary.totalRecordsChecked).toBe(91);
    expect(contrastSummary.yearsCovered).toHaveLength(17);
    expect(contrastSummary.mismatches).toEqual([]);

    const md = renderQ0AuditMarkdown(report, contrastCorpus);
    expect(md).toContain('APTO CON OBSERVACIONES METODOLÓGICAS DOCUMENTADAS');
    expect(md).toContain('3399');
    expect(md).toContain('1,683');
  });
});
