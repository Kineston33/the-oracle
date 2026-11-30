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
export const QUINI6_PREMIO_EXTRA_MULTISET_SIZE = 18;
export const QUINI6_SCHEMA_VERSION = 'quini6-q0-v1.1.0';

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

export const QUINI6_CONTRAST_TIERS = [
  'official_primary',
  'official_partial',
  'secondary_archive',
] as const;

export type ContrastTier = (typeof QUINI6_CONTRAST_TIERS)[number];

export const QUINI6_REPRODUCIBILITY_STATUSES = [
  'reproducible_wayback',
  'reproducible_live_html',
  'reproducible_live_pdf_text_only_binary_unhashed',
  'non_reproducible_origin_unreachable',
] as const;

export type ReproducibilityStatus = (typeof QUINI6_REPRODUCIBILITY_STATUSES)[number];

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

export interface ContrastCorroboration {
  label: string;
  url: string;
  consultedAt?: string;
  note: string;
}

export interface ContrastEvidenceHash {
  kind: 'extracted_text_sha256' | 'none_unavailable_in_sandbox';
  sha256: string | null;
  binarySha256: string | null;
  binarySha256Status:
    | 'unavailable_in_sandbox_egress_blocked'
    | 'not_applicable_html_not_mirrored'
    | 'unavailable_origin_unreachable';
  evidenceArtifactPath?: string | null;
  note: string;
}

export interface PdfEvidenceMetadata {
  fileName: string;
  originalUrl: string;
  pageNumber: number;
  totalPagesObserved: number;
  section: string;
  archiveTimestamp?: string | null;
  archiveCaptureUrl?: string | null;
  signatories: string[];
  binaryArtifactPath?: string | null;
  originalPdfBinarySha256: string | null;
  binarySha256Status: 'unavailable_in_sandbox_egress_blocked';
  extractedTextSha256: string | null;
}

export interface ContrastRecord {
  drawId: number;
  date: string;
  tier: ContrastTier;
  sourceKind: string;
  sourceUrl: string;
  originalUrl: string;
  consultedAt: string;
  extractionMethod: string;
  documentLocation: string;
  reproducibilityStatus: ReproducibilityStatus;
  structuredTranscriptionRef: string;
  archiveTimestamp?: string | null;
  archiveCaptureUrl?: string | null;
  evidenceHash: ContrastEvidenceHash;
  pdfMetadata?: PdfEvidenceMetadata;
  modalities: Partial<Record<CanonicalModality, number[]>>;
  premioExtraMultiset?: number[];
  corroborations?: ContrastCorroboration[];
  notes?: string;
}

export type DocumentaryConflictStatus =
  | 'resolved_in_content_pending_binary_pdf_sha256'
  | 'resolved_with_verified_binary_sha256_signature_unverified'
  | 'unresolved';

export type DocumentaryCertaintyLevel =
  | 'high_binary_hash_verified_signature_unverified'
  | 'medium_high_textual_extract_and_multiset_verified_binary_unhashed'
  | 'low_unresolved';

export interface DocumentaryConflictSpec {
  conflictId: string;
  drawId: number;
  date: string;
  modality: CanonicalModality;
  status: DocumentaryConflictStatus;
  certaintyLevel: DocumentaryCertaintyLevel;
  csvNumbers: number[];
  authoritativeExtractNumbers: number[];
  contradictoryNoticeNumbers: number[];
  premioExtraMultiset: number[];
  authoritativeSource: {
    label: string;
    fileName: string;
    originalUrl: string;
    archiveTimestamp?: string | null;
    archiveCaptureUrl?: string | null;
    pageNumber: number;
    totalPagesObserved: number;
    section: string;
    consultedAt: string;
    extractionMethod: string;
    signatories: string[];
    binaryArtifactPath?: string | null;
    originalPdfBinarySha256: string | null;
    binarySha256Status: 'unavailable_in_sandbox_egress_blocked';
    evidenceArtifactPath: string;
    extractedTextSha256: string;
  };
  contradictorySource: {
    label: string;
    url: string;
    publishedDate: string;
    sitemapLastModified?: string;
    consultedAt: string;
    erroneousValue: number;
    expectedValue: number;
    evidenceArtifactPath: string;
    extractedTextSha256: string;
    note: string;
  };
  independentCorroborations: ContrastCorroboration[];
  resolutionRationale: string;
  openLimitation: string;
}

