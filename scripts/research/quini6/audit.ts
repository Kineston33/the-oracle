import { formatQuini6Ball } from './normalizer.ts';
import type { NormalizationResult } from './normalizer.ts';
import {
  QUINI6_BALL_MAX,
  QUINI6_BALL_MIN,
  QUINI6_CANONICAL_MODALITIES,
  QUINI6_SCHEMA_VERSION,
} from './types.ts';
import type {
  AuditCheckCounts,
  AuditFinding,
  BallFrequencyEntry,
  CanonicalModality,
  ContrastSummary,
  ParityCheckReport,
  Q0AuditReport,
  Q0Verdict,
  UpstreamParitySpec,
  YearlySummary,
} from './types.ts';

function daysBetweenIso(prevDate: string, nextDate: string): number {
  const [py, pm, pd] = prevDate.split('-').map(Number);
  const [ny, nm, nd] = nextDate.split('-').map(Number);
  const prevMs = Date.UTC(py, pm - 1, pd);
  const nextMs = Date.UTC(ny, nm - 1, nd);
  return Math.round((nextMs - prevMs) / 86_400_000);
}

export interface AuditOptions {
  sourcePath: string;
  sourceBytes: number;
  license: string;
  generatedAt?: string;
  upstreamParity?: UpstreamParitySpec;
  contrast?: ContrastSummary | null;
}

