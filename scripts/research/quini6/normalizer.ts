import { parseQuini6Csv, parseStrictInt } from './csv-parser.ts';
import {
  QUINI6_BALL_MAX,
  QUINI6_BALL_MIN,
  QUINI6_BALLS_PER_MODALITY,
  QUINI6_CANONICAL_MODALITIES,
  QUINI6_EXCLUDED_MODALITIES,
  QUINI6_SCHEMA_VERSION,
  classifyModalityName,
} from './types.ts';
import type {
  AuditFinding,
  CanonicalModality,
  NormalizedDataset,
  NormalizedDraw,
  NormalizedModalityDraw,
} from './types.ts';

const DAY_NAMES_ES = [
  'domingo',
  'lunes',
  'martes',
  'miércoles',
  'jueves',
  'viernes',
  'sábado',
] as const;

export function formatQuini6Ball(ball: number): string {
  return String(ball).padStart(2, '0');
}

export function isValidIsoCalendarDate(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return false;
  }
  const [yStr, mStr, dStr] = dateStr.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  if (m < 1 || m > 12 || d < 1 || d > 31) {
    return false;
  }
  const utc = new Date(Date.UTC(y, m - 1, d));
  return utc.getUTCFullYear() === y && utc.getUTCMonth() === m - 1 && utc.getUTCDate() === d;
}

