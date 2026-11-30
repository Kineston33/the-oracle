import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { isValidIsoCalendarDate } from './normalizer.ts';
import {
  QUINI6_BALL_MAX,
  QUINI6_BALL_MIN,
  QUINI6_BALLS_PER_MODALITY,
  QUINI6_CANONICAL_MODALITIES,
  QUINI6_CONTRAST_TIERS,
  QUINI6_PREMIO_EXTRA_MULTISET_SIZE,
  QUINI6_REPRODUCIBILITY_STATUSES,
} from './types.ts';
import type {
  CanonicalModality,
  ContrastCorpus,
  ContrastCorpusValidationReport,
  ContrastMismatch,
  ContrastRecord,
  ContrastSummary,
  ContrastTier,
  ContrastValidationError,
  DocumentaryConflictSpec,
  DocumentaryConflictVerificationResult,
  NormalizedDraw,
  ReproducibilityStatus,
} from './types.ts';

const DRAW_MODALITY_UNION_FOR_PREMIO_EXTRA = [
  'tradicional',
  'la_segunda',
  'revancha',
] as const;

const VALID_TIER_SET = new Set<string>(QUINI6_CONTRAST_TIERS);
const VALID_MODALITY_SET = new Set<string>(QUINI6_CANONICAL_MODALITIES);
const VALID_REPRODUCIBILITY_SET = new Set<string>(QUINI6_REPRODUCIBILITY_STATUSES);

function arraysEqual(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function isValidHttpUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed !== raw) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function isValidWaybackTimestamp(ts: unknown): ts is string {
  if (typeof ts !== 'string' || !/^\d{14}$/.test(ts)) return false;
  const isoDate = `${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)}`;
  if (!isValidIsoCalendarDate(isoDate)) return false;
  const hh = Number(ts.slice(8, 10));
  const mm = Number(ts.slice(10, 12));
  const ss = Number(ts.slice(12, 14));
  return hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59 && ss >= 0 && ss <= 59;
}

function isHexSha256(val: unknown): val is string {
  return typeof val === 'string' && /^[a-f0-9]{64}$/.test(val);
}

