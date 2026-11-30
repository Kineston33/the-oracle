import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { formatQuini6Ball, isValidIsoCalendarDate } from '../normalizer.ts';
import {
  QUINI6_BALL_MAX,
  QUINI6_BALL_MIN,
  QUINI6_BALLS_PER_MODALITY,
  QUINI6_CANONICAL_MODALITIES,
  QUINI6_EXCLUDED_MODALITIES,
} from '../types.ts';
import type { CanonicalModality, NormalizedDataset } from '../types.ts';
import {
  Q1_CANONICAL_MANIFEST_SHA256,
  Q1_CANONICAL_NORMALIZED_SHA256,
  Q1_EXPECTED_Q0_MANIFEST_VERSION,
  Q1_EXPECTED_Q0_SCHEMA_VERSION,
} from './types.ts';
import type { Q1InputVerification, ValidatedQ0Input } from './types.ts';

interface Q0ManifestShape {
  schemaVersion?: unknown;
  dataset?: unknown;
  rawArtifact?: {
    path?: unknown;
    sha256?: unknown;
    drawCount?: unknown;
    drawIdSpan?: { min?: unknown; max?: unknown };
    dateSpan?: { min?: unknown; max?: unknown };
  };
  canonicalArtifacts?: {
    normalizedDataset?: unknown;
  };
}

function isHexSha256(val: unknown): val is string {
  return typeof val === 'string' && /^[0-9a-f]{64}$/.test(val);
}

export class Q1InputValidationError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(`[Q1_ABORT:${code}] ${message}`);
    this.name = 'Q1InputValidationError';
    this.code = code;
  }
}

export interface ValidateInMemoryOptions {
  expectedSourceSha256?: string;
  expectedDrawCount?: number;
  expectedDrawIdSpan?: { min: number; max: number };
  expectedDateSpan?: { min: string; max: string };
}

