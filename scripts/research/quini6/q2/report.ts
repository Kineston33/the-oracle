import { QUINI6_CANONICAL_MODALITIES, QUINI6_MODALITY_LABELS } from '../types.ts';
import { formatQ2ContrastSubSeed } from './simulation.ts';
import type {
  Q2AuditReport,
  Q2CalibrationAndPowerSummary,
  Q2ContrastResult,
  Q2PilotBenchmarkReport,
  Q2SensitivityResult,
  Q2ValidatedData,
  Q2Verdict,
} from './types.ts';
import type { Q0AuditReportShape } from './input.ts';
import {
  Q2_ALPHA,
  Q2_DEFAULT_CALIBRATION_NULL_DATASETS,
  Q2_DEFAULT_MC_REPLICATES,
  Q2_DEFAULT_POWER_REPLICATES,
  Q2_DEFAULT_SEED,
  Q2_FAMILY_A_MIN_SIDE_DRAWS,
  Q2_FAMILY_B_MAX_LAG,
  Q2_PROTOCOL_VERSION,
  Q2_SCHEMA_VERSION,
  Q2_SINGLE_CONTRAST_ALPHA,
} from './types.ts';

function fmt(n: number, digits = 6): string {
  return Number.isFinite(n) ? n.toFixed(digits) : 'NaN';
}

export function determineQ2Verdict(params: {
  validated: Q2ValidatedData;
  q0AuditReport: Q0AuditReportShape;
  replicates: number;
  minSideDraws: number;
  contrasts: Q2ContrastResult[];
  calibrationAndPower: Q2CalibrationAndPowerSummary;
}): { verdict: Q2Verdict; rationale: string } {
  const { validated, q0AuditReport, replicates, minSideDraws, contrasts, calibrationAndPower } = params;

  if (
    !q0AuditReport.integrityClean ||
    q0AuditReport.fatalErrorCount > 0 ||
    q0AuditReport.warningCount > 0 ||
    (q0AuditReport.contrast?.corpusVsDatasetMismatchesCount ?? 0) > 0
  ) {
    return {
      verdict: 'INDETERMINADO_POR_CALIDAD',
      rationale:
        'Existen fallas o inconsistencias de integridad en la base Q0 que impiden sostener un veredicto confirmatorio válido.',
    };
  }

  const drawCount = validated.q0Dataset.draws.length;
  const maxPowerAt150Conservative = Math.max(
    0,
    ...calibrationAndPower.powerScenarios
      .filter((s) => Math.abs(s.weight - 1.5) < 1e-9)
      .map((s) => s.powerAt000625),
  );

  if (
    replicates < Q2_DEFAULT_MC_REPLICATES ||
    drawCount < 2 * minSideDraws ||
    (calibrationAndPower.powerScenarios.length > 0 && maxPowerAt150Conservative < 0.25)
  ) {
    return {
      verdict: 'INDETERMINADO_POR_POTENCIA',
      rationale:
        `Resolución Monte Carlo, longitud de serie o potencia en escenarios sintéticos extremos (w=1.50, máx potencia a alpha/8=${maxPowerAt150Conservative.toFixed(3)}) ` +
        `insuficiente para emitir un veredicto confirmatorio concluyente (replicates=${replicates}, draws=${drawCount}).`,
    };
  }

  const significant = contrasts.filter((c) => c.significantAtGlobalHolmAlpha);
  if (significant.length > 0) {
    const desc = significant
      .map((c) => `${c.contrastId} (p_Holm=${c.holmAdjustedPValue.toFixed(6)})`)
      .join(', ');
    return {
      verdict: 'EVIDENCIA_DE_CAMBIO_ESTADISTICO',
      rationale:
        `Al menos uno de los 8 contrastes primarios (4 series de extracción × 2 familias) resultó significativo tras ` +
        `corrección global de Holm-Bonferroni (alpha=${Q2_ALPHA}): ${desc}. ` +
        `Esto indica evidencia estadística de heterogeneidad temporal o dependencia respecto de H0, pero NO demuestra manipulación física ni habilita predicción o ventaja de apuesta.`,
    };
  }

  return {
    verdict: 'SIN_EVIDENCIA_DE_CAMBIO_DETECTABLE',
    rationale:
      `Ninguno de los 8 contrastes primarios (4 series de extracción × Familias A y B) superó el umbral de significación ` +
      `tras calibración Monte Carlo (${replicates} réplicas por contraste) y corrección global de Holm-Bonferroni (alpha=${Q2_ALPHA}). ` +
      `Compatible empíricamente con estabilidad temporal y ausencia de dependencia serial detectable dentro de los límites de potencia medidos en la Sección 7; NO constituye prueba de aleatoriedad física absoluta.`,
  };
}

