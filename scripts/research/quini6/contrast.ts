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
          } else if (
            typeof r.pdfMetadata.binaryArtifactPath !== 'string' ||
            !r.pdfMetadata.binaryArtifactPath.trim()
          ) {
            errors.push({
              code: 'unbacked_binary_sha256_declaration',
              recordIndex: idx,
              drawId,
              field: 'pdfMetadata.binaryArtifactPath',
              message: `Registro ${idx} (#${String(drawId)}): declara originalPdfBinarySha256 sin binaryArtifactPath preservado.`,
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

  if (Array.isArray(corpus.documentaryConflicts)) {
    for (let cIdx = 0; cIdx < corpus.documentaryConflicts.length; cIdx += 1) {
      const conflict = corpus.documentaryConflicts[cIdx];
      const auth = conflict?.authoritativeSource;
      if (auth && auth.originalPdfBinarySha256 !== null) {
        if (!isHexSha256(auth.originalPdfBinarySha256)) {
          errors.push({
            code: 'missing_pdf_metadata',
            recordIndex: cIdx,
            drawId: conflict.drawId,
            field: 'documentaryConflicts.authoritativeSource.originalPdfBinarySha256',
            message: `Conflicto documental ${conflict.conflictId}: SHA-256 binario de PDF inválido.`,
          });
        } else if (
          typeof auth.binaryArtifactPath !== 'string' ||
          !auth.binaryArtifactPath.trim()
        ) {
          errors.push({
            code: 'unbacked_binary_sha256_declaration',
            recordIndex: cIdx,
            drawId: conflict.drawId,
            field: 'documentaryConflicts.authoritativeSource.binaryArtifactPath',
            message: `Conflicto documental ${conflict.conflictId}: declara originalPdfBinarySha256 sin binaryArtifactPath preservado.`,
          });
        }
      }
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

type DocumentSectionKind = CanonicalModality | 'premio_extra' | 'next_draw_summary';

interface DetectedSectionHeading {
  kind: DocumentSectionKind;
  lineIndex: number;
  rawLine: string;
}

export interface SectionModalityVerificationResult {
  ok: boolean;
  extractedNumbers: number[];
  sectionText: string | null;
  reason?: string;
}

export interface VerifySectionModalityOptions {
  requireClosingBoundary?: boolean;
}

function isFootnoteLine(line: string): boolean {
  const clean = line.trim().replace(/^\|/, '').replace(/\*\*/g, '').trim();
  return /^\*?El pozo se acumula\b/i.test(clean);
}

function isPrizeTableClosingLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('|') && trimmed.endsWith('|')) return true;
  if (isFootnoteLine(trimmed)) return true;
  const clean = trimmed.replace(/\*\*/g, '').replace(/\*+$/, '').trim();
  return (
    /^PREMIO\s+POR\s+APUESTA\s*\$$/i.test(clean) ||
    /^VACANTE$/i.test(clean) ||
    /^APUESTAS\s+GANADORAS(?:\s+\d+)?$/i.test(clean)
  );
}

function detectSectionHeading(
  line: string,
  nextNonEmptyLine: string | null,
  seenSiempreSale: boolean,
): DocumentSectionKind | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('|') || trimmed.startsWith('*')) {
    return null;
  }

  const clean = trimmed.replace(/^#{1,6}\s*/, '').replace(/\*\*/g, '').trim();
  if (!clean) return null;

  // Reject prize-estimate summary lines like "Revancha: $3.950.000.000" or "Tradicional Primer Sorteo $7.800.000.000"
  if (/:\s*\$|\$\s*\d/.test(clean) && !/PR[ÓO]XIMO\s+POZO\s+ESTIMADO/i.test(clean)) {
    return null;
  }

  if (
    /^(?:TRADICIONAL\s+PRIMER\s+SORTEO|TRADICIONAL(?:\s+EL\s+PRIMERO)?|PRIMER\s+SORTEO)(?:\b|$)/i.test(
      clean,
    )
  ) {
    return 'tradicional';
  }
  if (
    /^(?:TRADICIONAL\s+LA\s+SEGUNDA(?:\s+DEL\s+QUINI)?|LA\s+SEGUNDA(?:\s+DEL\s+QUINI)?|SEGUNDA\s+VUELTA)(?:\b|$)/i.test(
      clean,
    )
  ) {
    return 'la_segunda';
  }
  if (/^(?:LA\s+)?REVANCHA(?:\b|$)/i.test(clean)) {
    return 'revancha';
  }
  if (/^(?:EL\s+QUINI\s+QUE\s+)?SIEMPRE\s+SALE(?:\b|$)/i.test(clean)) {
    return 'siempre_sale';
  }
  if (/^(?:PREMIO\s+EXTRA|POZO\s+EXTRA)(?:\b|$)/i.test(clean)) {
    return 'premio_extra';
  }
  if (
    seenSiempreSale &&
    /^POZO\s*\$$/i.test(clean) &&
    nextNonEmptyLine &&
    /^\$?200\.000\.000\b/.test(nextNonEmptyLine.replace(/\*\*/g, '').trim())
  ) {
    return 'premio_extra';
  }
  if (
    /^(?:PR[ÓO]XIMO\s+POZO\s+ESTIMADO|Cheque[áa]\s+los\s+pr[óo]ximos\s+pozos|Valor\s+de\s+la\s+apuesta|Fecha\s+de\s+caducidad|PR[ÓO]XIMO\s+SORTEO:|\$[\d.,]+\s+PR[ÓO]XIMO\s+POZO\s+ESTIMADO)/i.test(
      clean,
    )
  ) {
    return 'next_draw_summary';
  }
  return null;
}

function extractBallTokensFromSectionLines(sectionLines: string[]): number[] {
  const tokens: number[] = [];
  for (const rawLine of sectionLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (isFootnoteLine(trimmed)) continue;
    if (/^\|(?:\s*:?-+:?\s*\|)+\s*$/.test(trimmed)) continue;
    if (
      trimmed.startsWith('|') &&
      /(?:1°|2°|3°|Est[íi]mulo|POZO\s*\$|APUESTAS|PREMIO\s+POR|ACIERTOS|VACANTE|reglamento)/i.test(
        trimmed,
      )
    ) {
      continue;
    }

    const plainForHeaderCheck = trimmed.replace(/\*\*/g, '').trim();
    if (/^(?:APUESTAS\s+GANADORAS|ACIERTOS)(?:\s+\d+)*$/i.test(plainForHeaderCheck)) {
      continue;
    }

    const cleaned = trimmed
      .replace(/^#{1,6}\s*/, ' ')
      .replace(/\*\*|__/g, ' ')
      .replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ')
      .replace(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g, ' ')
      .replace(/\b\d{1,2}:\d{2}\b/g, ' ')
      .replace(/\b\d+\s*[°º](?!\w)/g, ' ')
      .replace(/\bQuini\s+6\b/gi, ' ')
      .replace(/\bart[íi]culo\s+\d+(?:\s*[°º])?(?!\w)/gi, ' ')
      .replace(/\b\d+\s+(?:aciertos?|n[úu]meros?|ganadores?)\b/gi, ' ')
      .replace(/\$\s*[\d.,]+/g, ' ')
      .replace(/\b\d{1,3}(?:\.\d{3})+(?:,\d+)?\b/g, ' ')
      .replace(/\b\d+,\d+\b/g, ' ');

    const matches = cleaned.match(/\b\d+\b/g) ?? [];
    for (const tok of matches) {
      tokens.push(Number(tok));
    }
  }
  return tokens;
}

export function verifySectionModalityBalls(
  text: string,
  modality: CanonicalModality,
  expectedNumbers: number[],
  options?: VerifySectionModalityOptions,
): SectionModalityVerificationResult {
  const lines = text.split(/\r?\n/);
  const headings: DetectedSectionHeading[] = [];
  let seenSiempreSale = false;

  for (let i = 0; i < lines.length; i += 1) {
    let nextNonEmptyLine: string | null = null;
    for (let j = i + 1; j < lines.length; j += 1) {
      if (lines[j].trim()) {
        nextNonEmptyLine = lines[j];
        break;
      }
    }
    const kind = detectSectionHeading(lines[i], nextNonEmptyLine, seenSiempreSale);
    if (kind) {
      if (kind === 'siempre_sale') seenSiempreSale = true;
      headings.push({ kind, lineIndex: i, rawLine: lines[i] });
    }
  }

  const targetMatches = headings.filter((h) => h.kind === modality);
  if (targetMatches.length === 0) {
    return {
      ok: false,
      extractedNumbers: [],
      sectionText: null,
      reason: `missing_section_boundary: encabezado de modalidad '${modality}' no encontrado.`,
    };
  }
  if (targetMatches.length > 1) {
    return {
      ok: false,
      extractedNumbers: [],
      sectionText: null,
      reason: `ambiguous_section_boundary: múltiples encabezados para '${modality}' (líneas ${targetMatches.map((m) => m.lineIndex + 1).join(', ')}).`,
    };
  }

  const targetHeading = targetMatches[0];
  const targetIdx = targetHeading.lineIndex;
  const targetPosInHeadings = headings.findIndex((h) => h.lineIndex === targetIdx);
  const prevHeading = targetPosInHeadings > 0 ? headings[targetPosInHeadings - 1] : null;
  const nextHeading =
    targetPosInHeadings < headings.length - 1 ? headings[targetPosInHeadings + 1] : null;

  // Determine start line, admitting PDF stream-reordered lead-in balls only strictly after the previous modality's prize table closed.
  let sectionStart = targetIdx;
  if (prevHeading !== null) {
    let lastClosingMarker = -1;
    let lastFootnote = -1;
    for (let i = prevHeading.lineIndex + 1; i < targetIdx; i += 1) {
      if (isFootnoteLine(lines[i])) lastFootnote = i;
      if (isPrizeTableClosingLine(lines[i])) lastClosingMarker = i;
    }
    const anchor = lastFootnote !== -1 ? lastFootnote : lastClosingMarker;
    if (anchor !== -1) {
      const hasCurrencyBetweenAnchorAndHeading = lines
        .slice(anchor + 1, targetIdx)
        .some((l) => /\$\s*\d|\b\d{1,3}(?:\.\d{3})+(?:,\d+)?\b/.test(l));
      if (!hasCurrencyBetweenAnchorAndHeading) {
        sectionStart = anchor + 1;
      }
    }
  } else if (modality === 'tradicional') {
    for (let i = targetIdx - 1; i >= 0; i -= 1) {
      if (/^SORTEO\s+REALIZADO\s+EL\b/i.test(lines[i].replace(/\*\*/g, '').trim())) {
        sectionStart = i + 1;
        break;
      }
    }
  }

  // Determine end line, stopping at footnote or end of current section's prize table so the next modality's pre-heading balls never leak in.
  const limit = nextHeading ? nextHeading.lineIndex : lines.length;
  let sectionEnd = limit;
  let hasClosingMarker = false;

  for (let i = targetIdx + 1; i < limit; i += 1) {
    if (isFootnoteLine(lines[i])) {
      sectionEnd = i + 1;
      hasClosingMarker = true;
      break;
    }
  }

  if (!hasClosingMarker) {
    let lastPrizeOrCurrencyLine = -1;
    for (let i = targetIdx + 1; i < limit; i += 1) {
      const trimmed = lines[i].trim();
      if (
        isPrizeTableClosingLine(trimmed) ||
        /\$\s*\d|\b\d{1,3}(?:\.\d{3})+(?:,\d+)?\b/.test(trimmed)
      ) {
        lastPrizeOrCurrencyLine = i;
      }
    }
    if (lastPrizeOrCurrencyLine !== -1) {
      sectionEnd = lastPrizeOrCurrencyLine + 1;
      hasClosingMarker = true;
    }
  }

  const requireClosing = options?.requireClosingBoundary ?? true;
  const hasExplicitClosingBoundary = nextHeading !== null || hasClosingMarker;
  const sectionText = lines.slice(sectionStart, sectionEnd).join('\n');

  if (requireClosing && !hasExplicitClosingBoundary) {
    return {
      ok: false,
      extractedNumbers: [],
      sectionText,
      reason: `missing_closing_section_boundary: la sección '${modality}' carece de delimitador de cierre explícito.`,
    };
  }

  const extractedNumbers = extractBallTokensFromSectionLines(lines.slice(sectionStart, sectionEnd));
  const sortedExpected = [...expectedNumbers].sort((a, b) => a - b);

  if (extractedNumbers.length !== sortedExpected.length) {
    return {
      ok: false,
      extractedNumbers,
      sectionText,
      reason: `section_ball_count_mismatch: se esperaban ${sortedExpected.length} bolillas en la sección '${modality}', pero se observaron ${extractedNumbers.length} ([${extractedNumbers.join(', ')}]).`,
    };
  }

  const sortedExtracted = [...extractedNumbers].sort((a, b) => a - b);
  if (!arraysEqual(sortedExtracted, sortedExpected)) {
    return {
      ok: false,
      extractedNumbers: sortedExtracted,
      sectionText,
      reason: `section_balls_mismatch: la sección '${modality}' contiene [${sortedExtracted.join(', ')}] en lugar de [${sortedExpected.join(', ')}].`,
    };
  }

  return {
    ok: true,
    extractedNumbers: sortedExtracted,
    sectionText,
  };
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
    const verificationWarnings: string[] = [];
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
    let authoritativeSectionVerified = false;
    let authoritativeSectionNumbersObserved: number[] = [];
    let authoritativeTextSha256Observed: string | null = null;
    try {
      const authBuf = await readArtifact(conflict.authoritativeSource.evidenceArtifactPath);
      authoritativeTextSha256Observed = createHash('sha256').update(authBuf).digest('hex');
      const authText = authBuf.toString('utf8');

      if (authoritativeTextSha256Observed !== conflict.authoritativeSource.extractedTextSha256) {
        verificationErrors.push(
          `SHA-256 de ${conflict.authoritativeSource.evidenceArtifactPath} (${authoritativeTextSha256Observed}) no coincide con el esperado (${conflict.authoritativeSource.extractedTextSha256}).`,
        );
      } else {
        const hasDrawId = authText.includes(String(conflict.drawId));
        const hasSignatory = conflict.authoritativeSource.signatories.some((sig) => {
          const surname = sig.split(',')[0]?.trim() ?? '';
          return surname.length > 0 && authText.includes(surname);
        });
        if (!hasDrawId || !hasSignatory) {
          verificationErrors.push(
            `El contenido de ${conflict.authoritativeSource.evidenceArtifactPath} no contiene el concurso o actuario esperados.`,
          );
        }

        const sectionCheck = verifySectionModalityBalls(authText, conflict.modality, sortedAuth, {
          requireClosingBoundary: true,
        });
        authoritativeSectionNumbersObserved = sectionCheck.extractedNumbers;
        authoritativeSectionVerified = sectionCheck.ok;
        if (!sectionCheck.ok) {
          verificationErrors.push(
            `Verificación por sección en extracto oficial fallida: ${sectionCheck.reason ?? 'sección inválida'}`,
          );
        } else if (hasDrawId && hasSignatory) {
          authoritativeTextVerified = true;
        }
      }
    } catch (err) {
      verificationErrors.push(
        `No se pudo leer/verificar el extracto preservado '${conflict.authoritativeSource.evidenceArtifactPath}': ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    let contradictoryNoticeVerified = false;
    let contradictorySectionVerified = false;
    let contradictorySectionNumbersObserved: number[] = [];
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
      } else {
        const contraSectionCheck = verifySectionModalityBalls(
          contraText,
          conflict.modality,
          sortedContra,
          { requireClosingBoundary: true },
        );
        contradictorySectionNumbersObserved = contraSectionCheck.extractedNumbers;
        contradictorySectionVerified = contraSectionCheck.ok;
        if (!contraSectionCheck.ok) {
          verificationErrors.push(
            `Verificación por sección en gacetilla contradictoria fallida: ${contraSectionCheck.reason ?? 'sección inválida'}`,
          );
        } else {
          contradictoryNoticeVerified = true;
        }
      }
    } catch (err) {
      verificationErrors.push(
        `No se pudo leer/verificar la gacetilla contradictoria '${conflict.contradictorySource.evidenceArtifactPath}': ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    // Binary PDF verification: only verify when actual non-empty binary bytes exist on disk and match the declared SHA-256.
    // A declared non-null SHA-256 without readable binary bytes NEVER grants high confidence, and SHA-256 alone never implies PKCS#7 signature validation.
    let binaryArtifactAvailable = false;
    let binaryHashVerified = false;
    let binarySha256Observed: string | null = null;
    const declaredBinarySha = conflict.authoritativeSource.originalPdfBinarySha256;
    const binaryPath = conflict.authoritativeSource.binaryArtifactPath ?? null;

    if (typeof binaryPath === 'string' && binaryPath.trim().length > 0) {
      try {
        const binBuf = await readArtifact(binaryPath);
        if (binBuf.byteLength === 0) {
          verificationWarnings.push(
            `El artefacto binario PDF '${binaryPath}' está vacío (0 bytes); no se puede verificar su SHA-256.`,
          );
        } else {
          binaryArtifactAvailable = true;
          binarySha256Observed = createHash('sha256').update(binBuf).digest('hex');
          if (declaredBinarySha === null) {
            verificationWarnings.push(
              `Artefacto binario '${binaryPath}' leído (${binarySha256Observed}), pero originalPdfBinarySha256 es null.`,
            );
          } else if (!isHexSha256(declaredBinarySha)) {
            verificationErrors.push(
              `originalPdfBinarySha256 declarado ('${String(declaredBinarySha)}') no tiene formato SHA-256 válido.`,
            );
          } else if (binarySha256Observed !== declaredBinarySha) {
            verificationErrors.push(
              `SHA-256 del binario PDF '${binaryPath}' (${binarySha256Observed}) no coincide con originalPdfBinarySha256 declarado (${declaredBinarySha}).`,
            );
          } else {
            binaryHashVerified = true;
          }
        }
      } catch (err) {
        verificationWarnings.push(
          `No se pudo leer el binario PDF '${binaryPath}' (${err instanceof Error ? err.message : String(err)}); no se concede verificación de hash binario.`,
        );
      }
    } else if (declaredBinarySha !== null) {
      verificationWarnings.push(
        `originalPdfBinarySha256 no nulo ('${String(declaredBinarySha)}') ignorado porque no existe artefacto binario PDF preservado para verificar sus bytes.`,
      );
    }

    const signatureVerified = false;
    const signatureVerificationStatus: DocumentaryConflictVerificationResult['signatureVerificationStatus'] =
      'not_implemented_in_q0';

    let verifiedStatus = conflict.status;
    let certaintyLevel = conflict.certaintyLevel;
    if (
      verificationErrors.length > 0 ||
      !authoritativeTextVerified ||
      !authoritativeSectionVerified ||
      !premioExtraSupportsAuthoritativeExtract ||
      !contradictoryNoticeVerified ||
      !contradictorySectionVerified
    ) {
      verifiedStatus = 'unresolved';
      certaintyLevel = 'low_unresolved';
    } else if (binaryArtifactAvailable && binaryHashVerified) {
      verifiedStatus = 'resolved_with_verified_binary_sha256_signature_unverified';
      certaintyLevel = 'high_binary_hash_verified_signature_unverified';
    } else {
      verifiedStatus = 'resolved_in_content_pending_binary_pdf_sha256';
      certaintyLevel = 'medium_high_textual_extract_and_multiset_verified_binary_unhashed';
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
      authoritativeSectionVerified,
      authoritativeSectionNumbersObserved,
      authoritativeTextSha256Observed,
      authoritativeTextSha256Expected: conflict.authoritativeSource.extractedTextSha256,
      contradictoryNoticeVerified,
      contradictorySectionVerified,
      contradictorySectionNumbersObserved,
      contradictoryNoticeSha256Observed,
      contradictoryNoticeSha256Expected: conflict.contradictorySource.extractedTextSha256,
      binaryArtifactAvailable,
      binaryHashVerified,
      binarySha256Observed,
      originalPdfBinarySha256: conflict.authoritativeSource.originalPdfBinarySha256,
      signatureVerified,
      signatureVerificationStatus,
      pageNumber: conflict.authoritativeSource.pageNumber,
      fileName: conflict.authoritativeSource.fileName,
      originalUrl: conflict.authoritativeSource.originalUrl,
      archiveCaptureUrl: conflict.authoritativeSource.archiveCaptureUrl ?? null,
      contradictoryUrl: conflict.contradictorySource.url,
      verificationErrors,
      verificationWarnings,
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
