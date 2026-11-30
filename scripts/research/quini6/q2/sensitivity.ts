import { QUINI6_CANONICAL_MODALITIES } from '../types.ts';
import type { Q0AuditReportShape } from './input.ts';
import { buildSeriesSequencesFromDataset } from './input.ts';
import { runAllPrimaryQ2Contrasts } from './simulation.ts';
import type {
  Q2SensitivityFindingSummary,
  Q2SensitivityResult,
  Q2ValidatedData,
} from './types.ts';
import {
  Q2_ALPHA,
  Q2_DEFAULT_MC_REPLICATES,
  Q2_DEFAULT_SEED,
  Q2_FAMILY_A_MIN_SIDE_DRAWS,
  Q2_FAMILY_B_MAX_LAG,
} from './types.ts';

export function summarizeQ0Findings(q0Audit: Q0AuditReportShape): Q2SensitivityFindingSummary {
  const byCode: Record<string, number> = {};
  const bySeverity: Record<string, number> = {};
  const drawIdSet = new Set<number>();

  for (const f of q0Audit.findings) {
    byCode[f.code] = (byCode[f.code] ?? 0) + 1;
    bySeverity[f.severity] = (bySeverity[f.severity] ?? 0) + 1;
    if (typeof f.drawId === 'number' && Number.isInteger(f.drawId)) {
      drawIdSet.add(f.drawId);
    }
  }

  const docConflictIds: number[] = [];
  for (const c of q0Audit.contrast?.documentaryConflicts ?? []) {
    if (typeof c.drawId === 'number' && Number.isInteger(c.drawId)) {
      docConflictIds.push(c.drawId);
    }
  }

  return {
    totalFindings: q0Audit.findings.length,
    fatalErrorCount: q0Audit.fatalErrorCount,
    warningCount: q0Audit.warningCount,
    infoCount: q0Audit.infoCount,
    byCode,
    bySeverity,
    uniqueDrawIdsInFindings: [...drawIdSet].sort((a, b) => a - b),
    documentaryConflictsCount: q0Audit.contrast?.documentaryConflicts?.length ?? 0,
    documentaryConflictDrawIds: [...new Set(docConflictIds)].sort((a, b) => a - b),
    corpusVsDatasetMismatchesCount: q0Audit.contrast?.corpusVsDatasetMismatchesCount ?? 0,
  };
}

export interface RunQ2SensitivityOptions {
  validated: Q2ValidatedData;
  q0AuditReport: Q0AuditReportShape;
  executeIfExecutable?: boolean;
  replicates?: number;
  rootSeed?: string;
  alpha?: number;
  minSideDraws?: number;
  maxLag?: number;
}

/**
 * Sección 6: Inspecciona `q0-audit-report.json` (`findings` y conflictos documentales).
 * Solo ejecuta sensibilidad si existen hallazgos accionables (`warning`/`error`) inequívocamente
 * vinculados a `drawId` específicos y sin inventar exclusiones ni alterar el corpus principal.
 */