export function validateNormalizedDatasetInMemory(
  rawObj: unknown,
  options?: ValidateInMemoryOptions,
): {
  dataset: NormalizedDataset;
  zeroBallCountObserved: Record<CanonicalModality, number>;
  fortyFiveBallCountObserved: Record<CanonicalModality, number>;
} {
  if (!rawObj || typeof rawObj !== 'object') {
    throw new Q1InputValidationError('invalid_json_root', 'El dataset normalizado debe ser un objeto JSON.');
  }
  const ds = rawObj as Partial<NormalizedDataset>;

  if (ds.schemaVersion !== Q1_EXPECTED_Q0_SCHEMA_VERSION) {
    throw new Q1InputValidationError(
      'invalid_schema_version',
      `Versión de esquema Q0 inválida: esperada '${Q1_EXPECTED_Q0_SCHEMA_VERSION}', recibida '${String(ds.schemaVersion)}'.`,
    );
  }
  if (ds.game !== 'quini6') {
    throw new Q1InputValidationError('invalid_game', `Juego inesperado: '${String(ds.game)}'.`);
  }
  if (
    !ds.ballDomain ||
    ds.ballDomain.min !== QUINI6_BALL_MIN ||
    ds.ballDomain.max !== QUINI6_BALL_MAX ||
    ds.ballDomain.zeroRepresentation?.integer !== 0 ||
    ds.ballDomain.zeroRepresentation?.display !== '00'
  ) {
    throw new Q1InputValidationError(
      'invalid_ball_domain',
      'Dominio de bolillas inválido: debe ser [0, 45] con representación oficial 0 -> "00".',
    );
  }
  if (ds.ballsPerModality !== QUINI6_BALLS_PER_MODALITY) {
    throw new Q1InputValidationError(
      'invalid_balls_per_modality',
      `Cantidad de bolillas por modalidad inválida: esperada 6, recibida '${String(ds.ballsPerModality)}'.`,
    );
  }
  if (
    !Array.isArray(ds.canonicalModalities) ||
    ds.canonicalModalities.length !== QUINI6_CANONICAL_MODALITIES.length ||
    !QUINI6_CANONICAL_MODALITIES.every((m, idx) => ds.canonicalModalities![idx] === m)
  ) {
    throw new Q1InputValidationError(
      'invalid_canonical_modalities',
      `Modalidades canónicas inválidas en cabecera del dataset: [${String(ds.canonicalModalities)}].`,
    );
  }
  if (
    !Array.isArray(ds.excludedModalities) ||
    !QUINI6_EXCLUDED_MODALITIES.every((m) => ds.excludedModalities!.includes(m))
  ) {
    throw new Q1InputValidationError(
      'missing_excluded_modalities',
      'El dataset normalizado debe declarar explícitamente la exclusión de pozo_extra y premio_extra.',
    );
  }
  if (!isHexSha256(ds.sourceSha256)) {
    throw new Q1InputValidationError(
      'invalid_source_sha256',
      `sourceSha256 inválido en dataset normalizado: '${String(ds.sourceSha256)}'.`,
    );
  }
  if (options?.expectedSourceSha256 && ds.sourceSha256 !== options.expectedSourceSha256) {
    throw new Q1InputValidationError(
      'source_sha256_mismatch',
      `sourceSha256 del dataset (${ds.sourceSha256}) no coincide con rawArtifact.sha256 del manifiesto (${options.expectedSourceSha256}).`,
    );
  }

  if (!Array.isArray(ds.draws) || ds.draws.length === 0) {
    throw new Q1InputValidationError('empty_draws', 'El dataset normalizado no contiene sorteos.');
  }
  if (ds.totalDraws !== ds.draws.length) {
    throw new Q1InputValidationError(
      'total_draws_mismatch',
      `totalDraws (${String(ds.totalDraws)}) no coincide con draws.length (${ds.draws.length}).`,
    );
  }
  if (options?.expectedDrawCount !== undefined && ds.totalDraws !== options.expectedDrawCount) {
    throw new Q1InputValidationError(
      'manifest_draw_count_mismatch',
      `totalDraws (${ds.totalDraws}) difiere de manifest.rawArtifact.drawCount (${options.expectedDrawCount}).`,
    );
  }

  const zeroBallCountObserved: Record<CanonicalModality, number> = {
    tradicional: 0,
    la_segunda: 0,
    revancha: 0,
    siempre_sale: 0,
  };
  const fortyFiveBallCountObserved: Record<CanonicalModality, number> = {
    tradicional: 0,
    la_segunda: 0,
    revancha: 0,
    siempre_sale: 0,
  };

  const canonicalSet = new Set<string>(QUINI6_CANONICAL_MODALITIES);

  for (let i = 0; i < ds.draws.length; i += 1) {
    const draw = ds.draws[i];
    if (!draw || !Number.isInteger(draw.drawId) || draw.drawId <= 0) {
      throw new Q1InputValidationError(
        'invalid_draw_id',
        `Sorteo índice ${i}: drawId inválido (${String(draw?.drawId)}).`,
      );
    }
    if (typeof draw.date !== 'string' || !isValidIsoCalendarDate(draw.date)) {
      throw new Q1InputValidationError(
        'invalid_draw_date',
        `Sorteo #${draw.drawId}: fecha ISO inválida (${String(draw.date)}).`,
      );
    }
    if (i > 0) {
      const prev = ds.draws[i - 1];
      if (draw.drawId <= prev.drawId) {
        throw new Q1InputValidationError(
          'non_increasing_draw_id',
          `Orden de drawId inválido: #${draw.drawId} tras #${prev.drawId}.`,
        );
      }
      if (draw.date <= prev.date) {
        throw new Q1InputValidationError(
          'non_monotonic_draw_date',
          `Orden temporal inválido: #${draw.drawId} (${draw.date}) no es posterior a #${prev.drawId} (${prev.date}).`,
        );
      }
    }

    if (!draw.modalities || typeof draw.modalities !== 'object') {
      throw new Q1InputValidationError(
        'incomplete_draw',
        `Sorteo #${draw.drawId}: objeto modalities faltante.`,
      );
    }

    const keys = Object.keys(draw.modalities);
    for (const k of keys) {
      if (!canonicalSet.has(k)) {
        throw new Q1InputValidationError(
          'forbidden_or_unknown_modality',
          `Sorteo #${draw.drawId}: modalidad no permitida o excluida ('${k}') presente en draws.modalities.`,
        );
      }
    }

    for (const mod of QUINI6_CANONICAL_MODALITIES) {
      const modEntry = draw.modalities[mod];
      if (!modEntry || !Array.isArray(modEntry.numbers)) {
        throw new Q1InputValidationError(
          'incomplete_draw',
          `Sorteo #${draw.drawId}: falta modalidad obligatoria '${mod}'.`,
        );
      }
      if (modEntry.numbers.length !== QUINI6_BALLS_PER_MODALITY) {
        throw new Q1InputValidationError(
          'wrong_ball_count',
          `Sorteo #${draw.drawId} (${mod}): se esperaban 6 bolillas, encontradas ${modEntry.numbers.length}.`,
        );
      }
      if (
        !Array.isArray(modEntry.formatted) ||
        modEntry.formatted.length !== QUINI6_BALLS_PER_MODALITY
      ) {
        throw new Q1InputValidationError(
          'invalid_formatted_balls',
          `Sorteo #${draw.drawId} (${mod}): arreglo formatted inválido.`,
        );
      }

      const seen = new Set<number>();
      for (let j = 0; j < QUINI6_BALLS_PER_MODALITY; j += 1) {
        const val = modEntry.numbers[j];
        if (!Number.isInteger(val) || val < QUINI6_BALL_MIN || val > QUINI6_BALL_MAX) {
          throw new Q1InputValidationError(
            'out_of_range_ball',
            `Sorteo #${draw.drawId} (${mod}): bolilla fuera de [0, 45] o no entera ('${String(val)}').`,
          );
        }
        if (seen.has(val)) {
          throw new Q1InputValidationError(
            'duplicate_ball_in_draw',
            `Sorteo #${draw.drawId} (${mod}): bolilla duplicada ${val}.`,
          );
        }
        seen.add(val);
        if (j > 0 && val <= modEntry.numbers[j - 1]) {
          throw new Q1InputValidationError(
            'unsorted_canonical_balls',
            `Sorteo #${draw.drawId} (${mod}): las bolillas no están en orden ascendente estricto.`,
          );
        }
        const expectedFmt = formatQuini6Ball(val);
        if (modEntry.formatted[j] !== expectedFmt) {
          throw new Q1InputValidationError(
            'formatted_mismatch',
            `Sorteo #${draw.drawId} (${mod}): formatted[${j}]='${String(modEntry.formatted[j])}' difiere de '${expectedFmt}'.`,
          );
        }
        if (val === 0) zeroBallCountObserved[mod] += 1;
        if (val === 45) fortyFiveBallCountObserved[mod] += 1;
      }
    }
  }

  const first = ds.draws[0];
  const last = ds.draws[ds.draws.length - 1];
  if (
    !ds.drawIdSpan ||
    ds.drawIdSpan.min !== first.drawId ||
    ds.drawIdSpan.max !== last.drawId
  ) {
    throw new Q1InputValidationError(
      'draw_id_span_mismatch',
      `drawIdSpan declarado (${JSON.stringify(ds.drawIdSpan)}) no coincide con [${first.drawId}, ${last.drawId}].`,
    );
  }
  if (!ds.dateSpan || ds.dateSpan.min !== first.date || ds.dateSpan.max !== last.date) {
    throw new Q1InputValidationError(
      'date_span_mismatch',
      `dateSpan declarado (${JSON.stringify(ds.dateSpan)}) no coincide con [${first.date}, ${last.date}].`,
    );
  }
  if (
    options?.expectedDrawIdSpan &&
    (ds.drawIdSpan.min !== options.expectedDrawIdSpan.min ||
      ds.drawIdSpan.max !== options.expectedDrawIdSpan.max)
  ) {
    throw new Q1InputValidationError(
      'manifest_draw_id_span_mismatch',
      `drawIdSpan difiere del manifiesto (${JSON.stringify(options.expectedDrawIdSpan)}).`,
    );
  }
  if (
    options?.expectedDateSpan &&
    (ds.dateSpan.min !== options.expectedDateSpan.min ||
      ds.dateSpan.max !== options.expectedDateSpan.max)
  ) {
    throw new Q1InputValidationError(
      'manifest_date_span_mismatch',
      `dateSpan difiere del manifiesto (${JSON.stringify(options.expectedDateSpan)}).`,
    );
  }

  return {
    dataset: ds as NormalizedDataset,
    zeroBallCountObserved,
    fortyFiveBallCountObserved,
  };
}

