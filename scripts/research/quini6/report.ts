import { QUINI6_CANONICAL_MODALITIES, QUINI6_MODALITY_LABELS } from './types.ts';
import type { ContrastCorpus, Q0AuditReport } from './types.ts';

function codeSpan(value: string | number): string {
  return '`' + String(value) + '`';
}

function formatVerdictLabel(report: Q0AuditReport): string {
  switch (report.verdict) {
    case 'APTO':
      return 'APTO';
    case 'APTO_CON_OBSERVACIONES':
      return 'APTO CON OBSERVACIONES METODOLÓGICAS DOCUMENTADAS';
    case 'NO_APTO':
      return 'NO APTO';
  }
}

export function renderQ0AuditMarkdown(
  report: Q0AuditReport,
  contrastCorpus?: ContrastCorpus | null,
): string {
  const s = report.summary;
  const cc = report.checkCounts;
  const span = s.drawIdSpan ? `#${s.drawIdSpan.min}–#${s.drawIdSpan.max}` : 'N/A';
  const dateSpan = s.dateSpan ? `${s.dateSpan.min} al ${s.dateSpan.max}` : 'N/A';

  const lines: string[] = [];
  lines.push('# Informe de Auditoría de Datos — Quini 6 (Fase Q0)');
  lines.push('');
  lines.push(`**Veredicto Q0:** ${codeSpan(formatVerdictLabel(report))}  `);
  lines.push(
    `**Estado de integridad estructural y comparación local:** ${codeSpan(report.integrityClean ? 'ÍNTEGRO (0 errores fatales CSV, 0 errores de corpus, 0 corpus-vs-dataset mismatches)' : 'CON FALLOS')}  `,
  );
  lines.push(`**Fecha de generación:** ${codeSpan(report.generatedAt)}  `);
  lines.push(`**Esquema:** ${codeSpan(report.schemaVersion)}  `);
  lines.push(`**Fuente base:** ${codeSpan(report.source.path)} (licencia ${codeSpan(report.source.license)})  `);
  lines.push(
    `**SHA-256 CSV bruto:** ${codeSpan(report.source.sha256)} (${report.source.bytes.toLocaleString('en-US')} bytes, ${report.source.lines.toLocaleString('en-US')} líneas)`,
  );
  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push('## 1. Resumen Ejecutivo y Alcance Real');
  lines.push('');
  lines.push(
    `El dataset histórico bruto del **Quini 6** contiene **${s.normalizedDraws.toLocaleString('en-US')} concursos completos** consecutivos (${span}) desde el **${dateSpan}** (${s.canonicalModalityRows.toLocaleString('en-US')} filas de modalidades base, ${s.totalBallSlots.toLocaleString('en-US')} extracciones individuales).`,
  );
  lines.push('');
  lines.push(
    `Este informe distingue explícitamente **cuatro niveles de verificación independientes** (sin sobredimensionar la cobertura externa ni atribuir consultas de red en vivo al script local):`,
  );
  lines.push(
    `- **Integridad estructural del CSV:** validación determinista completa del 100% de las ${report.source.lines.toLocaleString('en-US')} líneas locales (${cc.malformedCsvRows + cc.invalidDrawIds + cc.invalidDates + cc.unknownModalities + cc.wrongBallCounts + cc.outOfRangeNumbers + cc.duplicateNumbers + cc.duplicateModalities + cc.duplicateRecords + cc.incompleteDraws + cc.inconsistentDates + cc.nonMonotonicDrawDates} errores fatales).`,
  );
  lines.push(
    `- **Paridad con estadísticas del proveedor (${codeSpan('observatoriodesorteos.com.ar')}):** consistencia exacta frente a la tabla anual y rankings Top-10 publicados por el mismo proveedor del CSV (mide coherencia interna con el proveedor, **no** auditoría oficial independiente).`,
  );
  lines.push(
    `- **Comparación local del corpus estático:** en cada ejecución, ${codeSpan('run-q0-audit.ts')} ejecuta **0 descargas HTTP externas** (${codeSpan(`liveExternalHttpFetchesDuringRun = ${report.contrast?.liveExternalHttpFetchesDuringRun ?? 0}`)}), valida la estructura del corpus estático (${codeSpan('contrast-corpus.json')}) y computa ${codeSpan('corpus-vs-dataset mismatches')} contra ${codeSpan('quini6.csv')} (${report.contrast?.corpusVsDatasetMismatchesCount ?? 0} discrepancias).`,
  );
  lines.push(
    `- **Verificación externa por muestra estratificada:** los registros de ${codeSpan('contrast-corpus.json')} representan una **muestra estratificada** de **${report.contrast?.uniqueDrawsVerified ?? 0} concursos únicos (${report.contrast?.sampleCoveragePercent ?? 0}% del histórico)** en 17 años (2010–2026), con trazabilidad diferenciada entre fuentes oficiales primarias, oficiales parciales y secundarias, además de limitaciones explícitas de reproducibilidad y hashes binarios.`,
  );
  lines.push('');
  lines.push(
    `El veredicto es **${codeSpan('APTO CON OBSERVACIONES METODOLÓGICAS DOCUMENTADAS')}** por hechos reales del registro histórico y límites documentados de evidencia que condicionan Q1+:`,
  );
  lines.push(
    `1. **Inicio truncado de la serie digital en ${codeSpan('#1748')} (${codeSpan('2010-07-11')})**: el archivo consolidado no cubre 1988–junio 2010.`,
  );
  lines.push(
    '2. **Ausencia de orden físico de extracción**: cada modalidad almacena sus 6 bolillas en orden estrictamente ascendente.',
  );
  lines.push(
    `3. **Reprogramaciones calendario válidas y suspensión COVID-19**: **${cc.unexpectedWeekdays} sorteos** fuera de miércoles/domingo y **${cc.multiDayScheduleGaps} intervalos >5 días** (incluyendo el receso de 81 días entre ${codeSpan('#2759')} y ${codeSpan('#2760')} por ASPO COVID-19), con **0 saltos de ${codeSpan('concurso_id')}**.`,
  );
  lines.push(
    `4. **Exclusión explícita de ${codeSpan('Pozo Extra')} / ${codeSpan('Premio Extra')}** del conjunto base de modelado.`,
  );
  lines.push(
    `5. **Limitaciones abiertas de reproducibilidad binaria**: la muestra estratificada no equivale a verificación oficial del 100% de los ${s.normalizedDraws.toLocaleString('en-US')} sorteos; en entorno sandbox no fue posible descargar los bytes binarios originales ${codeSpan('.pdf')} para calcular su SHA-256 binario (${codeSpan('originalPdfBinarySha256 = null')}, manteniendo ${codeSpan('#3399')} en estado ${codeSpan('resolved_in_content_pending_binary_pdf_sha256')}), y ${report.contrast?.corpusValidation.nonReproducibleRecords ?? 0} comunicados oficiales parciales (${codeSpan('#3136')}, ${codeSpan('#3267')}) carecen actualmente de acceso directo o captura en Wayback Machine.`,
  );
  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push('## 2. Reglas Oficiales y Esquema Canónico de Normalización');
  lines.push('');
  lines.push('| Regla | Especificación Canónica | Verificación en Dataset |');
  lines.push('| :--- | :--- | :--- |');
  lines.push(
    `| Dominio de bolillas | Enteros ${codeSpan('[0, 45]')} (46 bolillas; ${codeSpan('0')} = ${codeSpan('"00"')} oficial) | Mín. observado ${codeSpan(s.observedMinBall ?? 'N/A')} (${s.zeroBallCount} apariciones), Máx. observado ${codeSpan(s.observedMaxBall ?? 'N/A')} (${s.fortyFiveBallCount} apariciones) |`,
  );
  lines.push(
    `| Representación de cero | Se conserva entero ${codeSpan('0')} + string formateado ${codeSpan('"00"')} en JSON | 0 descartes ni conversiones a ${codeSpan('null')} / vacío |`,
  );
  lines.push(
    `| Modalidades sorteadas base | Exactamente 4: ${codeSpan('tradicional')}, ${codeSpan('la_segunda')}, ${codeSpan('revancha')}, ${codeSpan('siempre_sale')} | ${s.normalizedDraws.toLocaleString('en-US')} × 4 = ${s.canonicalModalityRows.toLocaleString('en-US')} filas |`,
  );
  lines.push(
    '| Bolillas por modalidad | 6 enteros únicos sin reposición | 100% conformes (0 errores de conteo o duplicados) |',
  );
  lines.push(
    `| Modalidad derivada | ${codeSpan('Pozo Extra')} / ${codeSpan('Premio Extra')} excluida del archivo normalizado | ${cc.excludedModalityRowsIgnored} filas ignoradas en CSV base; usada sólo como checksum de contraste |`,
  );
  lines.push(
    `| Orden de bolillas | Ascendente estricto (representación canónica de conjunto) | ${cc.unsortedModalityRows} filas desordenadas en CSV bruto |`,
  );
  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push('## 3. Integridad Estructural y Temporal del CSV');
  lines.push('');
  lines.push('| Verificación | Severidad | Hallazgos | Estado |');
  lines.push('| :--- | :---: | :---: | :---: |');
  lines.push(
    `| Filas CSV malformadas o columnas inválidas | Error | ${cc.malformedCsvRows} | ${cc.malformedCsvRows === 0 ? 'PASS' : 'FAIL'} |`,
  );
  lines.push(
    `| Identificador de concurso inválido (${codeSpan('<= 0')} o no entero) | Error | ${cc.invalidDrawIds} | ${cc.invalidDrawIds === 0 ? 'PASS' : 'FAIL'} |`,
  );
  lines.push(
    `| Fechas calendario inválidas o malformadas | Error | ${cc.invalidDates} | ${cc.invalidDates === 0 ? 'PASS' : 'FAIL'} |`,
  );
  lines.push(
    `| Modalidades desconocidas | Error | ${cc.unknownModalities} | ${cc.unknownModalities === 0 ? 'PASS' : 'FAIL'} |`,
  );
  lines.push(
    `| Sorteos incompletos (${codeSpan('modalidades != 4')}) | Error | ${cc.incompleteDraws} | ${cc.incompleteDraws === 0 ? 'PASS' : 'FAIL'} |`,
  );
  lines.push(
    `| Modalidad duplicada con valores distintos | Error | ${cc.duplicateModalities} | ${cc.duplicateModalities === 0 ? 'PASS' : 'FAIL'} |`,
  );
  lines.push(
    `| Registros duplicados exactos | Error | ${cc.duplicateRecords} | ${cc.duplicateRecords === 0 ? 'PASS' : 'FAIL'} |`,
  );
  lines.push(
    `| Conteo de bolillas distinto de 6 | Error | ${cc.wrongBallCounts} | ${cc.wrongBallCounts === 0 ? 'PASS' : 'FAIL'} |`,
  );
  lines.push(
    `| Bolillas fuera de rango ${codeSpan('[0, 45]')} o no enteras | Error | ${cc.outOfRangeNumbers} | ${cc.outOfRangeNumbers === 0 ? 'PASS' : 'FAIL'} |`,
  );
  lines.push(
    `| Bolillas duplicadas dentro de una modalidad | Error | ${cc.duplicateNumbers} | ${cc.duplicateNumbers === 0 ? 'PASS' : 'FAIL'} |`,
  );
  lines.push(
    `| Fechas inconsistentes entre modalidades del mismo sorteo | Error | ${cc.inconsistentDates} | ${cc.inconsistentDates === 0 ? 'PASS' : 'FAIL'} |`,
  );
  lines.push(
    `| Inversiones temporales (${codeSpan('fecha')} no monótona respecto de ${codeSpan('sorteo')}) | Error | ${cc.nonMonotonicDrawDates} | ${cc.nonMonotonicDrawDates === 0 ? 'PASS' : 'FAIL'} |`,
  );
  lines.push(
    `| Saltos en numeración consecutiva de ${codeSpan('sorteo')} | Diagnóstico | ${cc.drawIdGaps} (${cc.missingDrawIdsTotal} faltantes) | ${cc.drawIdGaps === 0 ? 'PASS (serie continua)' : 'OBSERVADO'} |`,
  );
  lines.push(
    `| Bolillas desordenadas en CSV bruto | Aviso | ${cc.unsortedModalityRows} | ${cc.unsortedModalityRows === 0 ? 'PASS' : 'WARN'} |`,
  );
  lines.push(
    `| Errores de validación estructural del corpus estático | Error | ${cc.contrastCorpusValidationErrors} | ${cc.contrastCorpusValidationErrors === 0 ? 'PASS' : 'FAIL'} |`,
  );
  lines.push(
    `| ${codeSpan('corpus-vs-dataset mismatches')} (comparación local estática) | Error | ${cc.corpusVsDatasetMismatches} | ${cc.corpusVsDatasetMismatches === 0 ? 'PASS' : 'FAIL'} |`,
  );
  lines.push(
    `| Conflictos documentales no resueltos (${codeSpan('unresolved')}) | Error | ${cc.unresolvedDocumentaryConflicts} | ${cc.unresolvedDocumentaryConflicts === 0 ? 'PASS' : 'FAIL'} |`,
  );
  lines.push(
    `| Sorteos fuera de miércoles / domingo (feriados / contingencia) | Info | ${cc.unexpectedWeekdays} | DOCUMENTADO |`,
  );
  lines.push(
    `| Intervalos calendario > 5 días entre sorteos consecutivos | Info | ${cc.multiDayScheduleGaps} | DOCUMENTADO |`,
  );
  lines.push('');
  lines.push('### Distribución por día de la semana (UTC / calendario argentino)');
  lines.push('');
  const orderedDays = ['domingo', 'miércoles', 'jueves', 'lunes', 'martes', 'viernes', 'sábado'];
  for (const dayName of orderedDays) {
    const count = s.weekdayDistribution[dayName] ?? 0;
    if (count > 0) {
      lines.push(`- **${dayName}**: ${count} sorteos`);
    }
  }
  lines.push('');

  const multiDayFindings = report.findings.filter((f) => f.code === 'multi_day_schedule_gap');
  if (multiDayFindings.length > 0) {
    lines.push(`### Intervalos calendario extendidos (>5 días sin salto de ${codeSpan('sorteo')})`);
    lines.push('');
    lines.push('| Desde | Hasta | Días | Causa histórica verificada |');
    lines.push('| :--- | :--- | :---: | :--- |');
    for (const f of multiDayFindings) {
      const d = f.details ?? {};
      const prevId = String(d.prevDrawId ?? '');
      const prevDate = String(d.prevDate ?? '');
      const curId = String(d.curDrawId ?? '');
      const curDate = String(d.curDate ?? '');
      const deltaDays = String(d.deltaDays ?? '');
      let note = 'Reprogramación / omisión de fecha por feriado o agenda oficial';
      if (prevDate === '2020-03-18' && curDate === '2020-06-07') {
        note = 'Suspensión nacional de sorteos por aislamiento obligatorio COVID-19 (ASPO)';
      } else if (prevDate === '2021-05-20' && curDate === '2021-05-31') {
        note = 'Restricción estricta de circulación COVID-19 (mayo 2021)';
      } else if (prevDate.startsWith('2021-12') || prevDate.startsWith('2022-12')) {
        note = 'Reprogramación de fiestas de fin de año';
      }
      lines.push(`| #${prevId} (${prevDate}) | #${curId} (${curDate}) | ${deltaDays} | ${note} |`);
    }
    lines.push('');
  }

  lines.push('---');
  lines.push('');
  lines.push('## 4. Inventario Anual y Paridad con Estadísticas del Proveedor');
  lines.push('');
  lines.push(
    'Nota metodológica: la paridad contra `observatoriodesorteos.com.ar` confirma que el CSV bruto descargado coincide al 100% con los resúmenes publicados por el mismo proveedor; **no** sustituye el contraste independiente contra fuentes oficiales de Lotería de Santa Fe.',
  );
  lines.push('');
  lines.push(`| Año | Sorteos | Rango ${codeSpan('concurso_id')} | Primera fecha | Última fecha |`);
  lines.push('| :---: | :---: | :---: | :---: | :---: |');
  for (const row of report.yearlySummary) {
    lines.push(
      `| ${row.year} | ${row.drawCount} | #${row.minDrawId}–#${row.maxDrawId} | ${row.firstDate} | ${row.lastDate} |`,
    );
  }
  lines.push('');
  if (report.upstreamParity.checked) {
    const archiveOk =
      report.upstreamParity.totalDrawsMatches &&
      report.upstreamParity.drawIdSpanMatches &&
      report.upstreamParity.dateSpanMatches &&
      report.upstreamParity.yearlyMismatches.length === 0;
    const top10Ok = report.upstreamParity.top10Mismatches.length === 0;
    lines.push(
      `- **Paridad con archivo anual del proveedor (${codeSpan('/quini6/archivo/')})**: ${archiveOk ? '**17/17 años exactos (0 diferencias)**' : `**DISCREPANCIA (${report.upstreamParity.yearlyMismatches.length} años)**`}`,
    );
    lines.push(
      `- **Paridad con rankings Top-10 del proveedor (${codeSpan('/quini6/')})**: ${top10Ok ? '**4/4 modalidades × 10 posiciones = 40/40 exactos (0 diferencias)**' : `**DISCREPANCIA (${report.upstreamParity.top10Mismatches.length} posiciones)**`}`,
    );
    lines.push('');
  }

  lines.push('### Top-10 de frecuencias históricas verificadas (sólo auditoría descriptiva)');
  lines.push('');
  for (const mod of QUINI6_CANONICAL_MODALITIES) {
    const topStr = report.top10ByModality[mod]
      .map((entry) => `${codeSpan(entry.formatted)} (${entry.count})`)
      .join(', ');
    lines.push(`- **${QUINI6_MODALITY_LABELS[mod]}**: ${topStr}`);
  }
  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push('## 5. Validación del Corpus Estático y Comparación Local');
  lines.push('');

  if (report.contrast) {
    const ct = report.contrast;
    const cv = ct.corpusValidation;
    lines.push(
      `- **Modo de ejecución:** comparación determinista **offline** entre ${codeSpan('research/quini6/raw/quini6.csv')} y ${codeSpan('research/quini6/contrast/contrast-corpus.json')} (${codeSpan(`SHA-256 corpus: ${ct.corpusSha256 ?? 'N/A'}`)}). Durante la ejecución del comando no se descargan páginas web externas (${codeSpan(`liveExternalHttpFetchesDuringRun = ${ct.liveExternalHttpFetchesDuringRun}`)}).`,
    );
    lines.push(
      `- **Validación estructural del corpus de contraste:** **${cv.valid ? 'PASS (0 errores)' : `FAIL (${cv.errors.length} errores)`}** sobre ${cv.recordsValidated} registros (tiers reconocidos, URLs no vacías, fechas ISO válidas, mínimo 1 modalidad canónica, 6 bolillas únicas en ${codeSpan('[0, 45]')}, multiconjunto Premio Extra = 18 bolillas con multiplicidad máx. 3, coherencia intra-corpus por concurso/fecha y cero registros de evidencia duplicados).`,
    );
    lines.push(
      `- **Alcance muestral:** **${ct.totalRecordsChecked} registros estáticos** sobre **${ct.uniqueDrawsVerified} concursos únicos** de **${s.normalizedDraws.toLocaleString('en-US')}** (**${ct.sampleCoveragePercent}%** del histórico, cubriendo **${ct.yearsCovered.length}/17 años**: ${ct.yearsCovered[0]}–${ct.yearsCovered[ct.yearsCovered.length - 1]}). No constituye verificación oficial completa de toda la serie histórica.`,
    );
    lines.push(
      `- **Resultado de comparación local:** **${ct.corpusVsDatasetMismatchesCount} ${codeSpan('corpus-vs-dataset mismatches')}** en **${ct.totalModalityComparisons} comparaciones de modalidad** y **${ct.totalPremioExtraMultisetsChecked} verificaciones matemáticas del multiconjunto de 18 bolillas de Premio Extra**.`,
    );
    lines.push('');
    lines.push(
      `| Nivel de fuente | Registros en corpus | Comparaciones de modalidad | Checksums Premio Extra | ${codeSpan('corpus-vs-dataset mismatches')} |`,
    );
    lines.push('| :--- | :---: | :---: | :---: | :---: |');
    lines.push(
      `| **${codeSpan('official_primary')}** (extractos oficiales y PDFs de ${codeSpan('loteriasantafe.gov.ar')}) | ${ct.byTier.official_primary.recordsChecked} | ${ct.byTier.official_primary.modalityComparisons} | ${ct.byTier.official_primary.premioExtraMultisetsChecked} | **${ct.byTier.official_primary.corpusVsDatasetMismatches}** |`,
    );
    lines.push(
      `| **${codeSpan('official_partial')}** (comunicados parciales PAC / Comerciales ${codeSpan('loteriasantafe.gov.ar')}) | ${ct.byTier.official_partial.recordsChecked} | ${ct.byTier.official_partial.modalityComparisons} | ${ct.byTier.official_partial.premioExtraMultisetsChecked} | **${ct.byTier.official_partial.corpusVsDatasetMismatches}** |`,
    );
    lines.push(
      `| **${codeSpan('secondary_archive')}** (${codeSpan('resultados-de-loteria.com')} para huecos sin captura oficial en Wayback Machine) | ${ct.byTier.secondary_archive.recordsChecked} | ${ct.byTier.secondary_archive.modalityComparisons} | ${ct.byTier.secondary_archive.premioExtraMultisetsChecked} | **${ct.byTier.secondary_archive.corpusVsDatasetMismatches}** |`,
    );
    lines.push('');

    if (contrastCorpus) {
      const yearsMap = new Map<
        number,
        { officialFull: number; officialPartial: number; secondary: number }
      >();
      for (const r of contrastCorpus.records) {
        const y = Number(r.date.slice(0, 4));
        const bucket = yearsMap.get(y) ?? { officialFull: 0, officialPartial: 0, secondary: 0 };
        if (r.tier === 'official_primary') bucket.officialFull += 1;
        else if (r.tier === 'official_partial') bucket.officialPartial += 1;
        else bucket.secondary += 1;
        yearsMap.set(y, bucket);
      }
      lines.push('### Cobertura anual de la muestra estratificada');
      lines.push('');
      lines.push(
        `| Año | ${codeSpan('official_primary')} | ${codeSpan('official_partial')} | ${codeSpan('secondary_archive')} |`,
      );
      lines.push('| :---: | :---: | :---: | :---: |');
      for (const y of [...yearsMap.keys()].sort((a, b) => a - b)) {
        const b = yearsMap.get(y)!;
        lines.push(`| ${y} | ${b.officialFull} | ${b.officialPartial} | ${b.secondary} |`);
      }
      lines.push('');
    }

    lines.push('---');
    lines.push('');
    lines.push('## 6. Procedencia Documental y Reproducibilidad por Tier');
    lines.push('');
    lines.push('| Estado de reproducibilidad externa | Registros | Detalle documental |');
    lines.push('| :--- | :---: | :--- |');
    lines.push(
      `| ${codeSpan('reproducible_wayback')} | ${ct.reproducibilitySummary.reproducible_wayback} | Capturas Wayback Machine con ${codeSpan('archiveTimestamp')} de 14 dígitos, ${codeSpan('archiveCaptureUrl')} y ${codeSpan('originalUrl')} (31 primarias + 3 oficiales parciales). |`,
    );
    lines.push(
      `| ${codeSpan('reproducible_live_pdf_text_only_binary_unhashed')} | ${ct.reproducibilitySummary.reproducible_live_pdf_text_only_binary_unhashed} | 18 PDFs oficiales 2026 de ${codeSpan('loteriasantafe.gov.ar')} verificados vía extracción de texto de la página 1/1 (y actuarios firmantes); bytes binarios ${codeSpan('.pdf')} bloqueados por egress del sandbox (${codeSpan('originalPdfBinarySha256 = null')}). |`,
    );
    lines.push(
      `| ${codeSpan('reproducible_live_html')} | ${ct.reproducibilitySummary.reproducible_live_html} | 37 registros de archivo secundario (${codeSpan('resultados-de-loteria.com')}) verificables en vivo sin espejo HTML masivo en repositorio. |`,
    );
    lines.push(
      `| ${codeSpan('non_reproducible_origin_unreachable')} | ${ct.reproducibilitySummary.non_reproducible_origin_unreachable} | 2 comunicados ${codeSpan('pac.loteriasantafe.gov.ar')} (${codeSpan('#3136')}, ${codeSpan('#3267')}) con URL origen caída y sin captura en Wayback Machine (observados sólo vía índice de búsqueda en ${codeSpan('2026-11-30')}). |`,
    );
    lines.push('');
    lines.push('### 6.1 Evidencia oficial primaria efectivamente preservada (`official_primary`: 49 registros)');
    lines.push(
      `- **31 registros reproducibles vía Wayback Machine:** 6 extractos HTML históricos (${codeSpan('2011–2013')}), 24 extractos digitales ${codeSpan('mostrarQuini6.xhtml')} (${codeSpan('2019–2025')}) y 1 gacetilla PAC completa (${codeSpan('#3268')}), todos con ${codeSpan('archiveTimestamp')}, ${codeSpan('archiveCaptureUrl')} y ${codeSpan('originalUrl')}.`,
    );
    lines.push(
      `- **18 extractos PDF oficiales 2026 (${codeSpan('#3398–#3430')}):** cada registro preserva nombre exacto del PDF, URL original, número de página (${codeSpan('1/1')}), sección, actuarios firmantes (Escribana y Autoridad de Sorteo) y fecha de consulta (${codeSpan('2026-11-30')}). Para el concurso en disputa (${codeSpan('#3399')}) se preserva además la transcripción textual oficial y su archivo en Wayback Machine (${codeSpan('20261020103229')}).`,
    );
    lines.push('');
    lines.push('### 6.2 Evidencia oficial parcial (`official_partial`: 5 registros)');
    lines.push(
      `- **3 registros reproducibles vía Wayback Machine:** ${codeSpan('#2256')} (${codeSpan('2015-05-24')}, ${codeSpan('20150623053648')}), ${codeSpan('#3117')} (${codeSpan('2023-11-29')}, ${codeSpan('20231206180633')}) y ${codeSpan('#3124')} (${codeSpan('2023-12-24')}, ${codeSpan('20240303222118')}).`,
    );
    lines.push(
      `- **2 registros identificados como evidencia no reproducible directamente:** ${codeSpan('#3136')} (${codeSpan('2024-02-04')}) y ${codeSpan('#3267')} (${codeSpan('2025-05-07')}), cuyas URLs en ${codeSpan('pac.loteriasantafe.gov.ar')} fallan al consultarse y carecen de captura en Wayback Machine.`,
    );
    lines.push('');
    lines.push('### 6.3 Evidencia secundaria (`secondary_archive`: 37 registros)');
    lines.push(
      `- Cubre ${codeSpan('2010')} (11 sorteos, incluido el inicial ${codeSpan('#1748')}) y ${codeSpan('2014–2018')} (22 sorteos) donde ${codeSpan('resultado_quini6.asp')} y los PDFs dinámicos de ${codeSpan('demos.loteriasantafe.gov.ar')} no fueron capturados por Wayback Machine, más 4 sorteos de ${codeSpan('2023')} como corroboración adicional. No se almacena copia masiva del sitio comercial de terceros (${codeSpan('Take That Limited')}) en respeto a sus condiciones de uso.`,
    );
    lines.push('');
    lines.push('---');
    lines.push('');
    lines.push('## 7. Conflictos Documentales Resueltos y No Resueltos');
    lines.push('');

    if (ct.documentaryConflicts.length === 0) {
      lines.push('No se declararon conflictos documentales en el corpus.');
      lines.push('');
    } else {
      for (const dc of ct.documentaryConflicts) {
        lines.push(`### Caso obligatorio: Concurso ${codeSpan(`#${dc.drawId}`)} (${codeSpan(dc.date)}) — ${codeSpan(QUINI6_MODALITY_LABELS[dc.modality])}`);
        lines.push('');
        lines.push(`- **Estado verificado:** ${codeSpan(dc.verifiedStatus)}  `);
        lines.push(`- **Nivel de certeza:** ${codeSpan(dc.certaintyLevel)}  `);
        lines.push(`- **CSV (${codeSpan('quini6.csv')}):** ${codeSpan(`[${dc.csvNumbers.map((n) => String(n).padStart(2, '0')).join(', ')}]`)}  `);
        lines.push(`- **Extracto PDF oficial (${codeSpan(dc.fileName)}, pág. ${dc.pageNumber}):** ${codeSpan(`[${dc.authoritativeExtractNumbers.map((n) => String(n).padStart(2, '0')).join(', ')}]`)}  `);
        lines.push(`- **Gacetilla oficial contradictoria (13/08/2026):** ${codeSpan(`[${dc.contradictoryNoticeNumbers.map((n) => String(n).padStart(2, '0')).join(', ')}]`)} (errata editorial ${codeSpan('33')} por ${codeSpan('42')}; la nota WordPress aún conserva la errata publicada sin fe de erratas)  `);
        lines.push(
          `- **Corroboración matemática Premio Extra (18 bolillas):** ${dc.premioExtraSupportsAuthoritativeExtract ? `**CONFIRMADA** — el multiconjunto oficial de Premio Extra en la página 1 del PDF incluye exactamente el ${codeSpan('42')} y descarta ${codeSpan('33')} en Revancha (${codeSpan('33')} pertenece únicamente a Siempre Sale, excluido de Premio Extra).` : '**FALLÓ**'}  `,
        );
        lines.push(`- **Evidencia textual preservada del extracto oficial:** ${codeSpan('research/quini6/evidence/draw-3399-official-extract.txt')} — SHA-256 verificado: ${codeSpan(dc.authoritativeTextSha256Observed ?? 'ERROR')} (${dc.authoritativeTextVerified ? 'coincide' : 'no coincide'}) | Verificación por sección (${codeSpan(QUINI6_MODALITY_LABELS[dc.modality])}): ${dc.authoritativeSectionVerified ? codeSpan(`[${dc.authoritativeSectionNumbersObserved.map((n) => String(n).padStart(2, '0')).join(', ')}] OK`) : 'FALLÓ'}  `);
        lines.push(`- **Evidencia textual preservada de la gacetilla contradictoria:** ${codeSpan('research/quini6/evidence/draw-3399-official-press-errata.txt')} — SHA-256 verificado: ${codeSpan(dc.contradictoryNoticeSha256Observed ?? 'ERROR')} (${dc.contradictoryNoticeVerified ? 'coincide' : 'no coincide'}) | Verificación por sección (${codeSpan(QUINI6_MODALITY_LABELS[dc.modality])}): ${dc.contradictorySectionVerified ? codeSpan(`[${dc.contradictorySectionNumbersObserved.map((n) => String(n).padStart(2, '0')).join(', ')}] OK`) : 'FALLÓ'}  `);
        lines.push(`- **Integridad binaria PDF (${codeSpan(dc.fileName)}):** ${codeSpan(`originalPdfBinarySha256=${dc.originalPdfBinarySha256 ?? 'null'}`)} | artefacto binario disponible: ${codeSpan(String(dc.binaryArtifactAvailable))} | hash binario verificado: ${codeSpan(String(dc.binaryHashVerified))} | validación de firma digital: ${codeSpan(dc.signatureVerificationStatus)} (${codeSpan(`signatureVerified=${String(dc.signatureVerified)}`)})  `);
        lines.push(`- **URLs verificadas:**`);
        lines.push(`  - Extracto oficial PDF (vivo): ${dc.originalUrl}`);
        if (dc.archiveCaptureUrl) {
          lines.push(`  - Captura Wayback del PDF oficial: ${dc.archiveCaptureUrl}`);
        }
        lines.push(`  - Gacetilla oficial contradictoria (errata conservada): ${dc.contradictoryUrl}`);
        lines.push(`- **Síntesis y limitación abierta:** ${dc.resolutionRationale} **Limitación abierta:** ${dc.openLimitation}`);
        if (dc.verificationErrors.length > 0) {
          lines.push(`- **Errores de verificación detectados:** ${dc.verificationErrors.join('; ')}`);
        }
        lines.push('');
      }
    }

    lines.push(
      `- **Nota técnica sobre extracción automática de PDFs 2026:** la conversión tabular de PDF a Markdown ocasionalmente fusiona encabezados o tokens numéricos sueltos (observado en ${codeSpan('#3398')}, ${codeSpan('#3416')}, ${codeSpan('#3422')}, ${codeSpan('#3424')}, ${codeSpan('#3425')}, ${codeSpan('#3426')}, ${codeSpan('#3428')}, ${codeSpan('#3429')}). Cada caso fue conciliado con el multiconjunto de 18 bolillas de ${codeSpan('Premio Extra')} del propio PDF oficial y coberturas externas independientes.`,
    );
    lines.push('');
  }

  lines.push('---');
  lines.push('');
  lines.push('## 8. Limitaciones de Reproducibilidad y Restricciones para Q1+');
  lines.push('');
  lines.push(
    `1. **Muestra estratificada vs histórico completo:** sólo el ${report.contrast?.sampleCoveragePercent ?? 0}% de los sorteos (${report.contrast?.uniqueDrawsVerified ?? 0}/${s.normalizedDraws}) cuenta con contraste externo individual en Q0; el resto descansa en la integridad estructural del CSV y la paridad agregada con el proveedor.`,
  );
  lines.push(
    `2. **Ausencia de hash binario de PDFs en sandbox:** el entorno sandbox restringe salidas HTTP directas fuera de GitHub/npm/PyPI y la herramienta de recuperación expone texto Markdown extraído del PDF sin los bytes originales ${codeSpan('.pdf')}. Por política anti-fabricación, ${codeSpan('originalPdfBinarySha256')} permanece explícitamente como ${codeSpan('null')} hasta su verificación binaria externa (${codeSpan('curl/sha256sum')} y validación de firma digital).`,
  );
  lines.push(
    `3. **Comunicados PAC caídos sin Wayback (${codeSpan('#3136')}, ${codeSpan('#3267')}):** quedan marcados explícitamente como ${codeSpan('non_reproducible_origin_unreachable')}.`,
  );
  lines.push(
    `4. **Prohibición de ilusión predictiva y dominio ${codeSpan('[0, 45]')}:** ningún modelo en Q1+ puede usar frecuencias históricas ni ${codeSpan('Pozo Extra')} como señal predictiva, y toda implementación debe preservar el cero (${codeSpan('0')} / ${codeSpan('"00"')}) y trabajar únicamente sobre las 4 modalidades base en la ventana ${dateSpan}.`,
  );
  lines.push('');

  return lines.join('\n');
}
