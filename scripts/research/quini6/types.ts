/**
 * Fase Q0 — Contratos y tipos canónicos del dataset histórico de Quini 6.
 *
 * Reglas de dominio fijadas en Q0:
 *   - Universo de bolillas: enteros `[0, 45]` (46 bolillas). El entero `0`
 *     corresponde al `"00"` oficial y jamás se descarta ni se convierte a null.
 *   - Modalidades sorteadas independientes/secuenciales: exactamente 4
 *     (`tradicional`, `la_segunda`, `revancha`, `siempre_sale`), cada una con
 *     6 bolillas únicas sin reposición en `[0, 45]`.
 *   - `Pozo Extra` / `Premio Extra` es una modalidad derivada (multiconjunto
 *     de las 18 bolillas de Tradicional + La Segunda + Revancha, o conjunto de
 *     únicos según la época reglamentaria) y queda explícitamente EXCLUIDA de
 *     los sorteos base para inferencia en Q1+.
 */

export const QUINI6_BALL_MIN = 0;
export const QUINI6_BALL_MAX = 45;
export const QUINI6_BALLS_PER_MODALITY = 6;
export const QUINI6_SCHEMA_VERSION = 'quini6-q0-v1.0.0';

export const QUINI6_CANONICAL_MODALITIES = [
  'tradicional',
  'la_segunda',
  'revancha',
  'siempre_sale',
] as const;

export type CanonicalModality = (typeof QUINI6_CANONICAL_MODALITIES)[number];

export const QUINI6_MODALITY_LABELS: Record<CanonicalModality, string> = {
  tradicional: 'Tradicional',
  la_segunda: 'La Segunda',
  revancha: 'Revancha',
  siempre_sale: 'Siempre Sale',
};

export const QUINI6_EXCLUDED_MODALITIES = ['pozo_extra', 'premio_extra'] as const;

export const EXPECTED_CSV_HEADER = [
  'sorteo',
  'fecha',
  'modalidad',
  'numero1',
  'numero2',
  'numero3',
  'numero4',
  'numero5',
  'numero6',
] as const;

export type ModalityClassification =
  | { kind: 'canonical'; canonical: CanonicalModality }
  | { kind: 'excluded'; slug: string }
  | { kind: 'unknown' };

const CANONICAL_ALIAS_LOOKUP: Record<string, CanonicalModality> = {
  tradicional: 'tradicional',
  'tradicional primer sorteo': 'tradicional',
  'tradicional el primero': 'tradicional',
  'primer sorteo': 'tradicional',
  'la segunda': 'la_segunda',
  'la segunda del quini': 'la_segunda',
  'tradicional la segunda del quini': 'la_segunda',
  'segunda vuelta': 'la_segunda',
  revancha: 'revancha',
  'la revancha': 'revancha',
  'siempre sale': 'siempre_sale',
  'el quini que siempre sale': 'siempre_sale',
};

const EXCLUDED_ALIAS_LOOKUP: Record<string, string> = {
  'pozo extra': 'pozo_extra',
  'premio extra': 'premio_extra',
  extra: 'pozo_extra',
  'quini extra': 'pozo_extra',
};

export function classifyModalityName(raw: string): ModalityClassification {
  const normalized = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const canonical = CANONICAL_ALIAS_LOOKUP[normalized];
  if (canonical) {
    return { kind: 'canonical', canonical };
  }

  const excluded = EXCLUDED_ALIAS_LOOKUP[normalized];
  if (excluded) {
    return { kind: 'excluded', slug: excluded };
  }

  return { kind: 'unknown' };
}

export interface RawQuini6Row {
  rowNumber: number;
  drawIdRaw: string;
  dateRaw: string;
  modalityRaw: string;
  numbersRaw: string[];
}

export interface NormalizedModalityDraw {
  numbers: number[];
  formatted: string[];
}

export interface NormalizedDraw {
  drawId: number;
  date: string;
  year: number;
  dayOfWeek: number;
  dayNameEs: string;
  modalities: Record<CanonicalModality, NormalizedModalityDraw>;
}

export interface NormalizedDataset {
  schemaVersion: string;
  game: 'quini6';
  ballDomain: {
    min: number;
    max: number;
    zeroRepresentation: {
      integer: 0;
      display: '00';
    };
  };
  ballsPerModality: number;
  canonicalModalities: CanonicalModality[];
  excludedModalities: string[];
  representationNote: string;
  totalDraws: number;
  drawIdSpan: {
    min: number;
    max: number;
  };
  dateSpan: {
    min: string;
    max: string;
  };
  sourceSha256: string;
  draws: NormalizedDraw[];
}

export type AuditSeverity = 'error' | 'warning' | 'info';

export type AuditFindingCode =
  | 'malformed_csv_row'
  | 'invalid_draw_id'
  | 'invalid_date'
  | 'unknown_modality'
  | 'excluded_modality_ignored'
  | 'wrong_ball_count'
  | 'out_of_range_number'
  | 'duplicate_number'
  | 'unsorted_numbers'
  | 'duplicate_modality'
  | 'duplicate_record'
  | 'incomplete_draw'
  | 'inconsistent_date'
  | 'non_monotonic_draw_date'
  | 'draw_id_gap'
  | 'unexpected_weekday'
  | 'multi_day_schedule_gap';