export interface LoadQ0InputOptions {
  repoRoot: string;
  manifestRelativePath?: string;
  normalizedRelativePath?: string;
  expectedManifestSha256?: string | null;
  expectedNormalizedSha256?: string | null;
  verifyRawCsvHash?: boolean;
}

export async function loadAndValidateQ0Dataset(
  options: LoadQ0InputOptions,
): Promise<ValidatedQ0Input> {
  const manifestRel = options.manifestRelativePath ?? 'research/quini6/manifest.json';
  const manifestAbs = path.resolve(options.repoRoot, manifestRel);
  const manifestBuf = await readFile(manifestAbs).catch((err) => {
    throw new Q1InputValidationError(
      'missing_manifest',
      `No se pudo leer el manifiesto Q0 '${manifestRel}': ${err instanceof Error ? err.message : String(err)}`,
    );
  });
  const manifestSha256 = createHash('sha256').update(manifestBuf).digest('hex');

  const expectedManifestSha =
    options.expectedManifestSha256 === undefined
      ? Q1_CANONICAL_MANIFEST_SHA256
      : options.expectedManifestSha256;

  if (expectedManifestSha !== null && manifestSha256 !== expectedManifestSha) {
    throw new Q1InputValidationError(
      'manifest_sha256_mismatch',
      `El SHA-256 observado del manifiesto '${manifestRel}' (${manifestSha256}) no coincide con el canónico esperado (${expectedManifestSha}).`,
    );
  }

  let manifest: Q0ManifestShape;
  try {
    manifest = JSON.parse(manifestBuf.toString('utf8')) as Q0ManifestShape;
  } catch (err) {
    throw new Q1InputValidationError(
      'invalid_manifest_json',
      `Manifiesto JSON inválido: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (manifest.schemaVersion !== Q1_EXPECTED_Q0_MANIFEST_VERSION) {
    throw new Q1InputValidationError(
      'invalid_manifest_version',
      `Versión de manifiesto inválida: esperada '${Q1_EXPECTED_Q0_MANIFEST_VERSION}', recibida '${String(manifest.schemaVersion)}'.`,
    );
  }
  if (manifest.dataset !== 'quini6') {
    throw new Q1InputValidationError(
      'invalid_manifest_dataset',
      `Dataset inesperado en manifiesto: '${String(manifest.dataset)}'.`,
    );
  }
  const rawShaManifest = manifest.rawArtifact?.sha256;
  const rawCsvRel = manifest.rawArtifact?.path;
  if (!isHexSha256(rawShaManifest) || typeof rawCsvRel !== 'string' || !rawCsvRel.trim()) {
    throw new Q1InputValidationError(
      'invalid_manifest_raw_artifact',
      'Falta rawArtifact.path o rawArtifact.sha256 válido en manifest.json.',
    );
  }

  const normalizedRel =
    options.normalizedRelativePath ??
    (typeof manifest.canonicalArtifacts?.normalizedDataset === 'string'
      ? manifest.canonicalArtifacts.normalizedDataset
      : 'research/quini6/normalized/quini6-draws.json');
  const normalizedAbs = path.resolve(options.repoRoot, normalizedRel);
  const normalizedBuf = await readFile(normalizedAbs).catch((err) => {
    throw new Q1InputValidationError(
      'missing_normalized_dataset',
      `No se pudo leer el dataset normalizado '${normalizedRel}': ${err instanceof Error ? err.message : String(err)}`,
    );
  });
  const normalizedDatasetSha256 = createHash('sha256').update(normalizedBuf).digest('hex');

  const expectedNormSha =
    options.expectedNormalizedSha256 === undefined
      ? Q1_CANONICAL_NORMALIZED_SHA256
      : options.expectedNormalizedSha256;

  if (expectedNormSha !== null && normalizedDatasetSha256 !== expectedNormSha) {
    throw new Q1InputValidationError(
      'normalized_sha256_mismatch',
      `El SHA-256 real de '${normalizedRel}' (${normalizedDatasetSha256}) no coincide con el esperado (${expectedNormSha}).`,
    );
  }

  const shouldCheckRawCsv = options.verifyRawCsvHash ?? true;
  let rawCsvSha256Observed: string | null = null;
  if (shouldCheckRawCsv) {
    const rawCsvAbs = path.resolve(options.repoRoot, rawCsvRel);
    const rawCsvBuf = await readFile(rawCsvAbs).catch((err) => {
      throw new Q1InputValidationError(
        'missing_raw_csv',
        `No se pudo leer el CSV bruto '${rawCsvRel}' para verificar SHA-256: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
    rawCsvSha256Observed = createHash('sha256').update(rawCsvBuf).digest('hex');
    if (rawCsvSha256Observed !== rawShaManifest) {
      throw new Q1InputValidationError(
        'raw_csv_sha256_mismatch',
        `El SHA-256 observado de '${rawCsvRel}' (${rawCsvSha256Observed}) no coincide con el SHA-256 declarado en el manifiesto (${rawShaManifest}).`,
      );
    }
  }

  let parsedNormalized: unknown;
  try {
    parsedNormalized = JSON.parse(normalizedBuf.toString('utf8')) as unknown;
  } catch (err) {
    throw new Q1InputValidationError(
      'invalid_normalized_json',
      `JSON inválido en '${normalizedRel}': ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const expectedDrawCount =
    typeof manifest.rawArtifact?.drawCount === 'number'
      ? manifest.rawArtifact.drawCount
      : undefined;
  const expectedDrawIdSpan =
    typeof manifest.rawArtifact?.drawIdSpan?.min === 'number' &&
    typeof manifest.rawArtifact?.drawIdSpan?.max === 'number'
      ? { min: manifest.rawArtifact.drawIdSpan.min, max: manifest.rawArtifact.drawIdSpan.max }
      : undefined;
  const expectedDateSpan =
    typeof manifest.rawArtifact?.dateSpan?.min === 'string' &&
    typeof manifest.rawArtifact?.dateSpan?.max === 'string'
      ? { min: manifest.rawArtifact.dateSpan.min, max: manifest.rawArtifact.dateSpan.max }
      : undefined;

  const { dataset, zeroBallCountObserved, fortyFiveBallCountObserved } =
    validateNormalizedDatasetInMemory(parsedNormalized, {
      expectedSourceSha256: rawShaManifest,
      expectedDrawCount,
      expectedDrawIdSpan,
      expectedDateSpan,
    });

  const verification: Q1InputVerification = {
    q0SchemaVersion: dataset.schemaVersion,
    q0ManifestSchemaVersion: Q1_EXPECTED_Q0_MANIFEST_VERSION,
    normalizedDatasetPath: normalizedRel,
    normalizedDatasetSha256,
    expectedNormalizedDatasetSha256: expectedNormSha,
    manifestPath: manifestRel,
    manifestSha256,
    expectedManifestSha256: expectedManifestSha,
    rawCsvPath: rawCsvRel,
    rawCsvSha256FromManifest: rawShaManifest,
    rawCsvSha256Observed,
    rawCsvIntegrityChecked: shouldCheckRawCsv,
    totalDraws: dataset.totalDraws,
    drawIdSpan: { ...dataset.drawIdSpan },
    dateSpan: { ...dataset.dateSpan },
    canonicalModalities: [...dataset.canonicalModalities],
    excludedModalitiesVerifiedAbsent: [...dataset.excludedModalities],
    zeroBallCountObserved,
    fortyFiveBallCountObserved,
  };

  return { dataset, verification };
}