export function validateContrastCorpus(corpus: ContrastCorpus): ContrastCorpusValidationReport {
  const errors: ContrastValidationError[] = [];

  const byTierCounts: Record<ContrastTier, number> = {
    official_primary: 0,
    official_partial: 0,
    secondary_archive: 0,
  };
  const reproducibilityBreakdown: Record<ReproducibilityStatus, number> = {
    reproducible_wayback: 0,
    reproducible_live_html: 0,
    reproducible_live_pdf_text_only_binary_unhashed: 0,
    non_reproducible_origin_unreachable: 0,
  };

  const uniqueDraws = new Set<number>();
  const years = new Set<number>();
  const seenDrawUrls = new Set<string>();
  const seenDrawById = new Map<
    number,
    {
      date: string;
      modalities: Partial<Record<CanonicalModality, number[]>>;
      firstIndex: number;
    }
  >();

  let totalModalityEntries = 0;
  let totalPremioExtraEntries = 0;
  let waybackCapturesDocumented = 0;
  let pdfRecordsDocumented = 0;
  let pdfRecordsWithBinarySha256 = 0;
  let recordsWithPreservedLocalTextHash = 0;
  let nonReproducibleRecords = 0;

  const records = Array.isArray(corpus.records) ? corpus.records : [];

  for (let idx = 0; idx < records.length; idx += 1) {
    const r = records[idx] as ContrastRecord;
    const drawId = r.drawId;

    if (!Number.isInteger(drawId) || drawId <= 0) {
      errors.push({
        code: 'missing_provenance_field',
        recordIndex: idx,
        field: 'drawId',
        message: `Registro ${idx}: drawId inválido ('${String(drawId)}').`,
      });
    } else {
      uniqueDraws.add(drawId);
    }

    if (!VALID_TIER_SET.has(String(r.tier))) {
      errors.push({
        code: 'invalid_tier',
        recordIndex: idx,
        drawId,
        field: 'tier',
        message: `Registro ${idx} (#${String(drawId)}): tier de fuente no reconocido '${String(r.tier)}'.`,
      });
    } else {
      byTierCounts[r.tier] += 1;
    }

    if (!isValidHttpUrl(r.sourceUrl)) {
      errors.push({
        code: 'empty_or_invalid_url',
        recordIndex: idx,
        drawId,
        field: 'sourceUrl',
        message: `Registro ${idx} (#${String(drawId)}): sourceUrl vacía o inválida.`,
      });
    }

    if (!isValidHttpUrl(r.originalUrl)) {
      errors.push({
        code: 'empty_or_invalid_url',
        recordIndex: idx,
        drawId,
        field: 'originalUrl',
        message: `Registro ${idx} (#${String(drawId)}): originalUrl vacía o inválida.`,
      });
    }

    if (typeof r.date !== 'string' || !isValidIsoCalendarDate(r.date)) {
      errors.push({
        code: 'invalid_iso_date',
        recordIndex: idx,
        drawId,
        field: 'date',
        message: `Registro ${idx} (#${String(drawId)}): fecha de sorteo ISO inválida '${String(r.date)}'.`,
      });
    } else {
      years.add(Number(r.date.slice(0, 4)));
    }

    if (typeof r.consultedAt !== 'string' || !isValidIsoCalendarDate(r.consultedAt)) {
      errors.push({
        code: 'invalid_iso_date',
        recordIndex: idx,
        drawId,
        field: 'consultedAt',
        message: `Registro ${idx} (#${String(drawId)}): fecha de consulta ISO inválida '${String(r.consultedAt)}'.`,
      });
    }

    if (typeof r.extractionMethod !== 'string' || !r.extractionMethod.trim()) {
      errors.push({
        code: 'missing_provenance_field',
        recordIndex: idx,
        drawId,
        field: 'extractionMethod',
        message: `Registro ${idx} (#${String(drawId)}): extractionMethod vacío.`,
      });
    }

    if (typeof r.documentLocation !== 'string' || !r.documentLocation.trim()) {
      errors.push({
        code: 'missing_provenance_field',
        recordIndex: idx,
        drawId,
        field: 'documentLocation',
        message: `Registro ${idx} (#${String(drawId)}): documentLocation vacío.`,
      });
    }

    if (typeof r.structuredTranscriptionRef !== 'string' || !r.structuredTranscriptionRef.trim()) {
      errors.push({
        code: 'missing_provenance_field',
        recordIndex: idx,
        drawId,
        field: 'structuredTranscriptionRef',
        message: `Registro ${idx} (#${String(drawId)}): structuredTranscriptionRef vacío.`,
      });
    }

    if (!VALID_REPRODUCIBILITY_SET.has(String(r.reproducibilityStatus))) {
      errors.push({
        code: 'invalid_reproducibility_status',
        recordIndex: idx,
        drawId,
        field: 'reproducibilityStatus',
        message: `Registro ${idx} (#${String(drawId)}): reproducibilityStatus no reconocido '${String(r.reproducibilityStatus)}'.`,
      });
    } else {
      reproducibilityBreakdown[r.reproducibilityStatus] += 1;
      if (r.reproducibilityStatus === 'non_reproducible_origin_unreachable') {
        nonReproducibleRecords += 1;
      }
    }

    if (!r.evidenceHash || typeof r.evidenceHash !== 'object') {
      errors.push({
        code: 'missing_provenance_field',
        recordIndex: idx,
        drawId,
        field: 'evidenceHash',
        message: `Registro ${idx} (#${String(drawId)}): objeto evidenceHash faltante.`,
      });
    } else {
      if (r.evidenceHash.sha256 !== null) {
        if (!isHexSha256(r.evidenceHash.sha256)) {
          errors.push({
            code: 'missing_provenance_field',
            recordIndex: idx,
            drawId,
            field: 'evidenceHash.sha256',
            message: `Registro ${idx} (#${String(drawId)}): evidenceHash.sha256 no tiene formato hex de 64 caracteres.`,
          });
        } else {
          recordsWithPreservedLocalTextHash += 1;
        }
      }
      if (r.evidenceHash.binarySha256 !== null && !isHexSha256(r.evidenceHash.binarySha256)) {
        errors.push({
          code: 'missing_provenance_field',
          recordIndex: idx,
          drawId,
          field: 'evidenceHash.binarySha256',
          message: `Registro ${idx} (#${String(drawId)}): evidenceHash.binarySha256 inválido.`,
        });
      }
    }

    const isWaybackSource =
      (isValidHttpUrl(r.sourceUrl) && new URL(r.sourceUrl).hostname === 'web.archive.org') ||
      r.reproducibilityStatus === 'reproducible_wayback' ||
      Boolean(r.archiveCaptureUrl);

    if (isWaybackSource) {
      if (
        !isValidWaybackTimestamp(r.archiveTimestamp) ||
        !isValidHttpUrl(r.archiveCaptureUrl) ||
        (isValidHttpUrl(r.originalUrl) && new URL(r.originalUrl).hostname === 'web.archive.org')
      ) {
        errors.push({
          code: 'missing_archive_metadata',
          recordIndex: idx,
          drawId,
          field: 'archiveTimestamp/archiveCaptureUrl',
          message: `Registro ${idx} (#${String(drawId)}): captura Wayback sin timestamp válido de 14 dígitos, archiveCaptureUrl o originalUrl originaria.`,
        });
      } else {
        waybackCapturesDocumented += 1;
      }
    }

    const isPdfRecord =
      (typeof r.originalUrl === 'string' && r.originalUrl.toLowerCase().endsWith('.pdf')) ||
      (typeof r.sourceUrl === 'string' && r.sourceUrl.toLowerCase().endsWith('.pdf'));

    if (isPdfRecord) {
      if (
        !r.pdfMetadata ||
        !r.pdfMetadata.fileName.trim() ||
        !isValidHttpUrl(r.pdfMetadata.originalUrl) ||
        !Number.isInteger(r.pdfMetadata.pageNumber) ||
        r.pdfMetadata.pageNumber <= 0 ||
        !Number.isInteger(r.pdfMetadata.totalPagesObserved) ||
        r.pdfMetadata.totalPagesObserved < r.pdfMetadata.pageNumber ||
        !r.pdfMetadata.section.trim() ||
        !Array.isArray(r.pdfMetadata.signatories) ||
        r.pdfMetadata.signatories.length === 0
      ) {
        errors.push({
          code: 'missing_pdf_metadata',
          recordIndex: idx,
          drawId,
          field: 'pdfMetadata',
          message: `Registro ${idx} (#${String(drawId)}): PDF oficial sin metadatos completos (nombre, URL original, página, sección y actuarios firmantes).`,
        });
      } else {
        pdfRecordsDocumented += 1;
        if (r.pdfMetadata.originalPdfBinarySha256 !== null) {
          if (!isHexSha256(r.pdfMetadata.originalPdfBinarySha256)) {
            errors.push({
              code: 'missing_pdf_metadata',
              recordIndex: idx,
              drawId,
              field: 'pdfMetadata.originalPdfBinarySha256',
              message: `Registro ${idx} (#${String(drawId)}): SHA-256 binario de PDF inválido.`,
            });
          } else {
            pdfRecordsWithBinarySha256 += 1;
          }
        }
      }
    }

    const dupKey = `${String(drawId)}|${String(r.sourceUrl).trim()}`;
    if (seenDrawUrls.has(dupKey)) {
      errors.push({
        code: 'duplicate_evidence_record',
        recordIndex: idx,
        drawId,
        field: 'drawId+sourceUrl',
        message: `Registro ${idx} (#${String(drawId)}): evidencia duplicada para el mismo concurso y sourceUrl '${String(r.sourceUrl)}'.`,
      });
    } else {
      seenDrawUrls.add(dupKey);
    }

    const modalitiesObj = r.modalities;
    if (!modalitiesObj || typeof modalitiesObj !== 'object') {
      errors.push({
        code: 'empty_modalities',
        recordIndex: idx,
        drawId,
        field: 'modalities',
        message: `Registro ${idx} (#${String(drawId)}): objeto modalities faltante.`,
      });
      continue;
    }

    const keys = Object.keys(modalitiesObj);
    let presentModalitiesCount = 0;

    for (const key of keys) {
      if (!VALID_MODALITY_SET.has(key)) {
        errors.push({
          code: 'unknown_modality',
          recordIndex: idx,
          drawId,
          field: `modalities.${key}`,
          message: `Registro ${idx} (#${String(drawId)}): modalidad desconocida '${key}' en corpus de contraste.`,
        });
        continue;
      }

      const modKey = key as CanonicalModality;
      const nums = modalitiesObj[modKey];
      if (nums === undefined) continue;
      presentModalitiesCount += 1;
      totalModalityEntries += 1;

      if (!Array.isArray(nums) || nums.length !== QUINI6_BALLS_PER_MODALITY) {
        errors.push({
          code: 'invalid_modality_ball_count',
          recordIndex: idx,
          drawId,
          field: `modalities.${modKey}`,
          message: `Registro ${idx} (#${String(drawId)} ${modKey}): se esperaban exactamente ${QUINI6_BALLS_PER_MODALITY} bolillas.`,
        });
        continue;
      }

      let hasDomainError = false;
      for (const n of nums) {
        if (!Number.isInteger(n) || n < QUINI6_BALL_MIN || n > QUINI6_BALL_MAX) {
          errors.push({
            code: 'ball_out_of_range',
            recordIndex: idx,
            drawId,
            field: `modalities.${modKey}`,
            message: `Registro ${idx} (#${String(drawId)} ${modKey}): bolilla fuera de dominio [${QUINI6_BALL_MIN}, ${QUINI6_BALL_MAX}] ('${String(n)}').`,
          });
          hasDomainError = true;
        }
      }

      if (!hasDomainError && new Set(nums).size !== QUINI6_BALLS_PER_MODALITY) {
        errors.push({
          code: 'duplicate_ball_in_modality',
          recordIndex: idx,
          drawId,
          field: `modalities.${modKey}`,
          message: `Registro ${idx} (#${String(drawId)} ${modKey}): bolillas duplicadas dentro de la modalidad [${nums.join(', ')}].`,
        });
      }
    }

    if (presentModalitiesCount === 0) {
      errors.push({
        code: 'empty_modalities',
        recordIndex: idx,
        drawId,
        field: 'modalities',
        message: `Registro ${idx} (#${String(drawId)}): debe incluir al menos una modalidad canónica contrastada.`,
      });
    }

    if (r.premioExtraMultiset !== undefined) {
      totalPremioExtraEntries += 1;
      const pe = r.premioExtraMultiset;
      if (!Array.isArray(pe) || pe.length !== QUINI6_PREMIO_EXTRA_MULTISET_SIZE) {
        errors.push({
          code: 'invalid_premio_extra_count',
          recordIndex: idx,
          drawId,
          field: 'premioExtraMultiset',
          message: `Registro ${idx} (#${String(drawId)}): Premio Extra debe contener exactamente ${QUINI6_PREMIO_EXTRA_MULTISET_SIZE} bolillas en el multiconjunto.`,
        });
      } else {
        const counts = new Map<number, number>();
        let peRangeOk = true;
        for (const n of pe) {
          if (!Number.isInteger(n) || n < QUINI6_BALL_MIN || n > QUINI6_BALL_MAX) {
            errors.push({
              code: 'premio_extra_out_of_range',
              recordIndex: idx,
              drawId,
              field: 'premioExtraMultiset',
              message: `Registro ${idx} (#${String(drawId)}): bolilla en Premio Extra fuera de dominio [0, 45] ('${String(n)}').`,
            });
            peRangeOk = false;
          } else {
            counts.set(n, (counts.get(n) ?? 0) + 1);
          }
        }
        if (peRangeOk) {
          for (const [ball, freq] of counts.entries()) {
            if (freq > 3) {
              errors.push({
                code: 'premio_extra_multiplicity_exceeded',
                recordIndex: idx,
                drawId,
                field: 'premioExtraMultiset',
                message: `Registro ${idx} (#${String(drawId)}): bolilla ${ball} aparece ${freq} veces en Premio Extra (máximo teórico = 3, una por cada modalidad base).`,
              });
            }
          }

          const hasAll3Base = DRAW_MODALITY_UNION_FOR_PREMIO_EXTRA.every(
            (m) => Array.isArray(modalitiesObj[m]) && modalitiesObj[m]!.length === QUINI6_BALLS_PER_MODALITY,
          );
          if (hasAll3Base) {
            const expectedFromRecord = DRAW_MODALITY_UNION_FOR_PREMIO_EXTRA.flatMap(
              (m) => modalitiesObj[m]!,
            ).sort((a, b) => a - b);
            const sortedPe = [...pe].sort((a, b) => a - b);
            if (!arraysEqual(expectedFromRecord, sortedPe)) {
              errors.push({
                code: 'premio_extra_self_inconsistent',
                recordIndex: idx,
                drawId,
                field: 'premioExtraMultiset',
                message: `Registro ${idx} (#${String(drawId)}): Premio Extra no coincide con el multiconjunto de Tradicional+La Segunda+Revancha del mismo registro.`,
              });
            }
          }
        }
      }
    }

    if (Number.isInteger(drawId) && drawId > 0 && typeof r.date === 'string' && isValidIsoCalendarDate(r.date)) {
      const existing = seenDrawById.get(drawId);
      if (!existing) {
        const normalizedCopy: Partial<Record<CanonicalModality, number[]>> = {};
        for (const m of QUINI6_CANONICAL_MODALITIES) {
          const vals = modalitiesObj[m];
          if (Array.isArray(vals)) {
            normalizedCopy[m] = [...vals].sort((a, b) => a - b);
          }
        }
        seenDrawById.set(drawId, {
          date: r.date,
          modalities: normalizedCopy,
          firstIndex: idx,
        });
      } else {
        if (existing.date !== r.date) {
          errors.push({
            code: 'inconsistent_corpus_draw_date',
            recordIndex: idx,
            drawId,
            field: 'date',
            message: `Registro ${idx} (#${drawId}): fecha '${r.date}' contradice fecha '${existing.date}' del registro ${existing.firstIndex} para el mismo concurso.`,
          });
        }
        for (const m of QUINI6_CANONICAL_MODALITIES) {
          const vals = modalitiesObj[m];
          const prevVals = existing.modalities[m];
          if (Array.isArray(vals) && Array.isArray(prevVals)) {
            const sortedCur = [...vals].sort((a, b) => a - b);
            if (!arraysEqual(sortedCur, prevVals)) {
              errors.push({
                code: 'inconsistent_corpus_draw_modality',
                recordIndex: idx,
                drawId,
                field: `modalities.${m}`,
                message: `Registro ${idx} (#${drawId} ${m}): valores [${sortedCur.join(',')}] contradicen [${prevVals.join(',')}] del registro ${existing.firstIndex}.`,
              });
            }
          } else if (Array.isArray(vals)) {
            existing.modalities[m] = [...vals].sort((a, b) => a - b);
          }
        }
      }
    }
  }

  const orderedUniqueDraws = [...seenDrawById.entries()].sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < orderedUniqueDraws.length; i += 1) {
    const [prevId, prevMeta] = orderedUniqueDraws[i - 1];
    const [curId, curMeta] = orderedUniqueDraws[i];
    if (curMeta.date <= prevMeta.date) {
      errors.push({
        code: 'non_monotonic_corpus_date',
        recordIndex: curMeta.firstIndex,
        drawId: curId,
        field: 'date',
        message: `Corpus inconsistente: concurso #${curId} (${curMeta.date}) no es posterior a #${prevId} (${prevMeta.date}).`,
      });
    }
  }

  return {
    valid: errors.length === 0,
    recordsValidated: records.length,
    uniqueDrawsInCorpus: uniqueDraws.size,
    yearsInCorpus: [...years].sort((a, b) => a - b),
    byTierCounts,
    totalModalityEntries,
    totalPremioExtraEntries,
    reproducibilityBreakdown,
    waybackCapturesDocumented,
    pdfRecordsDocumented,
    pdfRecordsWithBinarySha256,
    recordsWithPreservedLocalTextHash,
    nonReproducibleRecords,
    errors,
  };
}

