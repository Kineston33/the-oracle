import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { auditQuini6Dataset } from './audit.ts';
import {
  validateContrastCorpus,
  verifyContrastCorpus,
  verifyDocumentaryConflicts,
  verifySectionModalityBalls,
} from './contrast.ts';
import { parseCsvLine, parseStrictInt } from './csv-parser.ts';
import { formatQuini6Ball, isValidIsoCalendarDate, normalizeQuini6Csv } from './normalizer.ts';
import { renderQ0AuditMarkdown } from './report.ts';
import type {
  ContrastCorpus,
  ContrastRecord,
  DocumentaryConflictSpec,
  UpstreamParitySpec,
} from './types.ts';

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

function makeContrastRecord(overrides: Partial<ContrastRecord> = {}): ContrastRecord {
  return {
    drawId: 3430,
    date: '2026-11-29',
    tier: 'official_primary',
    sourceKind: 'live_official_signed_pdf',
    sourceUrl: 'https://www.loteriasantafe.gov.ar/uploads/extractosdigitales/Extracto_Sorteo_Q6_3430.pdf',
    originalUrl: 'https://www.loteriasantafe.gov.ar/uploads/extractosdigitales/Extracto_Sorteo_Q6_3430.pdf',
    consultedAt: '2026-11-30',
    extractionMethod: 'pdf_text_extraction_via_fetch_page',
    documentLocation: 'Página 1/1 — Extracto Oficial',
    reproducibilityStatus: 'reproducible_live_pdf_text_only_binary_unhashed',
    structuredTranscriptionRef: 'research/quini6/contrast/contrast-corpus.json#draw-3430-official_primary',
    archiveTimestamp: null,
    archiveCaptureUrl: null,
    evidenceHash: {
      kind: 'none_unavailable_in_sandbox',
      sha256: null,
      binarySha256: null,
      binarySha256Status: 'unavailable_in_sandbox_egress_blocked',
      evidenceArtifactPath: null,
      note: 'Prueba sintética',
    },
    pdfMetadata: {
      fileName: 'Extracto_Sorteo_Q6_3430.pdf',
      originalUrl: 'https://www.loteriasantafe.gov.ar/uploads/extractosdigitales/Extracto_Sorteo_Q6_3430.pdf',
      pageNumber: 1,
      totalPagesObserved: 1,
      section: 'Extracto Oficial completo',
      archiveTimestamp: null,
      archiveCaptureUrl: null,
      signatories: ['CARRIVALE, GABRIELA (Escribana C/ Reg. Esp.)'],
      originalPdfBinarySha256: null,
      binarySha256Status: 'unavailable_in_sandbox_egress_blocked',
      extractedTextSha256: null,
    },
    modalities: {
      tradicional: [0, 5, 10, 20, 30, 45],
      la_segunda: [1, 6, 11, 21, 31, 44],
      revancha: [2, 7, 12, 22, 32, 43],
      siempre_sale: [3, 8, 13, 23, 33, 42],
    },
    premioExtraMultiset: [0, 1, 2, 5, 6, 7, 10, 11, 12, 20, 21, 22, 30, 31, 32, 43, 44, 45],
    ...overrides,
  };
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
});