export function buildQ2AuditReport(params: {
  validated: Q2ValidatedData;
  q0AuditReport: Q0AuditReportShape;
  familyAObserved: Q2AuditReport['familyAObserved'];
  familyBObserved: Q2AuditReport['familyBObserved'];
  contrasts: Q2ContrastResult[];
  calibrationAndPower: Q2CalibrationAndPowerSummary;
  blockC: Q2AuditReport['blockCInterSeriesDescriptive'];
  familyD: Q2AuditReport['familyDCalendarSecondary'];
  sensitivity: Q2SensitivityResult;
  rootSeed?: string;
  replicates?: number;
  minSideDraws?: number;
  maxLag?: number;
  generatedAt?: string;
}): Q2AuditReport {
  const {
    validated,
    q0AuditReport,
    familyAObserved,
    familyBObserved,
    contrasts,
    calibrationAndPower,
    blockC,
    familyD,
    sensitivity,
    rootSeed = Q2_DEFAULT_SEED,
    replicates = Q2_DEFAULT_MC_REPLICATES,
    minSideDraws = Q2_FAMILY_A_MIN_SIDE_DRAWS,
    maxLag = Q2_FAMILY_B_MAX_LAG,
  } = params;

  const zeroBallCountObserved = {} as Record<(typeof QUINI6_CANONICAL_MODALITIES)[number], number>;
  const fortyFiveBallCountObserved = {} as Record<(typeof QUINI6_CANONICAL_MODALITIES)[number], number>;

  for (const s of QUINI6_CANONICAL_MODALITIES) {
    const flat = validated.seriesSequences[s].drawsFlat;
    let c0 = 0;
    let c45 = 0;
    for (let i = 0; i < flat.length; i += 1) {
      if (flat[i] === 0) c0 += 1;
      if (flat[i] === 45) c45 += 1;
    }
    zeroBallCountObserved[s] = c0;
    fortyFiveBallCountObserved[s] = c45;
  }

  const verdictInfo = determineQ2Verdict({
    validated,
    q0AuditReport,
    replicates,
    minSideDraws,
    contrasts,
    calibrationAndPower,
  });

  const draws = validated.q0Dataset.draws;
  return {
    schemaVersion: Q2_SCHEMA_VERSION,
    protocolVersion: Q2_PROTOCOL_VERSION,
    generatedAt: params.generatedAt ?? new Date().toISOString(),
    runMode: 'FULL_CONFIRMATORY',
    confirmatory: true,
    predictionGenerated: false,
    numberRecommendationsGenerated: false,
    liveExternalHttpFetchesDuringRun: 0,
    scientificNotice:
      'Auditoría científica Q2 (estabilidad temporal, quiebres estructurales y dependencia serial) sobre las cuatro series de extracción por concurso de Quini 6. Prohibida toda predicción, ranking o recomendación de apuestas.',
    normalizationAndOrderNote:
      'El orden ascendente de las 6 bolillas en el CSV/JSON canónico es estrictamente una normalización de representación (00 preservado como entero 0; dominio [0, 45]); NO representa orden físico de caída y nunca se estudian posiciones físicas de extracción.',
    inputs: {
      q0SchemaVersion: validated.q0Verification.q0SchemaVersion,
      q0ManifestSchemaVersion: validated.q0Verification.q0ManifestSchemaVersion,
      manifestPath: validated.q0Verification.manifestPath,
      manifestSha256: validated.q0Verification.manifestSha256,
      expectedManifestSha256: validated.q0Verification.expectedManifestSha256,
      normalizedDatasetPath: validated.q0Verification.normalizedDatasetPath,
      normalizedDatasetSha256: validated.q0Verification.normalizedDatasetSha256,
      expectedNormalizedDatasetSha256: validated.q0Verification.expectedNormalizedDatasetSha256,
      rawCsvPath: validated.q0Verification.rawCsvPath,
      rawCsvSha256FromManifest: validated.q0Verification.rawCsvSha256FromManifest,
      rawCsvSha256Observed: validated.q0Verification.rawCsvSha256Observed,
      rawCsvIntegrityChecked: validated.q0Verification.rawCsvIntegrityChecked,
      q0AuditPath: validated.q0AuditPath,
      q0AuditSha256: validated.q0AuditSha256,
      totalDraws: draws.length,
      drawIdSpan: {
        min: draws[0].drawId,
        max: draws[draws.length - 1].drawId,
      },
      dateSpan: {
        min: draws[0].date,
        max: draws[draws.length - 1].date,
      },
      extractionSeries: [...QUINI6_CANONICAL_MODALITIES],
      excludedDerivedSeriesVerifiedAbsent: ['pozo_extra', 'premio_extra'],
      zeroBallCountObserved,
      fortyFiveBallCountObserved,
    },
    simulationConfig: {
      rootSeed,
      prngAlgorithm: 'xoshiro128**',
      prngVersion: 'xoshiro128**-splitmix32-sha256-v1',
      samplingAlgorithm: contrasts[0]?.samplingAlgorithm ?? 'partial-fisher-yates-without-replacement-modulo-rejection-v1',
      alpha: Q2_ALPHA,
      singleContrastBonferroniReferenceAlpha: Q2_SINGLE_CONTRAST_ALPHA,
      mcReplicatesPerContrast: replicates,
      calibrationNullDatasetsPerContrast: calibrationAndPower.nullDatasetsPerContrast,
      powerReplicatesPerScenario: calibrationAndPower.powerReplicatesPerScenario,
      familyAMinSideDraws: minSideDraws,
      familyBMaxLag: maxLag,
      globalMultiplicityMethod: 'holm_bonferroni_global_8_contrasts',
    },
    familyAObserved,
    familyBObserved,
    primaryMultiplicity: {
      method: 'holm_bonferroni_global_8_contrasts',
      alpha: Q2_ALPHA,
      totalContrasts: 8,
      contrasts,
      anySignificantAfterGlobalHolm: contrasts.some((c) => c.significantAtGlobalHolmAlpha),
    },
    calibrationAndPower,
    blockCInterSeriesDescriptive: blockC,
    familyDCalendarSecondary: familyD,
    sensitivity,
    verdict: verdictInfo.verdict,
    verdictRationale: verdictInfo.rationale,
    limitations: [
      'La ausencia de evidencia detectable (SIN_EVIDENCIA_DE_CAMBIO_DETECTABLE) NO demuestra aleatoriedad física absoluta ni garantiza invariancia futura.',
      'Una eventual detección estadística (EVIDENCIA_DE_CAMBIO_ESTADISTICO) NO demostraría manipulación física ni habilitaría ventaja predictiva o estrategias de apuesta.',
      'Las cuatro series por concurso (tradicional, la_segunda, revancha, siempre_sale) comparten el mismo concurso y contexto operativo; son series de extracción de un mismo evento y no constituyen extracciones independientes entre sí.',
      'Los efectos sutiles (ej. desplazamientos marginales w=1.10 en una única bolilla sobre N=1.683) se encuentran por debajo del umbral de detección confiable del instrumento según las curvas de potencia de la Sección 7.',
      'La cobertura externa documental en Q0 v1.1.0 es estratificada (89/1683 concursos = 5,29%), con 2 comunicados PAC inaccesibles (#3136 y #3267) y 18 PDFs de 2026 sin SHA-256 binario en sandbox.',
      'La calibración marginal y potencia (Sección 7) utilizan una distribución nula de referencia de R=20.000 réplicas por contraste en lugar de 31.000×20.000 simulaciones anidadas; tanto el error binomial externo (Wilson 95%) como el error estándar Monte Carlo de referencia se informan explícitamente.',
    ],
  };
}