export function evaluateAndRunQ2Sensitivity(
  options: RunQ2SensitivityOptions,
): Q2SensitivityResult {
  const {
    validated,
    q0AuditReport,
    executeIfExecutable = true,
    replicates = Q2_DEFAULT_MC_REPLICATES,
    rootSeed = Q2_DEFAULT_SEED,
    alpha = Q2_ALPHA,
    minSideDraws = Q2_FAMILY_A_MIN_SIDE_DRAWS,
    maxLag = Q2_FAMILY_B_MAX_LAG,
  } = options;

  const summary = summarizeQ0Findings(q0AuditReport);
  const validDrawIdSet = new Set(validated.q0Dataset.draws.map((d) => d.drawId));

  // Inspeccionar hallazgos de severidad warning o error dentro de findings.
  const actionableFindings = q0AuditReport.findings.filter(
    (f) => f.severity === 'error' || f.severity === 'fatal' || f.severity === 'warning',
  );

  if (actionableFindings.length === 0) {
    const infoCodes = Object.entries(summary.byCode)
      .map(([k, v]) => `${k}=${v}`)
      .join(', ');
    return {
      status: 'NO_EJECUTABLE',
      primaryCorpusPreservedIntact: true,
      q0AuditPath: validated.q0AuditPath,
      q0Verdict: q0AuditReport.verdict,
      q0IntegrityClean: q0AuditReport.integrityClean,
      findingsSummary: summary,
      excludedDrawIds: [],
      reason:
        `NO_EJECUTABLE: El informe Q0 ('${validated.q0AuditPath}') registra fatalErrorCount=${summary.fatalErrorCount}, ` +
        `warningCount=${summary.warningCount}, corpusVsDatasetMismatchesCount=${summary.corpusVsDatasetMismatchesCount}. ` +
        `Los ${summary.totalFindings} hallazgos en 'findings' (${infoCodes || 'ninguno'}) son exclusivamente notas informativas ` +
        `de calendario operativo (severity='info') asociadas a ${summary.uniqueDrawIdsInFindings.length} concursos válidos ` +
        `(feriados/contingencias de día de semana o pausas de calendario como ASPO 2020), NO observaciones de duda sobre los números sorteados. ` +
        `Además, las limitaciones documentales globales de Q0 (muestreo externo 89/1683, 18 PDFs 2026 sin SHA-256 binario en sandbox y 2 comunicados PAC inaccesibles) ` +
        `no figuran mapeadas por concurso en 'findings' como registros sospechosos, y el conflicto documental #3399 consta como 'resolved_in_content_pending_binary_pdf_sha256'. ` +
        `Excluir concursos válidos o inventar exclusiones sin correspondencia de anomalía documental violaría el protocolo Q2.`,
      sensitivityContrasts: null,
    };
  }

  // Verificar si todos los hallazgos accionables tienen drawId entero válido en el dataset.
  const unmapped = actionableFindings.filter(
    (f) => typeof f.drawId !== 'number' || !Number.isInteger(f.drawId) || !validDrawIdSet.has(f.drawId),
  );
  if (unmapped.length > 0) {
    return {
      status: 'NO_EJECUTABLE',
      primaryCorpusPreservedIntact: true,
      q0AuditPath: validated.q0AuditPath,
      q0Verdict: q0AuditReport.verdict,
      q0IntegrityClean: q0AuditReport.integrityClean,
      findingsSummary: summary,
      excludedDrawIds: [],
      reason:
        `NO_EJECUTABLE: Se detectaron ${actionableFindings.length} hallazgos accionables ('warning'/'error'), ` +
        `pero ${unmapped.length} carecen de un 'drawId' entero inequívoco presente en el corpus Q0.`,
      sensitivityContrasts: null,
    };
  }

  const excludedIds = [
    ...new Set(actionableFindings.map((f) => f.drawId as number)),
  ].sort((a, b) => a - b);

  const filteredDraws = validated.q0Dataset.draws.filter((d) => !excludedIds.includes(d.drawId));
  if (filteredDraws.length < 2 * minSideDraws) {
    return {
      status: 'NO_EJECUTABLE',
      primaryCorpusPreservedIntact: true,
      q0AuditPath: validated.q0AuditPath,
      q0Verdict: q0AuditReport.verdict,
      q0IntegrityClean: q0AuditReport.integrityClean,
      findingsSummary: summary,
      excludedDrawIds: excludedIds,
      reason:
        `NO_EJECUTABLE: Tras excluir ${excludedIds.length} concursos con hallazgos accionables restarían ${filteredDraws.length} concursos, ` +
        `insuficiente para el mínimo de puntos de corte (2*${minSideDraws}=${2 * minSideDraws}).`,
      sensitivityContrasts: null,
    };
  }

  if (!executeIfExecutable) {
    return {
      status: 'EJECUTABLE',
      primaryCorpusPreservedIntact: true,
      q0AuditPath: validated.q0AuditPath,
      q0Verdict: q0AuditReport.verdict,
      q0IntegrityClean: q0AuditReport.integrityClean,
      findingsSummary: summary,
      excludedDrawIds: excludedIds,
      reason: `EJECUTABLE (pre-chequeo): ${excludedIds.length} concursos inequívocos identificados en hallazgos accionables.`,
      sensitivityContrasts: null,
    };
  }

  const filteredDataset = {
    ...validated.q0Dataset,
    draws: filteredDraws,
  };
  const filteredSequences = buildSeriesSequencesFromDataset(filteredDataset);
  // Asegurar orden de series consistente sin mutar corpus primario
  for (const s of QUINI6_CANONICAL_MODALITIES) {
    if (!filteredSequences[s]) {
      throw new Error(`Falta serie filtrada ${s}`);
    }
  }
  const sensResult = runAllPrimaryQ2Contrasts({
    sequences: filteredSequences,
    rootSeed: `${rootSeed}:sensitivity`,
    replicates,
    alpha,
    minSideDraws,
    maxLag,
  });

  return {
    status: 'EJECUTABLE',
    primaryCorpusPreservedIntact: true,
    q0AuditPath: validated.q0AuditPath,
    q0Verdict: q0AuditReport.verdict,
    q0IntegrityClean: q0AuditReport.integrityClean,
    findingsSummary: summary,
    excludedDrawIds: excludedIds,
    reason:
      `EJECUTABLE: Sensibilidad secundaria ejecutada excluyendo ${excludedIds.length} concurso(s) inequívocos (${excludedIds.join(', ')}) ` +
      `sin modificar ni reemplazar el resultado primario sobre los ${validated.q0Dataset.draws.length} concursos íntegros. Nota: la exclusión de concursos intermedios compacta el índice ordinal de retardos en Familia B.`,
    sensitivityContrasts: sensResult.contrasts,
  };
}