export interface DocumentaryConflictVerificationResult {
  conflictId: string;
  drawId: number;
  date: string;
  modality: CanonicalModality;
  declaredStatus: DocumentaryConflictStatus;
  verifiedStatus: DocumentaryConflictStatus;
  certaintyLevel: DocumentaryCertaintyLevel;
  csvNumbers: number[];
  authoritativeExtractNumbers: number[];
  contradictoryNoticeNumbers: number[];
  premioExtraSupportsAuthoritativeExtract: boolean;
  authoritativeTextVerified: boolean;
  authoritativeSectionVerified: boolean;
  authoritativeSectionNumbersObserved: number[];
  authoritativeTextSha256Observed: string | null;
  authoritativeTextSha256Expected: string;
  contradictoryNoticeVerified: boolean;
  contradictorySectionVerified: boolean;
  contradictorySectionNumbersObserved: number[];
  contradictoryNoticeSha256Observed: string | null;
  contradictoryNoticeSha256Expected: string;
  binaryArtifactAvailable: boolean;
  binaryHashVerified: boolean;
  binarySha256Observed: string | null;
  originalPdfBinarySha256: string | null;
  signatureVerified: boolean;
  signatureVerificationStatus: 'not_implemented_in_q0';
  pageNumber: number;
  fileName: string;
  originalUrl: string;
  archiveCaptureUrl: string | null;
  contradictoryUrl: string;
  verificationErrors: string[];
  verificationWarnings: string[];
  openLimitation: string;
  resolutionRationale: string;
}

export interface ContrastCorpus {
  schemaVersion: string;
  description: string;
  records: ContrastRecord[];
  documentaryConflicts?: DocumentaryConflictSpec[];
}

export type ContrastValidationErrorCode =
  | 'invalid_tier'
  | 'empty_or_invalid_url'
  | 'invalid_iso_date'
  | 'invalid_reproducibility_status'
  | 'missing_provenance_field'
  | 'missing_archive_metadata'
  | 'missing_pdf_metadata'
  | 'unbacked_binary_sha256_declaration'
  | 'empty_modalities'
  | 'unknown_modality'
  | 'invalid_modality_ball_count'
  | 'ball_out_of_range'
  | 'duplicate_ball_in_modality'
  | 'invalid_premio_extra_count'
  | 'premio_extra_out_of_range'
  | 'premio_extra_multiplicity_exceeded'
  | 'premio_extra_self_inconsistent'
  | 'inconsistent_corpus_draw_date'
  | 'inconsistent_corpus_draw_modality'
  | 'non_monotonic_corpus_date'
  | 'duplicate_evidence_record';

export interface ContrastValidationError {
  code: ContrastValidationErrorCode;
  recordIndex: number;
  drawId?: number;
  field: string;
  message: string;
}

export interface ContrastCorpusValidationReport {
  valid: boolean;
  recordsValidated: number;
  uniqueDrawsInCorpus: number;
  yearsInCorpus: number[];
  byTierCounts: Record<ContrastTier, number>;
  totalModalityEntries: number;
  totalPremioExtraEntries: number;
  reproducibilityBreakdown: Record<ReproducibilityStatus, number>;
  waybackCapturesDocumented: number;
  pdfRecordsDocumented: number;
  pdfRecordsWithBinarySha256: number;
  recordsWithPreservedLocalTextHash: number;
  nonReproducibleRecords: number;
  errors: ContrastValidationError[];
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
  comparisonScope: 'static_local_corpus_vs_csv';
  offlineStaticCorpusComparisonOnly: boolean;
  liveExternalHttpFetchesDuringRun: number;
  corpusSha256: string | null;
  totalRecordsChecked: number;
  uniqueDrawsVerified: number;
  sampleCoveragePercent: number;
  yearsCovered: number[];
  corpusValidation: ContrastCorpusValidationReport;
  documentaryConflicts: DocumentaryConflictVerificationResult[];
  byTier: Record<
    ContrastTier,
    {
      recordsChecked: number;
      modalityComparisons: number;
      premioExtraMultisetsChecked: number;
      corpusVsDatasetMismatches: number;
    }
  >;
  reproducibilitySummary: Record<ReproducibilityStatus, number>;
  totalModalityComparisons: number;
  totalPremioExtraMultisetsChecked: number;
  corpusVsDatasetMismatchesCount: number;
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
  contrastCorpusValidationErrors: number;
  corpusVsDatasetMismatches: number;
  unresolvedDocumentaryConflicts: number;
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