export function auditQuini6Dataset(
  norm: NormalizationResult,
  options: AuditOptions,
): Q0AuditReport {
  const findings: AuditFinding[] = [...norm.findings];
  const draws = norm.dataset.draws;

  let missingDrawIdsTotal = 0;
  let drawIdGaps = 0;
  let nonMonotonicDrawDates = 0;
  let unexpectedWeekdays = 0;
  let multiDayScheduleGaps = 0;

  for (let i = 0; i < draws.length; i += 1) {
    const cur = draws[i];
    if (cur.dayOfWeek !== 0 && cur.dayOfWeek !== 3) {
      unexpectedWeekdays += 1;
      findings.push({
        code: 'unexpected_weekday',
        severity: 'info',
        drawId: cur.drawId,
        message: `Sorteo #${cur.drawId} (${cur.date}) se realizó en día ${cur.dayNameEs} fuera del calendario estándar mié/dom (reprogramación por feriado o contingencia).`,
        details: { date: cur.date, dayOfWeek: cur.dayOfWeek, dayNameEs: cur.dayNameEs },
      });
    }

    if (i > 0) {
      const prev = draws[i - 1];
      if (cur.drawId - prev.drawId > 1) {
        drawIdGaps += 1;
        const missingIds: number[] = [];
        const span = cur.drawId - prev.drawId - 1;
        missingDrawIdsTotal += span;
        for (let m = prev.drawId + 1; m < cur.drawId && missingIds.length < 100; m += 1) {
          missingIds.push(m);
        }
        findings.push({
          code: 'draw_id_gap',
          severity: 'warning',
          drawId: cur.drawId,
          message: `Salto de numeración de concurso entre #${prev.drawId} (${prev.date}) y #${cur.drawId} (${cur.date}): faltan ${span} concurso(s).`,
          details: {
            afterDrawId: prev.drawId,
            beforeDrawId: cur.drawId,
            missingCount: span,
            missingIds,
          },
        });
      }

      if (cur.date <= prev.date) {
        nonMonotonicDrawDates += 1;
        findings.push({
          code: 'non_monotonic_draw_date',
          severity: 'error',
          drawId: cur.drawId,
          message: `Orden temporal inconsistente: sorteo #${cur.drawId} (${cur.date}) no es posterior al sorteo #${prev.drawId} (${prev.date}).`,
          details: { prevDrawId: prev.drawId, prevDate: prev.date, curDrawId: cur.drawId, curDate: cur.date },
        });
      }

      const deltaDays = daysBetweenIso(prev.date, cur.date);
      if (deltaDays > 5) {
        multiDayScheduleGaps += 1;
        findings.push({
          code: 'multi_day_schedule_gap',
          severity: 'info',
          drawId: cur.drawId,
          message: `Intervalo calendario extendido de ${deltaDays} días entre #${prev.drawId} (${prev.date}) y #${cur.drawId} (${cur.date}) sin pérdida de numeración consecutiva.`,
          details: { prevDrawId: prev.drawId, prevDate: prev.date, curDrawId: cur.drawId, curDate: cur.date, deltaDays },
        });
      }
    }
  }

  const weekdayDistribution: Record<string, number> = {};
  const yearlyBuckets = new Map<number, YearlySummary>();
  const freqCounts: Record<CanonicalModality, number[]> = {
    tradicional: new Array<number>(QUINI6_BALL_MAX + 1).fill(0),
    la_segunda: new Array<number>(QUINI6_BALL_MAX + 1).fill(0),
    revancha: new Array<number>(QUINI6_BALL_MAX + 1).fill(0),
    siempre_sale: new Array<number>(QUINI6_BALL_MAX + 1).fill(0),
  };

  let totalBallSlots = 0;
  let zeroBallCount = 0;
  let fortyFiveBallCount = 0;
  let observedMinBall: number | null = null;
  let observedMaxBall: number | null = null;

  for (const draw of draws) {
    weekdayDistribution[draw.dayNameEs] = (weekdayDistribution[draw.dayNameEs] ?? 0) + 1;

    const existingYear = yearlyBuckets.get(draw.year);
    if (!existingYear) {
      yearlyBuckets.set(draw.year, {
        year: draw.year,
        drawCount: 1,
        minDrawId: draw.drawId,
        maxDrawId: draw.drawId,
        firstDate: draw.date,
        lastDate: draw.date,
      });
    } else {
      existingYear.drawCount += 1;
      if (draw.drawId < existingYear.minDrawId) existingYear.minDrawId = draw.drawId;
      if (draw.drawId > existingYear.maxDrawId) existingYear.maxDrawId = draw.drawId;
      if (draw.date < existingYear.firstDate) existingYear.firstDate = draw.date;
      if (draw.date > existingYear.lastDate) existingYear.lastDate = draw.date;
    }

    for (const mod of QUINI6_CANONICAL_MODALITIES) {
      for (const ball of draw.modalities[mod].numbers) {
        totalBallSlots += 1;
        freqCounts[mod][ball] += 1;
        if (ball === QUINI6_BALL_MIN) zeroBallCount += 1;
        if (ball === QUINI6_BALL_MAX) fortyFiveBallCount += 1;
        if (observedMinBall === null || ball < observedMinBall) observedMinBall = ball;
        if (observedMaxBall === null || ball > observedMaxBall) observedMaxBall = ball;
      }
    }
  }

  const yearlySummary = [...yearlyBuckets.values()].sort((a, b) => a.year - b.year);

  const frequenciesByModality = {} as Record<CanonicalModality, BallFrequencyEntry[]>;
  const top10ByModality = {} as Record<CanonicalModality, BallFrequencyEntry[]>;
  for (const mod of QUINI6_CANONICAL_MODALITIES) {
    const entries: BallFrequencyEntry[] = [];
    for (let ball = QUINI6_BALL_MIN; ball <= QUINI6_BALL_MAX; ball += 1) {
      entries.push({
        ball,
        formatted: formatQuini6Ball(ball),
        count: freqCounts[mod][ball],
      });
    }
    frequenciesByModality[mod] = entries;
    top10ByModality[mod] = [...entries]
      .sort((a, b) => b.count - a.count || a.ball - b.ball)
      .slice(0, 10);
  }

  const countByCode = (code: AuditFinding['code']): number =>
    findings.filter((f) => f.code === code).length;

  const contrastCorpusValidationErrors = options.contrast
    ? options.contrast.corpusValidation.errors.length
    : 0;
  const corpusVsDatasetMismatches = options.contrast
    ? options.contrast.corpusVsDatasetMismatchesCount
    : 0;
  const unresolvedDocumentaryConflicts = options.contrast
    ? options.contrast.documentaryConflicts.filter((c) => c.verifiedStatus === 'unresolved').length
    : 0;

  const checkCounts: AuditCheckCounts = {
    malformedCsvRows: countByCode('malformed_csv_row'),
    invalidDrawIds: countByCode('invalid_draw_id'),
    invalidDates: countByCode('invalid_date'),
    unknownModalities: countByCode('unknown_modality'),
    excludedModalityRowsIgnored: countByCode('excluded_modality_ignored'),
    wrongBallCounts: countByCode('wrong_ball_count'),
    outOfRangeNumbers: countByCode('out_of_range_number'),
    duplicateNumbers: countByCode('duplicate_number'),
    unsortedModalityRows: countByCode('unsorted_numbers'),
    duplicateModalities: countByCode('duplicate_modality'),
    duplicateRecords: countByCode('duplicate_record'),
    incompleteDraws: countByCode('incomplete_draw'),
    inconsistentDates: countByCode('inconsistent_date'),
    nonMonotonicDrawDates,
    drawIdGaps,
    missingDrawIdsTotal,
    unexpectedWeekdays,
    multiDayScheduleGaps,
    contrastCorpusValidationErrors,
    corpusVsDatasetMismatches,
    unresolvedDocumentaryConflicts,
  };

  let upstreamParity: ParityCheckReport = {
    checked: false,
    totalDrawsMatches: false,
    drawIdSpanMatches: false,
    dateSpanMatches: false,
    yearlyMismatches: [],
    top10Mismatches: [],
    passed: false,
  };

  if (options.upstreamParity) {
    const parity = options.upstreamParity;
    const totalDrawsMatches = norm.dataset.totalDraws === parity.expectedTotalDraws;
    const drawIdSpanMatches =
      norm.dataset.drawIdSpan.min === parity.expectedMinDrawId &&
      norm.dataset.drawIdSpan.max === parity.expectedMaxDrawId;
    const dateSpanMatches =
      norm.dataset.dateSpan.min === parity.expectedDateMin &&
      norm.dataset.dateSpan.max === parity.expectedDateMax;

    const yearlyMap = new Map<number, YearlySummary>(yearlySummary.map((y) => [y.year, y]));
    const yearlyMismatches: ParityCheckReport['yearlyMismatches'] = [];
    for (const refYear of parity.yearlyBreakdown) {
      const actual = yearlyMap.get(refYear.year) ?? null;
      if (
        !actual ||
        actual.drawCount !== refYear.drawCount ||
        actual.minDrawId !== refYear.minDrawId ||
        actual.maxDrawId !== refYear.maxDrawId
      ) {
        yearlyMismatches.push({ year: refYear.year, expected: refYear, actual });
      }
    }

    const top10Mismatches: ParityCheckReport['top10Mismatches'] = [];
    for (const mod of QUINI6_CANONICAL_MODALITIES) {
      const expectedTop = parity.top10ByModality[mod];
      const actualTop = top10ByModality[mod];
      for (let i = 0; i < expectedTop.length; i += 1) {
        const exp = expectedTop[i];
        const act = actualTop[i];
        if (!act || act.ball !== exp.ball || act.count !== exp.count) {
          top10Mismatches.push({
            modality: mod,
            rank: i + 1,
            expected: exp,
            actual: act ? { ball: act.ball, count: act.count } : { ball: -1, count: -1 },
          });
        }
      }
    }

    const passed =
      totalDrawsMatches &&
      drawIdSpanMatches &&
      dateSpanMatches &&
      yearlyMismatches.length === 0 &&
      top10Mismatches.length === 0;

    upstreamParity = {
      checked: true,
      totalDrawsMatches,
      drawIdSpanMatches,
      dateSpanMatches,
      yearlyMismatches,
      top10Mismatches,
      passed,
    };
  }

  const fatalErrorCount = findings.filter((f) => f.severity === 'error').length;
  const warningCount = findings.filter((f) => f.severity === 'warning').length;
  const infoCount = findings.filter((f) => f.severity === 'info').length;
  const parityFailed = upstreamParity.checked && !upstreamParity.passed;

  const integrityClean =
    fatalErrorCount === 0 &&
    contrastCorpusValidationErrors === 0 &&
    corpusVsDatasetMismatches === 0 &&
    unresolvedDocumentaryConflicts === 0 &&
    !parityFailed &&
    norm.dataset.totalDraws > 0;

  const hasOpenReproducibilityCaveats = Boolean(
    options.contrast &&
      (options.contrast.corpusValidation.nonReproducibleRecords > 0 ||
        options.contrast.corpusValidation.pdfRecordsDocumented >
          options.contrast.corpusValidation.pdfRecordsWithBinarySha256 ||
        options.contrast.documentaryConflicts.some(
          (c) =>
            c.verifiedStatus === 'resolved_in_content_pending_binary_pdf_sha256' ||
            !c.signatureVerified,
        )),
  );

  let verdict: Q0Verdict = 'NO_APTO';
  if (integrityClean) {
    const hasObservations =
      drawIdGaps > 0 ||
      unexpectedWeekdays > 0 ||
      multiDayScheduleGaps > 0 ||
      warningCount > 0 ||
      norm.dataset.drawIdSpan.min > 1 ||
      hasOpenReproducibilityCaveats;
    verdict = hasObservations ? 'APTO_CON_OBSERVACIONES' : 'APTO';
  }

  return {
    schemaVersion: QUINI6_SCHEMA_VERSION,
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    source: {
      path: options.sourcePath,
      bytes: options.sourceBytes,
      lines: norm.totalLines,
      sha256: norm.dataset.sourceSha256,
      license: options.license,
    },
    verdict,
    integrityClean,
    summary: {
      rawRowsParsed: norm.rawRowsParsed,
      canonicalModalityRows: norm.canonicalModalityRows,
      excludedModalityRowsIgnored: norm.excludedModalityRowsIgnored,
      normalizedDraws: norm.dataset.totalDraws,
      drawIdSpan: norm.dataset.totalDraws > 0 ? norm.dataset.drawIdSpan : null,
      dateSpan: norm.dataset.totalDraws > 0 ? norm.dataset.dateSpan : null,
      totalBallSlots,
      zeroBallCount,
      fortyFiveBallCount,
      observedMinBall,
      observedMaxBall,
      weekdayDistribution,
    },
    checkCounts,
    fatalErrorCount,
    warningCount,
    infoCount,
    findings,
    yearlySummary,
    frequenciesByModality,
    top10ByModality,
    upstreamParity,
    contrast: options.contrast ?? null,
  };
}