export function renderQ2ReportMarkdown(report: Q2AuditReport): string {
  const lines: string[] = [];
  lines.push(`# Quini 6 — Informe Técnico Q2 (${report.protocolVersion})`);
  lines.push('');
  lines.push(`- **Esquema:** \`${report.schemaVersion}\` | **Protocolo:** \`${report.protocolVersion}\``);
  lines.push(`- **Generado:** \`${report.generatedAt}\``);
  lines.push(`- **Modo de ejecución:** \`${report.runMode}\` (\`confirmatory=${String(report.confirmatory)}\`)`);
  lines.push(`- **Veredicto:** **\`${report.verdict}\`**`);
  lines.push(`- **Banderas obligatorias:** \`predictionGenerated=${String(report.predictionGenerated)}\`, \`numberRecommendationsGenerated=${String(report.numberRecommendationsGenerated)}\`, \`liveExternalHttpFetchesDuringRun=${report.liveExternalHttpFetchesDuringRun}\``);
  lines.push('');
  lines.push('> **Aviso científico:** ' + report.scientificNotice);
  lines.push('');
  lines.push('## 1. Integridad de entradas Q0 y convenciones de serie');
  lines.push('');
  lines.push(`- **Corpus:** ${report.inputs.totalDraws} concursos (\`#${report.inputs.drawIdSpan.min}..#${report.inputs.drawIdSpan.max}\`, \`${report.inputs.dateSpan.min}..${report.inputs.dateSpan.max}\`)`);
  lines.push(`- **Manifiesto Q0 SHA-256:** \`${report.inputs.manifestSha256}\``);
  lines.push(`- **Dataset normalizado SHA-256:** \`${report.inputs.normalizedDatasetSha256}\``);
  lines.push(`- **CSV bruto SHA-256 (verificado=${String(report.inputs.rawCsvIntegrityChecked)}):** \`${report.inputs.rawCsvSha256Observed ?? 'N/D'}\``);
  lines.push(`- **Informe Q0 SHA-256:** \`${report.inputs.q0AuditSha256}\``);
  lines.push(`- **Series de extracción por concurso:** ${report.inputs.extractionSeries.map((s) => `\`${s}\``).join(', ')} (excluidos derivados \`${report.inputs.excludedDerivedSeriesVerifiedAbsent.join('`, `')}\`).`);
  lines.push(`- **Nota de representación:** ${report.normalizationAndOrderNote}`);
  lines.push('');
  lines.push('## 2. Veredicto y justificación');
  lines.push('');
  lines.push(report.verdictRationale);
  lines.push('');
  lines.push('## 3. Contrastes primarios confirmatorios (8 contrastes × Holm-Bonferroni global, α = 0.05)');
  lines.push('');
  lines.push(
    `Semilla raíz \`${report.simulationConfig.rootSeed}\`, PRNG \`${report.simulationConfig.prngAlgorithm}\`, ` +
      `muestreo \`${report.simulationConfig.samplingAlgorithm}\`, ` +
      `R = ${report.simulationConfig.mcReplicatesPerContrast.toLocaleString('en-US')} réplicas por contraste.`,
  );
  lines.push('');
  lines.push('| Contraste | Serie de extracción | Familia | Estadístico obs. | Excedencias B/R | p_MC crudo | SE(B/R) | IC Wilson 95% | p_Holm global (m=8) | Sig. α=0.05 |');
  lines.push('|---|---|---|---:|---:|---:|---:|---|---:|:---:|');
  for (const c of report.primaryMultiplicity.contrasts) {
    const ci = `[${fmt(c.mcEstimate.ci95[0], 5)}, ${fmt(c.mcEstimate.ci95[1], 5)}]`;
    lines.push(
      `| \`${c.contrastId}\` | ${QUINI6_MODALITY_LABELS[c.series]} | ${c.family} | ${fmt(c.observedStatistic, 4)} | ${c.mcEstimate.exceedances}/${c.mcEstimate.replicates} | ${fmt(c.rawMcPValue, 6)} | ${fmt(c.mcEstimate.standardError, 6)} | ${ci} | ${fmt(c.holmAdjustedPValue, 6)} | ${c.significantAtGlobalHolmAlpha ? 'Sí' : 'No'} |`,
    );
  }
  lines.push('');
  lines.push('### Metadatos descriptivos de los máximos observados (no inferenciales)');
  lines.push('');
  for (const s of QUINI6_CANONICAL_MODALITIES) {
    const fa = report.familyAObserved[s];
    const fb = report.familyBObserved[s];
    lines.push(
      `- **${s}**: Familia A argmax descriptivo en n_L=${fa.descriptiveArgmaxOnly.cutpointLeftCount} (\`#${fa.descriptiveArgmaxOnly.leftEndDrawId} ${fa.descriptiveArgmaxOnly.leftEndDate}\` | \`#${fa.descriptiveArgmaxOnly.rightStartDrawId} ${fa.descriptiveArgmaxOnly.rightStartDate}\`), bolilla mayor contribución=\`${fa.descriptiveArgmaxOnly.topContributingBallFormatted}\`; Familia B argmax descriptivo \`${fb.descriptiveArgmaxOnly.signal}\` retardo ${fb.descriptiveArgmaxOnly.lag} (r=${fmt(fb.descriptiveArgmaxOnly.pearsonR, 5)}, Z=${fmt(fb.descriptiveArgmaxOnly.zScore, 4)}), pares indefinidos/varianza cero=${fb.undefinedOrZeroVarianceCount}/${fb.signalLagPairsEvaluated}.`,
    );
  }
  lines.push('');
  lines.push('## 4. Calibración marginal y potencia empírica (Sección 7)');
  lines.push('');
  lines.push(report.calibrationAndPower.calibrationMethodNote);
  lines.push('');
  lines.push('### 4.1 Calibración marginal bajo H0 (2.000 datasets nulos por contraste)');
  lines.push('');
  lines.push('| Contraste | FPR obs. (α=0.05) | IC Wilson 95% (0.05) | FPR obs. (α/8=0.00625) | IC Wilson 95% (0.00625) |');
  lines.push('|---|---:|---|---:|---|');
  for (const row of report.calibrationAndPower.marginalCalibration) {
    lines.push(
      `| \`${row.contrastId}\` | ${fmt(row.empiricalFprAt005, 4)} (${row.falsePositivesAt005}/${row.nullDatasetsEvaluated}) | [${fmt(row.fprCi95At005[0], 4)}, ${fmt(row.fprCi95At005[1], 4)}] | ${fmt(row.empiricalFprAt000625, 4)} (${row.falsePositivesAt000625}/${row.nullDatasetsEvaluated}) | [${fmt(row.fprCi95At000625[0], 4)}, ${fmt(row.fprCi95At000625[1], 4)}] |`,
    );
  }
  lines.push('');
  lines.push('### 4.2 Potencia en los 15 escenarios sintéticos alternativos');
  lines.push('');
  lines.push('| Escenario | Tipo | Familia evaluada | Peso | Potencia (α=0.05) | IC Wilson 95% (0.05) | Potencia (α/8=0.00625) | IC Wilson 95% (0.00625) |');
  lines.push('|---|---|---|---:|---:|---|---:|---|');
  for (const sc of report.calibrationAndPower.powerScenarios) {
    lines.push(
      `| \`${sc.scenarioId}\` | ${sc.alternativeType} | ${sc.evaluatedContrastFamily} | ${sc.weight.toFixed(2)} | ${fmt(sc.powerAt005, 4)} (${sc.rejectionsAt005}/${sc.replicates}) | [${fmt(sc.powerCi95At005[0], 4)}, ${fmt(sc.powerCi95At005[1], 4)}] | ${fmt(sc.powerAt000625, 4)} (${sc.rejectionsAt000625}/${sc.replicates}) | [${fmt(sc.powerCi95At000625[0], 4)}, ${fmt(sc.powerCi95At000625[1], 4)}] |`,
    );
  }
  lines.push('');
  lines.push('## 5. Bloque C — Coincidencias inter-serie dentro del mismo concurso (estrictamente descriptivo)');
  lines.push('');
  lines.push(`- **p-valores calculados:** \`false\` | **Afirmación de independencia/dependencia:** \`false\``);
  lines.push(`- **Referencia matemática pura:** \`36/46 = ${fmt(report.blockCInterSeriesDescriptive.mathematicalUniformIndependenceReference, 4)}\`. ${report.blockCInterSeriesDescriptive.referenceInterpretationNote}`);
  lines.push('');
  lines.push('| Pareja de series | Media coinc. | DE | Mín..Máx | Histograma (0..6) |');
  lines.push('|---|---:|---:|:---:|---|');
  for (const p of report.blockCInterSeriesDescriptive.pairs) {
    const hist = p.overlapHistogram.map((h) => `${h.overlap}:${h.observedDraws}`).join(' ');
    lines.push(
      `| \`${p.seriesA}\` vs \`${p.seriesB}\` | ${fmt(p.meanOverlap, 4)} | ${fmt(p.sdOverlap, 4)} | ${p.minOverlap}..${p.maxOverlap} | ${hist} |`,
    );
  }
  lines.push('');
  lines.push('## 6. Familia D — Evolución descriptiva por períodos naturales del calendario');
  lines.push('');
  lines.push(report.familyDCalendarSecondary.methodologyNote);
  lines.push('');
  lines.push('| Métrica | Media global | DE global | η² entre años | Rango estandarizado de medias anuales |');
  lines.push('|---|---:|---:|---:|---:|');
  for (const es of report.familyDCalendarSecondary.effectSizes) {
    lines.push(
      `| ${es.labelEs} | ${fmt(es.globalMean, 4)} | ${fmt(es.globalSd, 4)} | ${fmt(es.etaSquaredAcrossYears, 5)} | ${fmt(es.standardizedYearMeanSpan, 4)} (${es.minYearMean.year}→${es.maxYearMean.year}) |`,
    );
  }
  lines.push('');
  lines.push('## 7. Auditoría de calidad Q0 y sensibilidad');
  lines.push('');
  lines.push(`- **Estado sensibilidad:** \`${report.sensitivity.status}\``);
  lines.push(`- **Corpus principal preservado intacto:** \`${String(report.sensitivity.primaryCorpusPreservedIntact)}\``);
  lines.push(`- **Resumen findings Q0:** total=${report.sensitivity.findingsSummary.totalFindings} (error=${report.sensitivity.findingsSummary.fatalErrorCount}, warning=${report.sensitivity.findingsSummary.warningCount}, info=${report.sensitivity.findingsSummary.infoCount}; mismatches=${report.sensitivity.findingsSummary.corpusVsDatasetMismatchesCount}).`);
  lines.push(`- **Razón:** ${report.sensitivity.reason}`);
  lines.push('');
  lines.push('## 8. Limitaciones y alcance');
  lines.push('');
  for (const lim of report.limitations) {
    lines.push(`- ${lim}`);
  }
  lines.push('');
  return lines.join('\n');
}