describe('Quini 6 Q0 — validador del corpus de contraste, procedencia y comparación local', () => {
  it('verifica corpus-vs-dataset mismatches sin realizar peticiones HTTP en vivo', async () => {
    const { norm } = runSyntheticAudit([...makeCompleteDrawCsv(3430, '2026-11-29')]);
    const validCorpus: ContrastCorpus = {
      schemaVersion: 'test',
      description: 'test',
      records: [makeContrastRecord()],
    };
    const okSummary = await verifyContrastCorpus(norm.dataset.draws, validCorpus, {
      corpusSha256: 'a'.repeat(64),
    });
    expect(okSummary.comparisonScope).toBe('static_local_corpus_vs_csv');
    expect(okSummary.offlineStaticCorpusComparisonOnly).toBe(true);
    expect(okSummary.liveExternalHttpFetchesDuringRun).toBe(0);
    expect(okSummary.corpusValidation.valid).toBe(true);
    expect(okSummary.corpusVsDatasetMismatchesCount).toBe(0);
    expect(okSummary.mismatches).toEqual([]);
    expect(okSummary.totalPremioExtraMultisetsChecked).toBe(1);

    const brokenCorpus: ContrastCorpus = {
      schemaVersion: 'test',
      description: 'test',
      records: [
        makeContrastRecord({
          date: '2026-11-28',
          modalities: { revancha: [2, 7, 12, 22, 33, 43] },
          premioExtraMultiset: [0, 1, 2, 5, 6, 7, 10, 11, 12, 20, 21, 22, 30, 31, 33, 43, 44, 45],
        }),
        makeContrastRecord({
          drawId: 9999,
          date: '2026-12-02',
          tier: 'secondary_archive',
          sourceKind: 'secondary_results_archive',
          sourceUrl: 'https://resultados-de-loteria.com/test',
          originalUrl: 'https://resultados-de-loteria.com/test',
          reproducibilityStatus: 'reproducible_live_html',
          pdfMetadata: undefined,
          premioExtraMultiset: undefined,
          modalities: { tradicional: [1, 2, 3, 4, 5, 6] },
        }),
      ],
    };
    const failSummary = await verifyContrastCorpus(norm.dataset.draws, brokenCorpus);
    expect(failSummary.corpusVsDatasetMismatchesCount).toBe(4);
    expect(failSummary.mismatches.map((m) => m.field)).toEqual([
      'date',
      'revancha',
      'premio_extra_multiset',
      'drawId',
    ]);
  });

  it('rechaza tiers no reconocidos, URLs vacías, fechas inválidas, 0 modalidades y bolillas inválidas', () => {
    const badBasic: ContrastCorpus = {
      schemaVersion: 'test',
      description: 'test',
      records: [
        makeContrastRecord({
          tier: 'untrusted_tier' as unknown as ContrastRecord['tier'],
          sourceUrl: '   ',
          originalUrl: 'not-a-url',
          date: '2026-02-30',
          consultedAt: 'invalid-date',
          modalities: {},
        }),
      ],
    };
    const resBasic = validateContrastCorpus(badBasic);
    expect(resBasic.valid).toBe(false);
    const codes = resBasic.errors.map((e) => e.code);
    expect(codes).toContain('invalid_tier');
    expect(codes).toContain('empty_or_invalid_url');
    expect(codes).toContain('invalid_iso_date');
    expect(codes).toContain('empty_modalities');

    const badModalities: ContrastCorpus = {
      schemaVersion: 'test',
      description: 'test',
      records: [
        makeContrastRecord({
          drawId: 100,
          premioExtraMultiset: undefined,
          modalities: {
            tradicional: [0, 5, 10, 20, 30], // 5 bolillas
            la_segunda: [1, 6, 11, 21, 31, 46], // 46 fuera de rango
            revancha: [2, 7, 7, 22, 32, 43], // duplicado
          },
        }),
        makeContrastRecord({
          drawId: 101,
          date: '2026-12-02',
          premioExtraMultiset: undefined,
          modalities: {
            ...{ unknown_mod: [1, 2, 3, 4, 5, 6] },
          } as unknown as ContrastRecord['modalities'],
        }),
      ],
    };
    const resMod = validateContrastCorpus(badModalities);
    expect(resMod.valid).toBe(false);
    const modCodes = resMod.errors.map((e) => e.code);
    expect(modCodes).toContain('invalid_modality_ball_count');
    expect(modCodes).toContain('ball_out_of_range');
    expect(modCodes).toContain('duplicate_ball_in_modality');
    expect(modCodes).toContain('unknown_modality');
  });

  it('rechaza Premio Extra inválido, duplicación de evidencia, incoherencias de fecha/drawId y metadatos PDF/Wayback faltantes', () => {
    const badCorpus: ContrastCorpus = {
      schemaVersion: 'test',
      description: 'test',
      records: [
        makeContrastRecord({
          drawId: 3430,
          date: '2026-11-29',
          pdfMetadata: undefined, // .pdf sin metadatos PDF
          premioExtraMultiset: [0, 0, 0, 0, 1, 2, 5, 6, 7, 10, 11, 12, 20, 21, 22, 30, 31, 32], // multiplicidad 4 + inconsistente
        }),
        makeContrastRecord({
          drawId: 3430,
          date: '2026-11-29', // registro duplicado mismo drawId+sourceUrl
          premioExtraMultiset: [0, 1, 2, 5, 6, 7, 10, 11, 12, 20, 21, 22, 30, 31, 32, 43, 44], // 17 bolillas
        }),
        makeContrastRecord({
          drawId: 3430,
          date: '2026-11-30', // fecha incoherente para #3430
          sourceUrl: 'https://web.archive.org/web/bad/http://example.com',
          originalUrl: 'https://web.archive.org/web/bad/http://example.com',
          reproducibilityStatus: 'reproducible_wayback',
          archiveTimestamp: null,
          archiveCaptureUrl: null,
          pdfMetadata: undefined,
          premioExtraMultiset: undefined,
          modalities: {
            tradicional: [0, 5, 10, 20, 30, 44], // valor distinto para #3430
          },
        }),
        makeContrastRecord({
          drawId: 3431,
          date: '2026-11-29', // fecha no posterior a #3430
          sourceUrl: 'https://www.loteriasantafe.gov.ar/other',
          originalUrl: 'https://www.loteriasantafe.gov.ar/other',
          pdfMetadata: undefined,
          premioExtraMultiset: undefined,
          modalities: { tradicional: [1, 2, 3, 4, 5, 6] },
        }),
      ],
    };

    const res = validateContrastCorpus(badCorpus);
    expect(res.valid).toBe(false);
    const codes = res.errors.map((e) => e.code);
    expect(codes).toContain('missing_pdf_metadata');
    expect(codes).toContain('premio_extra_multiplicity_exceeded');
    expect(codes).toContain('premio_extra_self_inconsistent');
    expect(codes).toContain('duplicate_evidence_record');
    expect(codes).toContain('invalid_premio_extra_count');
    expect(codes).toContain('inconsistent_corpus_draw_date');
    expect(codes).toContain('inconsistent_corpus_draw_modality');
    expect(codes).toContain('missing_archive_metadata');
    expect(codes).toContain('non_monotonic_corpus_date');

    const unbackedPdfHashCorpus: ContrastCorpus = {
      schemaVersion: 'test',
      description: 'test',
      records: [
        makeContrastRecord({
          pdfMetadata: {
            ...makeContrastRecord().pdfMetadata!,
            binaryArtifactPath: null,
            originalPdfBinarySha256: 'c'.repeat(64),
          },
        }),
      ],
    };
    const resUnbacked = validateContrastCorpus(unbackedPdfHashCorpus);
    expect(resUnbacked.valid).toBe(false);
    expect(resUnbacked.errors.map((e) => e.code)).toContain('unbacked_binary_sha256_declaration');
  });

  it('marca el veredicto global como NO_APTO si el corpus de contraste falla validación estructural', async () => {
    const { norm } = runSyntheticAudit([...makeCompleteDrawCsv(3430, '2026-11-29')]);
    const invalidCorpus: ContrastCorpus = {
      schemaVersion: 'test',
      description: 'test',
      records: [
        makeContrastRecord({
          tier: 'fake_tier' as unknown as ContrastRecord['tier'],
        }),
      ],
    };
    const summary = await verifyContrastCorpus(norm.dataset.draws, invalidCorpus);
    const report = auditQuini6Dataset(norm, {
      sourcePath: 'synthetic.csv',
      sourceBytes: 100,
      license: 'CC BY 4.0',
      contrast: summary,
    });
    expect(report.checkCounts.contrastCorpusValidationErrors).toBeGreaterThan(0);
    expect(report.integrityClean).toBe(false);
    expect(report.verdict).toBe('NO_APTO');
  });
});