export interface AuditFinding {
  code: AuditFindingCode;
  severity: AuditSeverity;
  drawId?: number;
  modality?: string;
  rowNumber?: number;
  message: string;
  details?: Record<string, unknown>;
}

export interface YearlySummary {
  year: number;
  drawCount: number;
  minDrawId: number;
  maxDrawId: number;
  firstDate: string;
  lastDate: string;
}

export interface BallFrequencyEntry {
  ball: number;
  formatted: string;
  count: number;
}

export interface UpstreamYearReference {
  year: number;
  drawCount: number;
  minDrawId: number;
  maxDrawId: number;
}

export interface UpstreamParitySpec {
  archiveSourceUrl: string;
  statsSourceUrl: string;
  expectedTotalDraws: number;
  expectedMinDrawId: number;
  expectedMaxDrawId: number;
  expectedDateMin: string;
  expectedDateMax: string;
  yearlyBreakdown: UpstreamYearReference[];
  top10ByModality: Record<CanonicalModality, Array<{ ball: number; count: number }>>;
}

export type ContrastTier = 'official_primary' | 'official_partial' | 'secondary_archive';

export interface ContrastCorroboration {
  label: string;
  url: string;
  note: string;
}

export interface ContrastRecord {
  drawId: number;
  date: string;
  tier: ContrastTier;
  sourceKind: string;
  sourceUrl: string;
  archiveTimestamp?: string | null;
  modalities: Partial<Record<CanonicalModality, number[]>>;
  premioExtraMultiset?: number[];
  corroborations?: ContrastCorroboration[];
  notes?: string;
}

export interface ContrastCorpus {
  schemaVersion: string;
  description: string;
  records: ContrastRecord[];
}

export interface ContrastMismatch {
  drawId: number;
  tier: ContrastTier;
  field: string;
  expected: string;
  actual: string;
  sourceUrl: string;
}

export interface ContrastSummary {
  totalRecordsChecked: number;
  uniqueDrawsVerified: number;
  yearsCovered: number[];
  officialEditorialDiscrepanciesDocumented: Array<{
    drawId: number;
    date: string;
    description: string;
    signedExtractoUrl: string;
    erroneousNoticeUrl: string;
  }>;
  byTier: Record<
    ContrastTier,
    {
      recordsChecked: number;
      modalityComparisons: number;
      premioExtraMultisetsChecked: number;
      mismatches: number;
    }
  >;
  totalModalityComparisons: number;
  totalPremioExtraMultisetsChecked: number;
  mismatches: ContrastMismatch[];
}

export interface AuditCheckCounts {
  malformedCsvRows: number;
  invalidDrawIds: number;
  invalidDates: number;
  unknownModalities: number;
  excludedModalityRowsIgnored: number;
  wrongBallCounts: number;
  outOfRangeNumbers: number;
  duplicateNumbers: number;
  unsortedModalityRows: number;
  duplicateModalities: number;
  duplicateRecords: number;
  incompleteDraws: number;
  inconsistentDates: number;
  nonMonotonicDrawDates: number;
  drawIdGaps: number;
  missingDrawIdsTotal: number;
  unexpectedWeekdays: number;
  multiDayScheduleGaps: number;
}

export interface ParityCheckReport {
  checked: boolean;
  totalDrawsMatches: boolean;
  drawIdSpanMatches: boolean;
  dateSpanMatches: boolean;
  yearlyMismatches: Array<{ year: number; expected: UpstreamYearReference; actual: YearlySummary | null }>;
  top10Mismatches: Array<{
    modality: CanonicalModality;
    rank: number;
    expected: { ball: number; count: number };
    actual: { ball: number; count: number };
  }>;
  passed: boolean;
}

export type Q0Verdict = 'APTO' | 'APTO_CON_OBSERVACIONES' | 'NO_APTO';

export interface Q0AuditReport {
  schemaVersion: string;
  generatedAt: string;
  source: {
    path: string;
    bytes: number;
    lines: number;
    sha256: string;
    license: string;
  };
  verdict: Q0Verdict;
  integrityClean: boolean;
  summary: {
    rawRowsParsed: number;
    canonicalModalityRows: number;
    excludedModalityRowsIgnored: number;
    normalizedDraws: number;
    drawIdSpan: { min: number; max: number } | null;
    dateSpan: { min: string; max: string } | null;
    totalBallSlots: number;
    zeroBallCount: number;
    fortyFiveBallCount: number;
    observedMinBall: number | null;
    observedMaxBall: number | null;
    weekdayDistribution: Record<string, number>;
  };
  checkCounts: AuditCheckCounts;
  fatalErrorCount: number;
  warningCount: number;
  infoCount: number;
  findings: AuditFinding[];
  yearlySummary: YearlySummary[];
  frequenciesByModality: Record<CanonicalModality, BallFrequencyEntry[]>;
  top10ByModality: Record<CanonicalModality, BallFrequencyEntry[]>;
  upstreamParity: ParityCheckReport;
  contrast: ContrastSummary | null;
}
