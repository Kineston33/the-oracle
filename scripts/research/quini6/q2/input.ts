import { createHash } from 'node:crypto';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';

import { QUINI6_CANONICAL_MODALITIES } from '../types.ts';
import type { NormalizedDataset } from '../types.ts';
import { Q1InputValidationError, loadAndValidateQ0Dataset } from '../q1/input-loader.ts';
import type { LoadQ0InputOptions } from '../q1/input-loader.ts';
import type { ExtractionSeries, Q2SeriesSequence, Q2ValidatedData } from './types.ts';

export interface Q0AuditReportShape {
  schemaVersion: string;
  generatedAt: string;
  source?: {
    path?: string;
    sha256?: string;
  };
  verdict: string;
  integrityClean: boolean;
  fatalErrorCount: number;
  warningCount: number;
  infoCount: number;
  findings: Array<{
    code: string;
    severity: string;
    drawId?: unknown;
    modality?: unknown;
    rowNumber?: unknown;
    message: string;
    details?: Record<string, unknown>;
  }>;
  contrast?: {
    corpusVsDatasetMismatchesCount?: number;
    documentaryConflicts?: Array<{
      conflictId?: string;
      drawId?: unknown;
      modality?: unknown;
      declaredStatus?: string;
      verifiedStatus?: string;
    }>;
  };
}

export function buildSeriesSequencesFromDataset(
  dataset: NormalizedDataset,
): Record<ExtractionSeries, Q2SeriesSequence> {
  const n = dataset.draws.length;
  const drawIds = new Int32Array(n);
  const years = new Int32Array(n);
  const dates = new Array<string>(n);

  for (let t = 0; t < n; t += 1) {
    drawIds[t] = dataset.draws[t].drawId;
    years[t] = dataset.draws[t].year;
    dates[t] = dataset.draws[t].date;
  }

  const result = {} as Record<ExtractionSeries, Q2SeriesSequence>;
  for (const series of QUINI6_CANONICAL_MODALITIES) {
    const drawsFlat = new Uint8Array(n * 6);
    for (let t = 0; t < n; t += 1) {
      const nums = dataset.draws[t].modalities[series].numbers;
      const off = t * 6;
      for (let k = 0; k < 6; k += 1) {
        drawsFlat[off + k] = nums[k];
      }
    }
    result[series] = {
      series,
      drawCount: n,
      drawsFlat,
      drawIds,
      dates,
      years,
    };
  }
  return result;
}

export interface LoadQ2InputsOptions extends LoadQ0InputOptions {
  q0AuditRelativePath?: string;
}

export async function loadAndValidateQ2Inputs(
  options: LoadQ2InputsOptions,
): Promise<{ validated: Q2ValidatedData; q0AuditReport: Q0AuditReportShape }> {
  // Determinar si el CSV bruto está presente en disco si el caller no forzó verifyRawCsvHash.
  // Si el archivo existe (caso estándar del repositorio), exigir validación SHA-256 estricta.
  let verifyRawCsvHash = options.verifyRawCsvHash;
  if (verifyRawCsvHash === undefined) {
    const manifestRel = options.manifestRelativePath ?? 'research/quini6/manifest.json';
    const manifestAbs = path.resolve(options.repoRoot, manifestRel);
    try {
      const mBuf = await readFile(manifestAbs, 'utf8');
      const mParsed = JSON.parse(mBuf) as { rawArtifact?: { path?: unknown } };
      if (typeof mParsed.rawArtifact?.path === 'string') {
        const rawAbs = path.resolve(options.repoRoot, mParsed.rawArtifact.path);
        await access(rawAbs);
        verifyRawCsvHash = true;
      } else {
        verifyRawCsvHash = true;
      }
    } catch {
      // Delegar el diagnóstico exacto fail-closed a loadAndValidateQ0Dataset de Q1
      verifyRawCsvHash = true;
    }
  }

  const q0Validated = await loadAndValidateQ0Dataset({
    repoRoot: options.repoRoot,
    manifestRelativePath: options.manifestRelativePath,
    normalizedRelativePath: options.normalizedRelativePath,
    expectedManifestSha256: options.expectedManifestSha256,
    expectedNormalizedSha256: options.expectedNormalizedSha256,
    verifyRawCsvHash,
  });

  const q0AuditRel = options.q0AuditRelativePath ?? 'research/quini6/audit/q0-audit-report.json';
  const q0AuditAbs = path.resolve(options.repoRoot, q0AuditRel);
  const q0AuditBuf = await readFile(q0AuditAbs).catch((err) => {
    throw new Q1InputValidationError(
      'missing_q0_audit_report',
      `No se pudo leer el informe Q0 '${q0AuditRel}': ${err instanceof Error ? err.message : String(err)}`,
    );
  });
  const q0AuditSha256 = createHash('sha256').update(q0AuditBuf).digest('hex');

  let q0AuditParsed: Q0AuditReportShape;
  try {
    q0AuditParsed = JSON.parse(q0AuditBuf.toString('utf8')) as Q0AuditReportShape;
  } catch (err) {
    throw new Q1InputValidationError(
      'invalid_q0_audit_json',
      `Informe Q0 JSON inválido en '${q0AuditRel}': ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (q0AuditParsed.schemaVersion !== q0Validated.verification.q0SchemaVersion) {
    throw new Q1InputValidationError(
      'q0_audit_schema_mismatch',
      `Versión de esquema de '${q0AuditRel}' (${String(q0AuditParsed.schemaVersion)}) difiere del dataset Q0 (${q0Validated.verification.q0SchemaVersion}).`,
    );
  }
  if (
    q0AuditParsed.source?.sha256 &&
    q0AuditParsed.source.sha256 !== q0Validated.verification.rawCsvSha256FromManifest
  ) {
    throw new Q1InputValidationError(
      'q0_audit_source_sha256_mismatch',
      `El SHA-256 fuente declarado en '${q0AuditRel}' (${q0AuditParsed.source.sha256}) difiere del manifiesto (${q0Validated.verification.rawCsvSha256FromManifest}).`,
    );
  }
  if (!Array.isArray(q0AuditParsed.findings)) {
    throw new Q1InputValidationError(
      'invalid_q0_audit_findings',
      `El informe Q0 '${q0AuditRel}' no contiene arreglo válido 'findings'.`,
    );
  }

  const seriesSequences = buildSeriesSequencesFromDataset(q0Validated.dataset);

  return {
    validated: {
      q0Verification: q0Validated.verification,
      q0Dataset: q0Validated.dataset,
      q0AuditPath: q0AuditRel,
      q0AuditSha256,
      seriesSequences,
    },
    q0AuditReport: q0AuditParsed,
  };
}