describe('Quini 6 Q0 — resolución y degradación controlada de conflictos documentales (#3399)', () => {
  const sample3399Conflict: DocumentaryConflictSpec = {
    conflictId: 'quini6-3399-revancha-errata-20260812',
    drawId: 3399,
    date: '2026-08-12',
    modality: 'revancha',
    status: 'resolved_in_content_pending_binary_pdf_sha256',
    certaintyLevel: 'medium_high_textual_extract_and_multiset_verified_binary_unhashed',
    csvNumbers: [3, 7, 22, 24, 25, 42],
    authoritativeExtractNumbers: [3, 7, 22, 24, 25, 42],
    contradictoryNoticeNumbers: [3, 7, 22, 24, 25, 33],
    premioExtraMultiset: [3, 4, 7, 8, 16, 20, 22, 23, 24, 24, 24, 25, 25, 30, 31, 36, 42, 44],
    authoritativeSource: {
      label: 'Extracto Oficial 3399',
      fileName: 'Extracto_Sorteo_Q6_3399.pdf',
      originalUrl: 'https://www.loteriasantafe.gov.ar/uploads/extractosdigitales/Extracto_Sorteo_Q6_3399.pdf',
      archiveTimestamp: '20261020103229',
      archiveCaptureUrl:
        'https://web.archive.org/web/20261020103229id_/https://www.loteriasantafe.gov.ar/uploads/extractosdigitales/Extracto_Sorteo_Q6_3399.pdf',
      pageNumber: 1,
      totalPagesObserved: 1,
      section: 'Extracto Oficial pág. 1/1',
      consultedAt: '2026-11-30',
      extractionMethod: 'pdf_text_extraction',
      signatories: ['CARRIVALE, GABRIELA'],
      originalPdfBinarySha256: null,
      binarySha256Status: 'unavailable_in_sandbox_egress_blocked',
      evidenceArtifactPath: 'research/quini6/evidence/draw-3399-official-extract.txt',
      extractedTextSha256: 'bd1f033f48c0c0c137ec25abc0c9ea85f5d51c16df0fc64113192a5e80d8811c',
    },
    contradictorySource: {
      label: 'Gacetilla errata',
      url: 'https://www.loteriasantafe.gov.ar/quini-6-sigue-haciendo-millonarios-dos-apostadores-se-llevaron-mas-de-1-481-millones/',
      publishedDate: '2026-08-13',
      consultedAt: '2026-11-30',
      erroneousValue: 33,
      expectedValue: 42,
      evidenceArtifactPath: 'research/quini6/evidence/draw-3399-official-press-errata.txt',
      extractedTextSha256: 'a57a170ce22ab7881a4b23fe6eed098f33ca93eddee1725eaecb6fe2bb86b30b',
      note: 'Errata editorial preservada.',
    },
    independentCorroborations: [],
    resolutionRationale: 'Extracto oficial + Premio Extra confirman 42.',
    openLimitation: 'Sin SHA-256 binario del PDF en sandbox.',
  };

  function makeSynthetic3399Draw() {
    const csv = [
      HEADER,
      csvRow(3399, '2026-08-12', 'Tradicional', [23, 24, 25, 30, 31, 44]),
      csvRow(3399, '2026-08-12', 'La Segunda', [4, 8, 16, 20, 24, 36]),
      csvRow(3399, '2026-08-12', 'Revancha', [3, 7, 22, 24, 25, 42]),
      csvRow(3399, '2026-08-12', 'Siempre Sale', [13, 21, 23, 26, 32, 33]),
    ].join('\n');
    return normalizeQuini6Csv(csv, 'test-sha').dataset.draws;
  }

  function makeSynthetic3399Corpus(conflictOverrides?: Partial<DocumentaryConflictSpec>): ContrastCorpus {
    return {
      schemaVersion: 'test',
      description: 'test',
      records: [
        makeContrastRecord({
          drawId: 3399,
          date: '2026-08-12',
          modalities: {
            tradicional: [23, 24, 25, 30, 31, 44],
            la_segunda: [4, 8, 16, 20, 24, 36],
            revancha: [3, 7, 22, 24, 25, 42],
            siempre_sale: [13, 21, 23, 26, 32, 33],
          },
          premioExtraMultiset: [3, 4, 7, 8, 16, 20, 22, 23, 24, 24, 24, 25, 25, 30, 31, 36, 42, 44],
        }),
      ],
      documentaryConflicts: [{ ...sample3399Conflict, ...conflictOverrides }],
    };
  }

  it('degrada automáticamente a unresolved / NO_APTO si el archivo de evidencia falta o falla el SHA-256 o Premio Extra', async () => {
    const draws = makeSynthetic3399Draw();
    const corpusMissingFile = makeSynthetic3399Corpus();

    const resultsBrokenRead = await verifyDocumentaryConflicts(draws, corpusMissingFile, {
      readEvidenceFile: async () => {
        throw new Error('ENOENT: evidencia no disponible');
      },
    });
    expect(resultsBrokenRead).toHaveLength(1);
    expect(resultsBrokenRead[0].verifiedStatus).toBe('unresolved');
    expect(resultsBrokenRead[0].certaintyLevel).toBe('low_unresolved');
    expect(resultsBrokenRead[0].verificationErrors.length).toBeGreaterThan(0);

    const corpusBadPe = makeSynthetic3399Corpus({
      premioExtraMultiset: [3, 4, 7, 8, 16, 20, 22, 23, 24, 24, 24, 25, 25, 30, 31, 36, 33, 44],
    });
    const fakeExtractBuf = Buffer.from(
      [
        '## EXTRACTO OFICIAL CONCURSO Nº 3399',
        'SORTEO REALIZADO EL 12/08/2026 A LAS 21:15 EN SANTA FE',
        '### TRADICIONAL PRIMER SORTEO',
        '23 24 25 30 31 44',
        '*El pozo se acumula para el primer premio del concurso siguiente según artículo 23º del reglamento',
        '### TRADICIONAL LA SEGUNDA DEL QUINI',
        '04 08 16 20 24 36',
        'PREMIO POR APUESTA $',
        '**03**',
        '### REVANCHA',
        '**07**',
        '**22**',
        '**24**',
        '**25**',
        '**42**',
        '*El pozo se acumula para el primer premio del concurso siguiente según artículo 23º del reglamento',
        '**13**',
        '### SIEMPRE SALE',
        '21 23 26 32 33',
      ].join('\n'),
      'utf8',
    );
    const fakePressBuf = Buffer.from(
      [
        'En Siempre Sale acertó 13 21 23 26 32 33.',
        'TRADICIONAL PRIMER SORTEO',
        '23 24 25 30 31 44',
        'REVANCHA',
        '03 07 22 24 25 33',
        'Chequeá los próximos pozos individuales estimados:',
        'Revancha: $3.950.000.000',
      ].join('\n'),
      'utf8',
    );
    corpusBadPe.documentaryConflicts![0].authoritativeSource.extractedTextSha256 = createHash('sha256')
      .update(fakeExtractBuf)
      .digest('hex');
    corpusBadPe.documentaryConflicts![0].contradictorySource.extractedTextSha256 = createHash('sha256')
      .update(fakePressBuf)
      .digest('hex');

    const resultsBadPe = await verifyDocumentaryConflicts(draws, corpusBadPe, {
      readEvidenceFile: async (rel) =>
        rel.includes('extract') ? fakeExtractBuf : fakePressBuf,
    });
    expect(resultsBadPe[0].premioExtraSupportsAuthoritativeExtract).toBe(false);
    expect(resultsBadPe[0].verifiedStatus).toBe('unresolved');
    expect(resultsBadPe[0].certaintyLevel).toBe('low_unresolved');

    const summaryBad = await verifyContrastCorpus(draws, corpusBadPe, {
      readEvidenceFile: async (rel) =>
        rel.includes('extract') ? fakeExtractBuf : fakePressBuf,
    });
    const norm = normalizeQuini6Csv(
      [
        HEADER,
        csvRow(3399, '2026-08-12', 'Tradicional', [23, 24, 25, 30, 31, 44]),
        csvRow(3399, '2026-08-12', 'La Segunda', [4, 8, 16, 20, 24, 36]),
        csvRow(3399, '2026-08-12', 'Revancha', [3, 7, 22, 24, 25, 42]),
        csvRow(3399, '2026-08-12', 'Siempre Sale', [13, 21, 23, 26, 32, 33]),
      ].join('\n'),
      'test',
    );
    const auditBad = auditQuini6Dataset(norm, {
      sourcePath: 'synthetic.csv',
      sourceBytes: 100,
      license: 'CC BY 4.0',
      contrast: summaryBad,
    });
    expect(auditBad.checkCounts.unresolvedDocumentaryConflicts).toBe(1);
    expect(auditBad.integrityClean).toBe(false);
    expect(auditBad.verdict).toBe('NO_APTO');
  });

  it('verifica la sección Revancha de forma estricta (layout PDF reordenado, Premio Extra, Siempre Sale y límites ambiguos)', async () => {
    const expectedRevancha = [3, 7, 22, 24, 25, 42];

    // 1. Sección Revancha correcta con orden visual PDF reordenado (**03** antes del título después de PREMIO POR APUESTA $)
    const validPdfLayout = [
      '### TRADICIONAL LA SEGUNDA DEL QUINI',
      '**04** **08** **16** **20** **24** **36**',
      'PREMIO POR APUESTA $',
      '**03**',
      '### REVANCHA',
      '**07** **22** **24**',
      '**1° Premio**',
      'Estímulo',
      '**25**',
      '**POZO $**',
      '**3.291.719.990,40**',
      '36.008.366,40',
      '**42**',
      '**PREMIO POR APUESTA $**',
      '**VACANTE***',
      '*El pozo se acumula para el primer premio del concurso siguiente según artículo 23º del reglamento',
      '**13**',
      '### SIEMPRE SALE',
      '21 23 26 32 33',
    ].join('\n');
    const passRes = verifySectionModalityBalls(validPdfLayout, 'revancha', expectedRevancha);
    expect(passRes.ok).toBe(true);
    expect(passRes.extractedNumbers).toEqual(expectedRevancha);

    // 2. Número esperado (42) ausente en Revancha pero presente en Premio Extra o Siempre Sale -> FAIL
    const missingInRevanchaPresentInPremioExtra = [
      '### TRADICIONAL LA SEGUNDA DEL QUINI',
      '04 08 16 20 24 36',
      '### REVANCHA',
      '03 07 22 24 25',
      '### SIEMPRE SALE',
      '13 21 23 26 32 42',
      '### PREMIO EXTRA',
      '03 04 07 08 16 20 22 23 24 24 24 25 25 30 31 36 42 44',
    ].join('\n');
    const failMissing = verifySectionModalityBalls(
      missingInRevanchaPresentInPremioExtra,
      'revancha',
      expectedRevancha,
    );
    expect(failMissing.ok).toBe(false);

    // 3. Número contradictorio (33) en otra modalidad (Siempre Sale) no satisface Revancha (ni el extracto ni el parte contradictorio)
    const contradictoryInOtroBloque = [
      '### TRADICIONAL PRIMER SORTEO',
      '23 24 25 30 31 44',
      '### REVANCHA',
      '03 07 22 24 25 42',
      '### SIEMPRE SALE',
      '13 21 23 26 32 33',
      'Chequeá los próximos pozos individuales estimados:',
    ].join('\n');
    const failContraInOther = verifySectionModalityBalls(
      contradictoryInOtroBloque,
      'revancha',
      [3, 7, 22, 24, 25, 33],
    );
    expect(failContraInOther.ok).toBe(false);

    // También debe degradar verifyDocumentaryConflicts a unresolved si 42 falta en REVANCHA aunque esté en Premio Extra
    const draws = makeSynthetic3399Draw();
    const badExtractBuf = Buffer.from(
      [
        'EXTRACTO OFICIAL CONCURSO Nº 3399',
        '### TRADICIONAL LA SEGUNDA DEL QUINI',
        '04 08 16 20 24 36',
        '### REVANCHA',
        '03 07 22 24 25 33',
        '### SIEMPRE SALE',
        '13 21 23 26 32 42',
        '### PREMIO EXTRA',
        '03 04 07 08 16 20 22 23 24 24 24 25 25 30 31 36 42 44',
        'CARRIVALE, GABRIELA',
      ].join('\n'),
      'utf8',
    );
    const okPressBuf = Buffer.from(
      [
        'TRADICIONAL PRIMER SORTEO',
        '23 24 25 30 31 44',
        'REVANCHA',
        '03 07 22 24 25 33',
        'Chequeá los próximos pozos individuales estimados:',
      ].join('\n'),
      'utf8',
    );
    const corpusSectionFail = makeSynthetic3399Corpus();
    corpusSectionFail.documentaryConflicts![0].authoritativeSource.extractedTextSha256 = createHash(
      'sha256',
    )
      .update(badExtractBuf)
      .digest('hex');
    corpusSectionFail.documentaryConflicts![0].contradictorySource.extractedTextSha256 = createHash(
      'sha256',
    )
      .update(okPressBuf)
      .digest('hex');
    const secConflictRes = await verifyDocumentaryConflicts(draws, corpusSectionFail, {
      readEvidenceFile: async (rel) => (rel.includes('extract') ? badExtractBuf : okPressBuf),
    });
    expect(secConflictRes[0].authoritativeSectionVerified).toBe(false);
    expect(secConflictRes[0].verifiedStatus).toBe('unresolved');
    expect(secConflictRes[0].certaintyLevel).toBe('low_unresolved');

    // 4. Límites de sección faltantes o ambiguos no deben producir un resultado verificado
    const missingHeading = [
      '### TRADICIONAL LA SEGUNDA DEL QUINI',
      '04 08 16 20 24 36',
      '03 07 22 24 25 42',
      '### SIEMPRE SALE',
      '13 21 23 26 32 33',
    ].join('\n');
    expect(verifySectionModalityBalls(missingHeading, 'revancha', expectedRevancha).ok).toBe(false);

    const duplicateHeading = [
      '### REVANCHA',
      '03 07 22 24 25 42',
      '### REVANCHA',
      '03 07 22 24 25 33',
      '### SIEMPRE SALE',
      '13 21 23 26 32 33',
    ].join('\n');
    expect(verifySectionModalityBalls(duplicateHeading, 'revancha', expectedRevancha).ok).toBe(false);

    const unboundedEnd = [
      '### TRADICIONAL LA SEGUNDA DEL QUINI',
      '04 08 16 20 24 36',
      '### REVANCHA',
      '03 07 22 24 25 42',
    ].join('\n');
    expect(verifySectionModalityBalls(unboundedEnd, 'revancha', expectedRevancha).ok).toBe(false);

    const spilledNextSection = [
      '### REVANCHA',
      '03 07 22 24 25 42',
      '13 21 23 26 32 33',
      '### PREMIO EXTRA',
    ].join('\n');
    expect(verifySectionModalityBalls(spilledNextSection, 'revancha', expectedRevancha).ok).toBe(
      false,
    );
  });

  it('impide falsa verificación criptográfica: exige bytes reales preservados, rechaza hashes fabricados/vacíos y nunca declara PKCS#7 sin validación', async () => {
    const draws = makeSynthetic3399Draw();
    const fakeExtractBuf = Buffer.from(
      [
        '## EXTRACTO OFICIAL CONCURSO Nº 3399',
        '### TRADICIONAL LA SEGUNDA DEL QUINI',
        '04 08 16 20 24 36',
        'PREMIO POR APUESTA $',
        '**03**',
        '### REVANCHA',
        '07 22 24 25 42',
        '*El pozo se acumula para el primer premio del concurso siguiente según artículo 23º del reglamento',
        '**13**',
        '### SIEMPRE SALE',
        '21 23 26 32 33',
        'CARRIVALE, GABRIELA',
      ].join('\n'),
      'utf8',
    );
    const fakePressBuf = Buffer.from(
      [
        'TRADICIONAL PRIMER SORTEO',
        '23 24 25 30 31 44',
        'REVANCHA',
        '03 07 22 24 25 33',
        'Chequeá los próximos pozos individuales estimados:',
      ].join('\n'),
      'utf8',
    );
    const extractHash = createHash('sha256').update(fakeExtractBuf).digest('hex');
    const pressHash = createHash('sha256').update(fakePressBuf).digest('hex');

    // A. SHA-256 fabricado (no nulo) sin artefacto binario preservado NO puede conceder confianza alta
    const fabricatedHashCorpus = makeSynthetic3399Corpus();
    fabricatedHashCorpus.documentaryConflicts![0].authoritativeSource.originalPdfBinarySha256 =
      'b'.repeat(64);
    fabricatedHashCorpus.documentaryConflicts![0].authoritativeSource.binaryArtifactPath = null;
    fabricatedHashCorpus.documentaryConflicts![0].authoritativeSource.extractedTextSha256 =
      extractHash;
    fabricatedHashCorpus.documentaryConflicts![0].contradictorySource.extractedTextSha256 =
      pressHash;

    const resFabricated = await verifyDocumentaryConflicts(draws, fabricatedHashCorpus, {
      readEvidenceFile: async (rel) => (rel.includes('extract') ? fakeExtractBuf : fakePressBuf),
    });
    expect(resFabricated[0].binaryArtifactAvailable).toBe(false);
    expect(resFabricated[0].binaryHashVerified).toBe(false);
    expect(resFabricated[0].signatureVerified).toBe(false);
    expect(resFabricated[0].verifiedStatus).toBe('resolved_in_content_pending_binary_pdf_sha256');
    expect(resFabricated[0].certaintyLevel).toBe(
      'medium_high_textual_extract_and_multiset_verified_binary_unhashed',
    );
    expect(resFabricated[0].verificationWarnings.length).toBeGreaterThan(0);
    expect(validateContrastCorpus(fabricatedHashCorpus).errors.map((e) => e.code)).toContain(
      'unbacked_binary_sha256_declaration',
    );

    // B. Bytes binarios faltantes (archivo inexistente o vacío de 0 bytes) NO pueden conceder confianza alta
    const missingBytesCorpus = makeSynthetic3399Corpus();
    missingBytesCorpus.documentaryConflicts![0].authoritativeSource.binaryArtifactPath =
      'research/quini6/evidence/draw-3399-missing.pdf';
    missingBytesCorpus.documentaryConflicts![0].authoritativeSource.originalPdfBinarySha256 =
      'b'.repeat(64);
    missingBytesCorpus.documentaryConflicts![0].authoritativeSource.extractedTextSha256 =
      extractHash;
    missingBytesCorpus.documentaryConflicts![0].contradictorySource.extractedTextSha256 = pressHash;

    const resEmptyBytes = await verifyDocumentaryConflicts(draws, missingBytesCorpus, {
      readEvidenceFile: async (rel) => {
        if (rel.endsWith('.pdf')) return Buffer.alloc(0);
        return rel.includes('extract') ? fakeExtractBuf : fakePressBuf;
      },
    });
    expect(resEmptyBytes[0].binaryArtifactAvailable).toBe(false);
    expect(resEmptyBytes[0].binaryHashVerified).toBe(false);
    expect(resEmptyBytes[0].verifiedStatus).toBe('resolved_in_content_pending_binary_pdf_sha256');
    expect(resEmptyBytes[0].certaintyLevel).toBe(
      'medium_high_textual_extract_and_multiset_verified_binary_unhashed',
    );

    const resEnoentBytes = await verifyDocumentaryConflicts(draws, missingBytesCorpus, {
      readEvidenceFile: async (rel) => {
        if (rel.endsWith('.pdf')) throw new Error('ENOENT: missing pdf bytes');
        return rel.includes('extract') ? fakeExtractBuf : fakePressBuf;
      },
    });
    expect(resEnoentBytes[0].binaryArtifactAvailable).toBe(false);
    expect(resEnoentBytes[0].binaryHashVerified).toBe(false);
    expect(resEnoentBytes[0].verifiedStatus).toBe('resolved_in_content_pending_binary_pdf_sha256');

    // C. Artefacto binario real con SHA-256 coincidente pasa la verificación de hash sin reclamar PKCS#7
    const realPdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Title (Extracto 3399) >>\n%%EOF\n');
    const realPdfSha256 = createHash('sha256').update(realPdfBytes).digest('hex');
    const realBinaryCorpus = makeSynthetic3399Corpus();
    realBinaryCorpus.documentaryConflicts![0].authoritativeSource.binaryArtifactPath =
      'research/quini6/evidence/Extracto_Sorteo_Q6_3399.pdf';
    realBinaryCorpus.documentaryConflicts![0].authoritativeSource.originalPdfBinarySha256 =
      realPdfSha256;
    realBinaryCorpus.documentaryConflicts![0].authoritativeSource.extractedTextSha256 = extractHash;
    realBinaryCorpus.documentaryConflicts![0].contradictorySource.extractedTextSha256 = pressHash;

    const resRealBinary = await verifyDocumentaryConflicts(draws, realBinaryCorpus, {
      readEvidenceFile: async (rel) => {
        if (rel.endsWith('.pdf')) return realPdfBytes;
        return rel.includes('extract') ? fakeExtractBuf : fakePressBuf;
      },
    });
    expect(resRealBinary[0].binaryArtifactAvailable).toBe(true);
    expect(resRealBinary[0].binaryHashVerified).toBe(true);
    expect(resRealBinary[0].binarySha256Observed).toBe(realPdfSha256);
    expect(resRealBinary[0].signatureVerified).toBe(false);
    expect(resRealBinary[0].signatureVerificationStatus).toBe('not_implemented_in_q0');
    expect(resRealBinary[0].verifiedStatus).toBe(
      'resolved_with_verified_binary_sha256_signature_unverified',
    );
    expect(resRealBinary[0].certaintyLevel).toBe('high_binary_hash_verified_signature_unverified');

    // D. Discrepancia de hash SHA-256 binario contra los bytes reales DEBE FALLAR (unresolved / NO_APTO)
    const mismatchCorpus = makeSynthetic3399Corpus();
    mismatchCorpus.documentaryConflicts![0].authoritativeSource.binaryArtifactPath =
      'research/quini6/evidence/Extracto_Sorteo_Q6_3399.pdf';
    mismatchCorpus.documentaryConflicts![0].authoritativeSource.originalPdfBinarySha256 =
      'f'.repeat(64);
    mismatchCorpus.documentaryConflicts![0].authoritativeSource.extractedTextSha256 = extractHash;
    mismatchCorpus.documentaryConflicts![0].contradictorySource.extractedTextSha256 = pressHash;

    const resMismatch = await verifyDocumentaryConflicts(draws, mismatchCorpus, {
      readEvidenceFile: async (rel) => {
        if (rel.endsWith('.pdf')) return realPdfBytes;
        return rel.includes('extract') ? fakeExtractBuf : fakePressBuf;
      },
    });
    expect(resMismatch[0].binaryArtifactAvailable).toBe(true);
    expect(resMismatch[0].binaryHashVerified).toBe(false);
    expect(resMismatch[0].binarySha256Observed).toBe(realPdfSha256);
    expect(resMismatch[0].verifiedStatus).toBe('unresolved');
    expect(resMismatch[0].certaintyLevel).toBe('low_unresolved');
    expect(resMismatch[0].verificationErrors.length).toBeGreaterThan(0);

    const summaryMismatch = await verifyContrastCorpus(draws, mismatchCorpus, {
      readEvidenceFile: async (rel) => {
        if (rel.endsWith('.pdf')) return realPdfBytes;
        return rel.includes('extract') ? fakeExtractBuf : fakePressBuf;
      },
    });
    const auditMismatch = auditQuini6Dataset(
      normalizeQuini6Csv(
        [
          HEADER,
          csvRow(3399, '2026-08-12', 'Tradicional', [23, 24, 25, 30, 31, 44]),
          csvRow(3399, '2026-08-12', 'La Segunda', [4, 8, 16, 20, 24, 36]),
          csvRow(3399, '2026-08-12', 'Revancha', [3, 7, 22, 24, 25, 42]),
          csvRow(3399, '2026-08-12', 'Siempre Sale', [13, 21, 23, 26, 32, 33]),
        ].join('\n'),
        'test',
      ),
      {
        sourcePath: 'synthetic.csv',
        sourceBytes: 100,
        license: 'CC BY 4.0',
        contrast: summaryMismatch,
      },
    );
    expect(auditMismatch.checkCounts.unresolvedDocumentaryConflicts).toBe(1);
    expect(auditMismatch.verdict).toBe('NO_APTO');
  });
});