export function renderQ2PilotBenchmarkMarkdown(pilot: Q2PilotBenchmarkReport): string {
  const lines: string[] = [];
  lines.push(`# PILOTO TÉCNICO NO CONFIRMATORIO — Quini 6 Q2 (${pilot.protocolVersion})`);
  lines.push('');
  lines.push(`> **ESTADO:** \`${pilot.verdict}\` | \`confirmatory=${String(pilot.confirmatory)}\` | \`historicalConfirmatoryExecuted=${String(pilot.historicalConfirmatoryExecuted)}\``);
  lines.push('');
  lines.push(pilot.pilotNotice);
  lines.push('');
  lines.push('## Validación fail-closed de entradas Q0');
  lines.push('');
  lines.push(`- **Concursos verificados:** ${pilot.q0IntegrityVerified.totalDraws} (\`#${pilot.q0IntegrityVerified.drawIdSpan.min}..#${pilot.q0IntegrityVerified.drawIdSpan.max}\`, \`${pilot.q0IntegrityVerified.dateSpan.min}..${pilot.q0IntegrityVerified.dateSpan.max}\`)`);
  lines.push(`- **Manifiesto SHA-256:** \`${pilot.q0IntegrityVerified.manifestSha256}\``);
  lines.push(`- **Dataset normalizado SHA-256:** \`${pilot.q0IntegrityVerified.normalizedDatasetSha256}\``);
  lines.push(`- **CSV bruto SHA-256:** \`${pilot.q0IntegrityVerified.rawCsvSha256Observed ?? 'N/D'}\``);
  lines.push(`- **Pre-chequeo sensibilidad Q0:** \`${pilot.q0IntegrityVerified.sensitivityPrecheckStatus}\``);
  lines.push('');
  lines.push('## Medición del piloto sintético (N=' + pilot.pilotConfig.drawLengthPerSyntheticSeries + ')');
  lines.push('');
  lines.push(`- **Réplicas piloto por familia:** ${pilot.pilotConfig.pilotMcReplicatesPerFamily}`);
  lines.push(`- **Calibración nula piloto por contraste:** ${pilot.pilotConfig.pilotNullCalibrationDraws}`);
  lines.push(`- **Potencia piloto por escenario:** ${pilot.pilotConfig.pilotPowerReplicatesPerScenario}`);
  lines.push(`- **Familia A:** ${pilot.measuredTimingsMs.familyAPilotTotalMs.toFixed(1)} ms (${pilot.measuredTimingsMs.familyAMsPerReplicate.toFixed(4)} ms/réplica)`);
  lines.push(`- **Familia B:** ${pilot.measuredTimingsMs.familyBPilotTotalMs.toFixed(1)} ms (${pilot.measuredTimingsMs.familyBMsPerReplicate.toFixed(4)} ms/réplica)`);
  lines.push(`- **Calibración + potencia piloto:** ${pilot.measuredTimingsMs.calibrationAndPowerPilotMs.toFixed(1)} ms`);
  lines.push(`- **Duración total del piloto:** ${pilot.measuredTimingsMs.totalPilotRuntimeMs.toFixed(1)} ms`);
  lines.push('');
  lines.push('## Proyección estimada de corrida completa registrada');
  lines.push('');
  lines.push(`- **8 contrastes primarios × 20.000 réplicas (160.000):** ~${pilot.projectedFullRunEstimate.estimatedPrimary8x20kSeconds.toFixed(1)} s`);
  lines.push(`- **Sección 7 completa (8×20.000 ref + 8×2.000 nulos + 15×1.000 potencia):** ~${pilot.projectedFullRunEstimate.estimatedSection7CalibrationAndPowerSeconds.toFixed(1)} s`);
  lines.push(`- **Total estimado corrida manual completa:** ~${pilot.projectedFullRunEstimate.estimatedTotalFullRunSeconds.toFixed(1)} s (~${pilot.projectedFullRunEstimate.estimatedTotalFullRunMinutes.toFixed(2)} min)`);
  lines.push('');
  return lines.join('\n');
}