function extractIntegerTokens(text: string): number[] {
  const matches = text.match(/\b\d{1,2}\b/g) ?? [];
  return matches.map((t) => Number(t)).filter((n) => Number.isInteger(n));
}

function verifyTextContainsBallSequence(text: string, expectedSorted: number[]): boolean {
  const tokens = extractIntegerTokens(text);
  const expectedSet = new Set(expectedSorted);
  const found = new Set<number>();
  for (const tok of tokens) {
    if (expectedSet.has(tok)) found.add(tok);
  }
  return found.size === expectedSorted.length;
}

export interface VerifyDocumentaryConflictsOptions {
  repoRoot?: string;
  readEvidenceFile?: (relativePath: string) => Promise<Buffer>;
}

export async function verifyDocumentaryConflicts(
  draws: NormalizedDraw[],
  corpus: ContrastCorpus,
  options?: VerifyDocumentaryConflictsOptions,
): Promise<DocumentaryConflictVerificationResult[]> {
  const conflicts: DocumentaryConflictSpec[] = corpus.documentaryConflicts ?? [];
  if (conflicts.length === 0) return [];

  const drawsById = new Map<number, NormalizedDraw>(draws.map((d) => [d.drawId, d]));

  const readArtifact: (relPath: string) => Promise<Buffer> =
    options?.readEvidenceFile ??
    (async (relPath: string) => {
      if (!options?.repoRoot) {
        throw new Error('repoRoot no proporcionado para leer archivo de evidencia local.');
      }
      const absPath = path.resolve(options.repoRoot, relPath);
      return readFile(absPath);
    });

  const results: DocumentaryConflictVerificationResult[] = [];

  for (const conflict of conflicts) {
    const verificationErrors: string[] = [];
    const actualDraw = drawsById.get(conflict.drawId);

    if (!actualDraw) {
      verificationErrors.push(`Concurso #${conflict.drawId} ausente en el dataset normalizado.`);
    } else {
      if (actualDraw.date !== conflict.date) {
        verificationErrors.push(
          `Fecha del dataset (${actualDraw.date}) difiere de la fecha declarada (${conflict.date}).`,
        );
      }
      const csvSorted = [...conflict.csvNumbers].sort((a, b) => a - b);
      if (!arraysEqual(actualDraw.modalities[conflict.modality].numbers, csvSorted)) {
        verificationErrors.push(
          `Dataset CSV (${actualDraw.modalities[conflict.modality].numbers.join('-')}) difiere de csvNumbers (${csvSorted.join('-')}).`,
        );
      }
    }

    const sortedAuth = [...conflict.authoritativeExtractNumbers].sort((a, b) => a - b);
    const sortedCsv = [...conflict.csvNumbers].sort((a, b) => a - b);
    if (!arraysEqual(sortedAuth, sortedCsv)) {
      verificationErrors.push(
        `Extracto autorizado (${sortedAuth.join('-')}) difiere del CSV (${sortedCsv.join('-')}).`,
      );
    }

    const matchingRecord = corpus.records.find(
      (rec) => rec.drawId === conflict.drawId && rec.tier === 'official_primary',
    );
    let premioExtraSupportsAuthoritativeExtract = false;
    if (!matchingRecord || !matchingRecord.premioExtraMultiset) {
      verificationErrors.push(
        `No existe registro official_primary con premioExtraMultiset para #${conflict.drawId}.`,
      );
    } else if (!actualDraw) {
      verificationErrors.push(`Sin sorteo normalizado #${conflict.drawId} para verificar Premio Extra.`);
    } else {
      const expectedPe = [...matchingRecord.premioExtraMultiset].sort((a, b) => a - b);
      const specPe = [...conflict.premioExtraMultiset].sort((a, b) => a - b);
      const derivedFromDraw = DRAW_MODALITY_UNION_FOR_PREMIO_EXTRA.flatMap(
        (m) => actualDraw.modalities[m].numbers,
      ).sort((a, b) => a - b);

      premioExtraSupportsAuthoritativeExtract =
        arraysEqual(expectedPe, specPe) && arraysEqual(expectedPe, derivedFromDraw);

      if (!premioExtraSupportsAuthoritativeExtract) {
        verificationErrors.push(
          `El multiconjunto de 18 bolillas de Premio Extra no concilia con Tradicional+La Segunda+Revancha.`,
        );
      }
    }

    let authoritativeTextVerified = false;
    let authoritativeTextSha256Observed: string | null = null;
    try {
      const authBuf = await readArtifact(conflict.authoritativeSource.evidenceArtifactPath);
      authoritativeTextSha256Observed = createHash('sha256').update(authBuf).digest('hex');
      const authText = authBuf.toString('utf8');

      if (authoritativeTextSha256Observed !== conflict.authoritativeSource.extractedTextSha256) {
        verificationErrors.push(
          `SHA-256 de ${conflict.authoritativeSource.evidenceArtifactPath} (${authoritativeTextSha256Observed}) no coincide con el esperado (${conflict.authoritativeSource.extractedTextSha256}).`,
        );
      } else if (
        !authText.includes(String(conflict.drawId)) ||
        !verifyTextContainsBallSequence(authText, sortedAuth) ||
        !conflict.authoritativeSource.signatories.some((sig) => {
          const surname = sig.split(',')[0]?.trim() ?? '';
          return surname.length > 0 && authText.includes(surname);
        })
      ) {
        verificationErrors.push(
          `El contenido de ${conflict.authoritativeSource.evidenceArtifactPath} no contiene el concurso, bolillas o actuario esperados.`,
        );
      } else {
        authoritativeTextVerified = true;
      }
    } catch (err) {
      verificationErrors.push(
        `No se pudo leer/verificar el extracto preservado '${conflict.authoritativeSource.evidenceArtifactPath}': ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    let contradictoryNoticeVerified = false;
    let contradictoryNoticeSha256Observed: string | null = null;
    try {
      const contraBuf = await readArtifact(conflict.contradictorySource.evidenceArtifactPath);
      contradictoryNoticeSha256Observed = createHash('sha256').update(contraBuf).digest('hex');
      const contraText = contraBuf.toString('utf8');

      const sortedContra = [...conflict.contradictoryNoticeNumbers].sort((a, b) => a - b);
      if (contradictoryNoticeSha256Observed !== conflict.contradictorySource.extractedTextSha256) {
        verificationErrors.push(
          `SHA-256 de ${conflict.contradictorySource.evidenceArtifactPath} (${contradictoryNoticeSha256Observed}) no coincide con el esperado (${conflict.contradictorySource.extractedTextSha256}).`,
        );
      } else if (!verifyTextContainsBallSequence(contraText, sortedContra)) {
        verificationErrors.push(
          `El texto preservado de la gacetilla contradictoria no contiene la secuencia esperada [${sortedContra.join(', ')}].`,
        );
      } else {
        contradictoryNoticeVerified = true;
      }
    } catch (err) {
      verificationErrors.push(
        `No se pudo leer/verificar la gacetilla contradictoria '${conflict.contradictorySource.evidenceArtifactPath}': ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    let verifiedStatus = conflict.status;
    let certaintyLevel = conflict.certaintyLevel;
    if (
      verificationErrors.length > 0 ||
      !authoritativeTextVerified ||
      !premioExtraSupportsAuthoritativeExtract ||
      !contradictoryNoticeVerified
    ) {
      verifiedStatus = 'unresolved';
      certaintyLevel = 'low_unresolved';
    } else if (conflict.authoritativeSource.originalPdfBinarySha256 === null) {
      verifiedStatus = 'resolved_in_content_pending_binary_pdf_sha256';
      certaintyLevel = 'medium_high_textual_extract_and_multiset_verified_binary_unhashed';
    } else {
      verifiedStatus = 'resolved_with_binary_hash';
      certaintyLevel = 'high_cryptographically_verified';
    }

    results.push({
      conflictId: conflict.conflictId,
      drawId: conflict.drawId,
      date: conflict.date,
      modality: conflict.modality,
      declaredStatus: conflict.status,
      verifiedStatus,
      certaintyLevel,
      csvNumbers: sortedCsv,
      authoritativeExtractNumbers: sortedAuth,
      contradictoryNoticeNumbers: [...conflict.contradictoryNoticeNumbers].sort((a, b) => a - b),
      premioExtraSupportsAuthoritativeExtract,
      authoritativeTextVerified,
      authoritativeTextSha256Observed,
      authoritativeTextSha256Expected: conflict.authoritativeSource.extractedTextSha256,
      contradictoryNoticeVerified,
      contradictoryNoticeSha256Observed,
      contradictoryNoticeSha256Expected: conflict.contradictorySource.extractedTextSha256,
      originalPdfBinarySha256: conflict.authoritativeSource.originalPdfBinarySha256,
      pageNumber: conflict.authoritativeSource.pageNumber,
      fileName: conflict.authoritativeSource.fileName,
      originalUrl: conflict.authoritativeSource.originalUrl,
      archiveCaptureUrl: conflict.authoritativeSource.archiveCaptureUrl ?? null,
      contradictoryUrl: conflict.contradictorySource.url,
      verificationErrors,
      openLimitation: conflict.openLimitation,
      resolutionRationale: conflict.resolutionRationale,
    });
  }

  return results;
}

export interface VerifyContrastCorpusOptions {
  repoRoot?: string;
  corpusSha256?: string | null;
  readEvidenceFile?: (relativePath: string) => Promise<Buffer>;
}

export async function verifyContrastCorpus(
  draws: NormalizedDraw[],
  corpus: ContrastCorpus,
  options?: VerifyContrastCorpusOptions,
): Promise<ContrastSummary> {
  const corpusValidation = validateContrastCorpus(corpus);

  const byDrawId = new Map<number, NormalizedDraw>();
  for (const draw of draws) {
    byDrawId.set(draw.drawId, draw);
  }

  const byTier: ContrastSummary['byTier'] = {
    official_primary: {
      recordsChecked: 0,
      modalityComparisons: 0,
      premioExtraMultisetsChecked: 0,
      corpusVsDatasetMismatches: 0,
    },
    official_partial: {
      recordsChecked: 0,
      modalityComparisons: 0,
      premioExtraMultisetsChecked: 0,
      corpusVsDatasetMismatches: 0,
    },
    secondary_archive: {
      recordsChecked: 0,
      modalityComparisons: 0,
      premioExtraMultisetsChecked: 0,
      corpusVsDatasetMismatches: 0,
    },
  };

  const mismatches: ContrastMismatch[] = [];
  const uniqueDraws = new Set<number>();
  const years = new Set<number>();
  let totalModalityComparisons = 0;
  let totalPremioExtraMultisetsChecked = 0;

  for (const record of corpus.records) {
    const tierKey: ContrastTier = VALID_TIER_SET.has(String(record.tier))
      ? record.tier
      : 'secondary_archive';
    const tierStats = byTier[tierKey];
    tierStats.recordsChecked += 1;
    if (Number.isInteger(record.drawId) && record.drawId > 0) {
      uniqueDraws.add(record.drawId);
    }
    if (typeof record.date === 'string' && /^\d{4}/.test(record.date)) {
      years.add(Number(record.date.slice(0, 4)));
    }

    const actual = byDrawId.get(record.drawId);
    if (!actual) {
      tierStats.corpusVsDatasetMismatches += 1;
      mismatches.push({
        drawId: record.drawId,
        tier: tierKey,
        field: 'drawId',
        expected: `presente (${record.date})`,
        actual: 'ausente en el dataset normalizado',
        sourceUrl: record.sourceUrl,
      });
      continue;
    }

    if (actual.date !== record.date) {
      tierStats.corpusVsDatasetMismatches += 1;
      mismatches.push({
        drawId: record.drawId,
        tier: tierKey,
        field: 'date',
        expected: record.date,
        actual: actual.date,
        sourceUrl: record.sourceUrl,
      });
    }

    for (const modality of QUINI6_CANONICAL_MODALITIES) {
      const expectedNums = record.modalities?.[modality];
      if (!expectedNums) continue;

      const sortedExpected = [...expectedNums].sort((a, b) => a - b);
      const actualNums = actual.modalities[modality].numbers;
      tierStats.modalityComparisons += 1;
      totalModalityComparisons += 1;

      if (!arraysEqual(sortedExpected, actualNums)) {
        tierStats.corpusVsDatasetMismatches += 1;
        mismatches.push({
          drawId: record.drawId,
          tier: tierKey,
          field: modality,
          expected: sortedExpected.join('-'),
          actual: actualNums.join('-'),
          sourceUrl: record.sourceUrl,
        });
      }
    }

    if (record.premioExtraMultiset) {
      const expectedMultiset = [...record.premioExtraMultiset].sort((a, b) => a - b);
      const derivedMultiset: number[] = [];
      for (const mod of DRAW_MODALITY_UNION_FOR_PREMIO_EXTRA) {
        derivedMultiset.push(...actual.modalities[mod].numbers);
      }
      derivedMultiset.sort((a, b) => a - b);
      tierStats.premioExtraMultisetsChecked += 1;
      totalPremioExtraMultisetsChecked += 1;

      if (!arraysEqual(expectedMultiset, derivedMultiset)) {
        tierStats.corpusVsDatasetMismatches += 1;
        mismatches.push({
          drawId: record.drawId,
          tier: tierKey,
          field: 'premio_extra_multiset',
          expected: expectedMultiset.join('-'),
          actual: derivedMultiset.join('-'),
          sourceUrl: record.sourceUrl,
        });
      }
    }
  }

  const documentaryConflicts = await verifyDocumentaryConflicts(draws, corpus, {
    repoRoot: options?.repoRoot,
    readEvidenceFile: options?.readEvidenceFile,
  });

  const sampleCoveragePercent =
    draws.length > 0 ? Number(((uniqueDraws.size / draws.length) * 100).toFixed(2)) : 0;

  return {
    comparisonScope: 'static_local_corpus_vs_csv',
    offlineStaticCorpusComparisonOnly: true,
    liveExternalHttpFetchesDuringRun: 0,
    corpusSha256: options?.corpusSha256 ?? null,
    totalRecordsChecked: corpus.records.length,
    uniqueDrawsVerified: uniqueDraws.size,
    sampleCoveragePercent,
    yearsCovered: [...years].sort((a, b) => a - b),
    corpusValidation,
    documentaryConflicts,
    byTier,
    reproducibilitySummary: corpusValidation.reproducibilityBreakdown,
    totalModalityComparisons,
    totalPremioExtraMultisetsChecked,
    corpusVsDatasetMismatchesCount: mismatches.length,
    mismatches,
  };
}