export function getUtcDayOfWeek(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function getDayNameEs(dayOfWeek: number): string {
  return DAY_NAMES_ES[dayOfWeek] ?? 'desconocido';
}

interface PendingModalityEntry {
  rowNumber: number;
  date: string;
  numbers: number[];
  formatted: string[];
  signature: string;
}

interface PendingDrawBucket {
  drawId: number;
  datesObserved: Set<string>;
  firstDate: string;
  entriesByModality: Map<CanonicalModality, PendingModalityEntry[]>;
}

export interface NormalizationResult {
  dataset: NormalizedDataset;
  findings: AuditFinding[];
  rawRowsParsed: number;
  canonicalModalityRows: number;
  excludedModalityRowsIgnored: number;
  totalLines: number;
}

export function normalizeQuini6Csv(csvText: string, sourceSha256: string): NormalizationResult {
  const parsed = parseQuini6Csv(csvText);
  const findings: AuditFinding[] = [...parsed.findings];

  const buckets = new Map<number, PendingDrawBucket>();
  let excludedModalityRowsIgnored = 0;
  let canonicalModalityRows = 0;

  for (const row of parsed.rows) {
    const drawId = parseStrictInt(row.drawIdRaw);
    if (drawId === null || drawId <= 0) {
      findings.push({
        code: 'invalid_draw_id',
        severity: 'error',
        rowNumber: row.rowNumber,
        message: `Fila ${row.rowNumber}: identificador de sorteo inválido '${row.drawIdRaw}'.`,
      });
      continue;
    }

    const date = row.dateRaw.trim();
    if (!isValidIsoCalendarDate(date)) {
      findings.push({
        code: 'invalid_date',
        severity: 'error',
        drawId,
        rowNumber: row.rowNumber,
        message: `Sorteo #${drawId} fila ${row.rowNumber}: fecha calendario inválida '${row.dateRaw}'.`,
      });
      continue;
    }

    const modalityClass = classifyModalityName(row.modalityRaw);
    if (modalityClass.kind === 'excluded') {
      excludedModalityRowsIgnored += 1;
      findings.push({
        code: 'excluded_modality_ignored',
        severity: 'info',
        drawId,
        modality: row.modalityRaw.trim(),
        rowNumber: row.rowNumber,
        message: `Sorteo #${drawId}: modalidad derivada '${row.modalityRaw.trim()}' (${modalityClass.slug}) excluida explícitamente de los sorteos base.`,
      });
      continue;
    }

    if (modalityClass.kind === 'unknown') {
      findings.push({
        code: 'unknown_modality',
        severity: 'error',
        drawId,
        modality: row.modalityRaw.trim(),
        rowNumber: row.rowNumber,
        message: `Sorteo #${drawId} fila ${row.rowNumber}: modalidad desconocida '${row.modalityRaw}'.`,
      });
      continue;
    }

    canonicalModalityRows += 1;
    const modality = modalityClass.canonical;

    if (row.numbersRaw.length !== QUINI6_BALLS_PER_MODALITY) {
      findings.push({
        code: 'wrong_ball_count',
        severity: 'error',
        drawId,
        modality,
        rowNumber: row.rowNumber,
        message: `Sorteo #${drawId} (${modality}) fila ${row.rowNumber}: se esperaban ${QUINI6_BALLS_PER_MODALITY} bolillas y llegaron ${row.numbersRaw.length}.`,
        details: { expected: QUINI6_BALLS_PER_MODALITY, actual: row.numbersRaw.length },
      });
      continue;
    }

    const parsedNums: number[] = [];
    let hasRangeOrParseError = false;
    for (let i = 0; i < row.numbersRaw.length; i += 1) {
      const token = row.numbersRaw[i];
      const num = parseStrictInt(token);
      if (num === null || num < QUINI6_BALL_MIN || num > QUINI6_BALL_MAX) {
        findings.push({
          code: 'out_of_range_number',
          severity: 'error',
          drawId,
          modality,
          rowNumber: row.rowNumber,
          message: `Sorteo #${drawId} (${modality}) columna numero${i + 1}: valor fuera de rango [${QUINI6_BALL_MIN}, ${QUINI6_BALL_MAX}] o no entero ('${token}').`,
          details: { columnIndex: i + 1, rawValue: token },
        });
        hasRangeOrParseError = true;
      } else {
        parsedNums.push(num);
      }
    }

    if (hasRangeOrParseError) {
      continue;
    }

    const uniqueSet = new Set(parsedNums);
    if (uniqueSet.size !== QUINI6_BALLS_PER_MODALITY) {
      findings.push({
        code: 'duplicate_number',
        severity: 'error',
        drawId,
        modality,
        rowNumber: row.rowNumber,
        message: `Sorteo #${drawId} (${modality}) fila ${row.rowNumber}: contiene bolillas repetidas [${parsedNums.join(', ')}].`,
        details: { numbers: parsedNums },
      });
      continue;
    }

    let isStrictlyAscending = true;
    for (let i = 1; i < parsedNums.length; i += 1) {
      if (parsedNums[i] <= parsedNums[i - 1]) {
        isStrictlyAscending = false;
        break;
      }
    }
    if (!isStrictlyAscending) {
      findings.push({
        code: 'unsorted_numbers',
        severity: 'warning',
        drawId,
        modality,
        rowNumber: row.rowNumber,
        message: `Sorteo #${drawId} (${modality}) fila ${row.rowNumber}: las bolillas [${parsedNums.join(', ')}] no vienen en orden estrictamente ascendente; se normalizan ascendentemente.`,
        details: { numbers: parsedNums },
      });
    }

    const canonicalSorted = [...parsedNums].sort((a, b) => a - b);
    const formatted = canonicalSorted.map(formatQuini6Ball);
    const signature = `${drawId}|${date}|${modality}|${canonicalSorted.join(',')}`;

    let bucket = buckets.get(drawId);
    if (!bucket) {
      bucket = {
        drawId,
        datesObserved: new Set([date]),
        firstDate: date,
        entriesByModality: new Map(),
      };
      buckets.set(drawId, bucket);
    } else {
      bucket.datesObserved.add(date);
    }

    const existingEntries = bucket.entriesByModality.get(modality) ?? [];
    existingEntries.push({
      rowNumber: row.rowNumber,
      date,
      numbers: canonicalSorted,
      formatted,
      signature,
    });
    bucket.entriesByModality.set(modality, existingEntries);
  }

  const sortedDrawIds = [...buckets.keys()].sort((a, b) => a - b);
  const draws: NormalizedDraw[] = [];

  for (const drawId of sortedDrawIds) {
    const bucket = buckets.get(drawId)!;

    if (bucket.datesObserved.size > 1) {
      findings.push({
        code: 'inconsistent_date',
        severity: 'error',
        drawId,
        message: `Sorteo #${drawId}: fechas inconsistentes entre modalidades (${[...bucket.datesObserved].sort().join(' vs ')}).`,
        details: { dates: [...bucket.datesObserved].sort() },
      });
    }

    const missingModalities: CanonicalModality[] = [];
    const modalityMap = {} as Record<CanonicalModality, NormalizedModalityDraw>;

    for (const mod of QUINI6_CANONICAL_MODALITIES) {
      const entries = bucket.entriesByModality.get(mod) ?? [];
      if (entries.length === 0) {
        missingModalities.push(mod);
        continue;
      }

      if (entries.length > 1) {
        const firstSig = entries[0].signature;
        const allIdentical = entries.every((entry) => entry.signature === firstSig);
        if (allIdentical) {
          findings.push({
            code: 'duplicate_record',
            severity: 'error',
            drawId,
            modality: mod,
            rowNumber: entries[1].rowNumber,
            message: `Sorteo #${drawId} (${mod}): registro duplicado exacto (${entries.length} filas).`,
            details: { count: entries.length, rowNumbers: entries.map((e) => e.rowNumber) },
          });
        } else {
          findings.push({
            code: 'duplicate_modality',
            severity: 'error',
            drawId,
            modality: mod,
            rowNumber: entries[1].rowNumber,
            message: `Sorteo #${drawId}: modalidad '${mod}' aparece ${entries.length} veces con valores distintos.`,
            details: { count: entries.length, rowNumbers: entries.map((e) => e.rowNumber) },
          });
        }
      }

      modalityMap[mod] = {
        numbers: entries[0].numbers,
        formatted: entries[0].formatted,
      };
    }

    if (missingModalities.length > 0) {
      findings.push({
        code: 'incomplete_draw',
        severity: 'error',
        drawId,
        message: `Sorteo #${drawId} incompleto: faltan modalidades [${missingModalities.join(', ')}].`,
        details: { missingModalities },
      });
      continue;
    }

    if (bucket.datesObserved.size > 1) {
      continue;
    }

    const date = bucket.firstDate;
    const year = Number(date.slice(0, 4));
    const dayOfWeek = getUtcDayOfWeek(date);

    draws.push({
      drawId,
      date,
      year,
      dayOfWeek,
      dayNameEs: getDayNameEs(dayOfWeek),
      modalities: modalityMap,
    });
  }

  const dataset: NormalizedDataset = {
    schemaVersion: QUINI6_SCHEMA_VERSION,
    game: 'quini6',
    ballDomain: {
      min: QUINI6_BALL_MIN,
      max: QUINI6_BALL_MAX,
      zeroRepresentation: {
        integer: 0,
        display: '00',
      },
    },
    ballsPerModality: QUINI6_BALLS_PER_MODALITY,
    canonicalModalities: [...QUINI6_CANONICAL_MODALITIES],
    excludedModalities: [...QUINI6_EXCLUDED_MODALITIES],
    representationNote:
      'El orden ascendente almacenado por modalidad es una representación canónica de conjunto (sin orden físico de extracción del bolillero).',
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

  return {
    dataset,
    findings,
    rawRowsParsed: parsed.rows.length,
    canonicalModalityRows,
    excludedModalityRowsIgnored,
    totalLines: parsed.totalLines,
  };
}