describe('Quini 6 Q0 — regresión offline completa del corpus real', () => {
  it('audita el dataset histórico real (#1748–#3430), paridad upstream, corpus endurecido y caso #3399', async () => {
    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
    const csvBuffer = await readFile(path.join(repoRoot, 'research/quini6/raw/quini6.csv'));
    const manifest = JSON.parse(
      await readFile(path.join(repoRoot, 'research/quini6/manifest.json'), 'utf8'),
    ) as {
      rawArtifact: { bytes: number; lines: number; sha256: string };
      upstreamParity: UpstreamParitySpec;
      evidenceArtifacts: Array<{ id: string; path: string; sha256: string; bytes: number }>;
    };
    const contrastBuffer = await readFile(
      path.join(repoRoot, 'research/quini6/contrast/contrast-corpus.json'),
    );
    const contrastSha256 = createHash('sha256').update(contrastBuffer).digest('hex');
    const contrastCorpus = JSON.parse(contrastBuffer.toString('utf8')) as ContrastCorpus;

    const actualSha256 = createHash('sha256').update(csvBuffer).digest('hex');
    expect(csvBuffer.byteLength).toBe(manifest.rawArtifact.bytes);
    expect(actualSha256).toBe(manifest.rawArtifact.sha256);

    for (const artifact of manifest.evidenceArtifacts) {
      const buf = await readFile(path.join(repoRoot, artifact.path));
      expect(buf.byteLength).toBe(artifact.bytes);
      expect(createHash('sha256').update(buf).digest('hex')).toBe(artifact.sha256);
    }

    const norm = normalizeQuini6Csv(csvBuffer.toString('utf8'), actualSha256);
    const contrastSummary = await verifyContrastCorpus(norm.dataset.draws, contrastCorpus, {
      repoRoot,
      corpusSha256: contrastSha256,
    });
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
    expect(report.checkCounts.contrastCorpusValidationErrors).toBe(0);
    expect(report.checkCounts.corpusVsDatasetMismatches).toBe(0);
    expect(report.checkCounts.unresolvedDocumentaryConflicts).toBe(0);
    expect(report.upstreamParity.passed).toBe(true);

    expect(contrastSummary.offlineStaticCorpusComparisonOnly).toBe(true);
    expect(contrastSummary.liveExternalHttpFetchesDuringRun).toBe(0);
    expect(contrastSummary.corpusValidation.valid).toBe(true);
    expect(contrastSummary.corpusValidation.errors).toEqual([]);
    expect(contrastSummary.totalRecordsChecked).toBe(91);
    expect(contrastSummary.uniqueDrawsVerified).toBe(89);
    expect(contrastSummary.yearsCovered).toHaveLength(17);
    expect(contrastSummary.byTier.official_primary.recordsChecked).toBe(49);
    expect(contrastSummary.byTier.official_partial.recordsChecked).toBe(5);
    expect(contrastSummary.byTier.secondary_archive.recordsChecked).toBe(37);
    expect(contrastSummary.totalModalityComparisons).toBe(348);
    expect(contrastSummary.totalPremioExtraMultisetsChecked).toBe(42);
    expect(contrastSummary.corpusVsDatasetMismatchesCount).toBe(0);
    expect(contrastSummary.mismatches).toEqual([]);

    expect(contrastSummary.reproducibilitySummary).toEqual({
      reproducible_wayback: 34,
      reproducible_live_pdf_text_only_binary_unhashed: 18,
      reproducible_live_html: 37,
      non_reproducible_origin_unreachable: 2,
    });
    expect(contrastSummary.corpusValidation.waybackCapturesDocumented).toBe(35);
    expect(contrastSummary.corpusValidation.pdfRecordsDocumented).toBe(18);
    expect(contrastSummary.corpusValidation.pdfRecordsWithBinarySha256).toBe(0);
    expect(contrastSummary.corpusValidation.recordsWithPreservedLocalTextHash).toBe(1);

    expect(contrastSummary.documentaryConflicts).toHaveLength(1);
    const conflict3399 = contrastSummary.documentaryConflicts[0];
    expect(conflict3399.drawId).toBe(3399);
    expect(conflict3399.verifiedStatus).toBe('resolved_in_content_pending_binary_pdf_sha256');
    expect(conflict3399.premioExtraSupportsAuthoritativeExtract).toBe(true);
    expect(conflict3399.authoritativeTextVerified).toBe(true);
    expect(conflict3399.authoritativeSectionVerified).toBe(true);
    expect(conflict3399.authoritativeSectionNumbersObserved).toEqual([3, 7, 22, 24, 25, 42]);
    expect(conflict3399.contradictoryNoticeVerified).toBe(true);
    expect(conflict3399.contradictorySectionVerified).toBe(true);
    expect(conflict3399.contradictorySectionNumbersObserved).toEqual([3, 7, 22, 24, 25, 33]);
    expect(conflict3399.binaryArtifactAvailable).toBe(false);
    expect(conflict3399.binaryHashVerified).toBe(false);
    expect(conflict3399.signatureVerified).toBe(false);
    expect(conflict3399.signatureVerificationStatus).toBe('not_implemented_in_q0');
    expect(conflict3399.originalPdfBinarySha256).toBeNull();
    expect(conflict3399.verificationErrors).toEqual([]);

    const md = renderQ0AuditMarkdown(report, contrastCorpus);
    expect(md).toContain('APTO CON OBSERVACIONES METODOLÓGICAS DOCUMENTADAS');
    expect(md).toContain('corpus-vs-dataset mismatches');
    expect(md).toContain('liveExternalHttpFetchesDuringRun = 0');
    expect(md).toContain('resolved_in_content_pending_binary_pdf_sha256');
    expect(md).toContain('non_reproducible_origin_unreachable');
    expect(md).toContain('Extracto_Sorteo_Q6_3399.pdf');
    expect(md).toContain('bd1f033f48c0c0c137ec25abc0c9ea85f5d51c16df0fc64113192a5e80d8811c');
    expect(md).toContain('1,683');
  });
});