export function renderQ2ProtocolImplementationMarkdown(): string {
  const lines: string[] = [];
  lines.push(`# Implementación del Protocolo Científico Quini 6 — Fase Q2 (${Q2_PROTOCOL_VERSION})`);
  lines.push('');
  lines.push(`- **Esquema de salida:** \`${Q2_SCHEMA_VERSION}\``);
  lines.push(`- **Semilla raíz registrada:** \`${Q2_DEFAULT_SEED}\``);
  lines.push(`- **Nivel de significación global (FWER):** \`alpha = ${Q2_ALPHA}\` (referencia conservadora individual \`alpha/8 = ${Q2_SINGLE_CONTRAST_ALPHA}\`)`);
  lines.push(`- **PRNG y muestreo:** \`xoshiro128**\` (\`scripts/research/quini6/q1/prng.ts\`) y muestreo parcial Fisher-Yates sin reemplazo sin sesgo de módulo (\`sampleSixFromFortySixInto\`).`);
  lines.push('');
  lines.push('## 1. Principios e invariantes');
  lines.push('');
  lines.push('1. **Reutilización directa de Q0/Q1:** Carga validada vía `loadAndValidateQ0Dataset` (`scripts/research/quini6/q1/input-loader.ts`) con verificación SHA-256 de manifiesto, dataset normalizado y CSV bruto; cualquier divergencia aborta sin escribir informes.');
  lines.push('2. **Representación de datos:** Dominio `[0, 45]` con `00` preservado como entero `0`. Las cuatro series por concurso (`tradicional`, `la_segunda`, `revancha`, `siempre_sale`) se denominan series de extracción por concurso (nunca modalidades de apuesta independientes). El orden ascendente es normalización canónica y nunca se estudia orden físico de caída.');
  lines.push('3. **Sin predicción ni HTTP en vivo:** `predictionGenerated: false`, `numberRecommendationsGenerated: false`, `liveExternalHttpFetchesDuringRun: 0`.');
  lines.push('');
  lines.push('## 2. Subsemillas determinísticas por contraste');
  lines.push('');
  lines.push('Cada uno de los 8 contrastes primarios usa una subsemilla derivada independientemente:');
  lines.push('');
  for (const family of ['A_marginal_break', 'B_temporal_dependence'] as const) {
    for (const series of QUINI6_CANONICAL_MODALITIES) {
      lines.push(`- \`${formatQ2ContrastSubSeed(Q2_DEFAULT_SEED, series, family)}\``);
    }
  }
  lines.push('');
  lines.push('## 3. Familias primarias y corrección de multiplicidad');
  lines.push('');
  lines.push('### Familia A — Cambio/quiebre de distribución marginal (`max D(s,t)`)');
  lines.push(`- Puntos de corte admisibles: todos los cortes con al menos ${Q2_FAMILY_A_MIN_SIDE_DRAWS} concursos a izquierda y derecha ($n_L \\in [${Q2_FAMILY_A_MIN_SIDE_DRAWS}, N - ${Q2_FAMILY_A_MIN_SIDE_DRAWS}]$).`);
  lines.push('- Con $p = 6/46$, para cada bolilla $j \\in \\{0,\\dots,45\\}$ y corte $t$:');
  lines.push('  $$D(s, t) = \\sum_{j=0}^{45} \\frac{(p_{\\text{izq}, j} - p_{\\text{der}, j})^2}{p(1-p)(1/n_{\\text{izq}} + 1/n_{\\text{der}})}$$');
  lines.push('- Estadístico por serie: $T_A(s) = \\max_t D(s, t)$. Cada réplica Monte Carlo repite la búsqueda completa sobre todos los cortes admisibles y las 46 bolillas.');
  lines.push('');
  lines.push('### Familia B — Dependencia temporal (`max |Z|`)');
  lines.push(`- Retardos $k = 1, \\dots, ${Q2_FAMILY_B_MAX_LAG}$ por **índice consecutivo de concurso** (nunca por días calendario).`);
  lines.push('- 50 señales por serie: 46 indicadores binarios de aparición $I(j \\in \\text{concurso}_t)$ + 4 rasgos agregados (`sum`, `even_count`, `range`, `consecutive_pairs`), totalizando 500 pares `(señal, retardo)`.');
  lines.push('- Autocorrelación de Pearson retardada sobre $m = N - k$ pares $(x_0\\dots x_{N-k-1}, x_k\\dots x_{N-1})$ con $Z = \\sqrt{N - k}\\, r$.');
  lines.push('- Cualquier señal con varianza cero o pares insuficientes ($m \\le 1$) se maneja explícitamente sin `NaN`/`Infinity` registrando $r=0, Z=0$ y contando el caso en `undefinedOrZeroVarianceCount`.');
  lines.push('- Estadístico por serie: $T_B(s) = \\max |Z|$. Cada réplica Monte Carlo repite la búsqueda completa sobre los 500 pares.');
  lines.push('');
  lines.push('### Multiplicidad global');
  lines.push('- Se reúnen los 8 valores $p$ Monte Carlo crudos (`applyHolmBonferroni` de `q1/multiplicity.ts`) mediante Holm-Bonferroni global a $\\alpha = 0.05$, sin asumir independencia entre series ni entre A y B.');
  lines.push('');
  lines.push('## 4. Bloques secundarios, sensibilidad Q0 y calibración/potencia');
  lines.push('');
  lines.push('- **Bloque C (inter-serie descriptivo):** Distribución, media, DE e histograma (0..6) de coincidencias en el mismo concurso para las 6 parejas de series. **Cero p-valores** y **cero afirmaciones de independencia/dependencia** (solo referencia matemática $36/46 \\approx 0.7826$).');
  lines.push('- **Familia D (evolución temporal por años calendario naturales):** Descriptivos anuales y tamaños de efecto ($\\eta^2$ y rango estandarizado) para `sum`, `even_count`, `range` y `consecutive_pairs`, sin cortes post-hoc confirmatorios.');
  lines.push('- **Sensibilidad Q0 (Sección 6):** Inspección automática de `research/quini6/audit/q0-audit-report.json`. En Q0 v1.1.0 existen 0 errores y 0 advertencias; los 43 hallazgos son notas informativas de calendario (`info`) y las observaciones globales de cobertura documental no están mapeadas como registros sospechosos en `findings`, por lo que se informa `NO_EJECUTABLE` preservando íntegro el corpus primario.');
  lines.push(`- **Calibración y potencia (Sección 7):** ${Q2_DEFAULT_CALIBRATION_NULL_DATASETS} datasets nulos por contraste y ${Q2_DEFAULT_POWER_REPLICATES} réplicas por cada uno de los 15 escenarios alternativos (9 abruptos, 3 graduales [717..966], 3 persistencia lag-1) muestreados secuencialmente sin reemplazo proporcional a los pesos restantes usando \`xoshiro128**\`, evaluados frente a distribuciones nulas independientes de ${Q2_DEFAULT_MC_REPLICATES} réplicas por contraste (evitando 620M simulaciones anidadas).`);
  lines.push('');
  lines.push('## 5. Ejecución manual y modo piloto técnico');
  lines.push('');
  lines.push('- **Corrida científica completa (manual, fuera de CI):** `npm run research:quini6:q2` (genera `research/quini6/q2/q2-report.json` y `research/quini6/q2/Q2-REPORT.md`).');
  lines.push('- **Ayuda:** `npm run research:quini6:q2 -- --help`');
  lines.push('- **Piloto técnico de rendimiento (sin confirmación histórica):** `npm run research:quini6:q2 -- --pilot` (emite únicamente `ANALISIS_NO_CONFIRMATORIO` y escribe en `research/quini6/q2/pilot/`).');
  lines.push('');
  return lines.join('\n');
}
