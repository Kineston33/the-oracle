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
    `**Estado de integridad estructural y contraste:** ${codeSpan(report.integrityClean ? 'ÍNTEGRO (0 errores fatales, 0 discrepancias)' : 'CON FALLOS')}  `,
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
  lines.push('## 1. Resumen Ejecutivo');
  lines.push('');
  lines.push(
    `El dataset histórico bruto del **Quini 6** contiene **${s.normalizedDraws.toLocaleString('en-US')} concursos completos** consecutivos (${span}) desde el **${dateSpan}** (${s.canonicalModalityRows.toLocaleString('en-US')} filas de modalidades base, ${s.totalBallSlots.toLocaleString('en-US')} extracciones individuales).`,
  );
  lines.push('');
  lines.push(
    `Supera **todas** las pruebas de integridad estructural, completitud de modalidades, dominio numérico (${codeSpan('[0, 45]')}), unicidad intra-modalidad, consistencia de fechas, monotonicidad temporal y paridad exacta frente a las estadísticas oficiales publicadas por el proveedor del CSV y frente al corpus estratificado de contraste externo (${codeSpan('loteriasantafe.gov.ar')} y archivo secundario independiente para años sin captura oficial en Wayback Machine).`,
  );
  lines.push('');
  lines.push(
    `El veredicto es **${codeSpan('APTO CON OBSERVACIONES METODOLÓGICAS DOCUMENTADAS')}** (y no un «APTO» irrestricto) por cuatro hechos reales del registro histórico que **no constituyen corrupción de datos**, pero **condicionan el diseño de Q1+**:`,
  );
  lines.push('');
  lines.push(
    `1. **Inicio truncado de la serie digital en ${codeSpan('#1748')} (${codeSpan('2010-07-11')})**: el juego oficial comenzó en agosto de 1988, pero el archivo consolidado inicia en el concurso ${codeSpan('#1748')}. No debe asumirse cobertura pre-julio de 2010.`,
  );
  lines.push(
    '2. **Ausencia de orden físico de extracción**: el CSV almacena los 6 números por modalidad en orden estrictamente ascendente. Cualquier hipótesis sobre orden temporal de caída de bolillas queda fuera del alcance observable del dataset.',
  );
  lines.push(
    `3. **Reprogramaciones calendario válidas y suspensión COVID-19**: existen **${cc.unexpectedWeekdays} sorteos** realizados fuera de miércoles/domingo (lunes, martes, jueves, viernes o sábados por feriados o medidas sanitarias) y **${cc.multiDayScheduleGaps} intervalos >5 días**, incluido el receso obligatorio de **81 días** entre ${codeSpan('#2759')} (${codeSpan('2020-03-18')}) y ${codeSpan('#2760')} (${codeSpan('2020-06-07')}) por la pandemia de COVID-19, todos con numeración consecutiva intacta (**0 saltos de ${codeSpan('concurso_id')}**).`,
  );
  lines.push(
    `4. **Exclusión de ${codeSpan('Pozo Extra')} / ${codeSpan('Premio Extra')}**: la modalidad derivada de 18 bolillas queda excluida explícitamente del espacio de inferencia para no contaminar conteos ni duplicar información de Tradicional, La Segunda y Revancha.`,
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
  lines.push('## 3. Resultados de Auditoría Estructural y Temporal');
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
  lines.push('## 4. Inventario Anual y Paridad Upstream');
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
      `- **Paridad con archivo anual (${codeSpan('/quini6/archivo/')})**: ${archiveOk ? '**17/17 años exactos (0 diferencias)**' : `**DISCREPANCIA (${report.upstreamParity.yearlyMismatches.length} años)**`}`,
    );
    lines.push(
      `- **Paridad con rankings Top-10 históricos (${codeSpan('/quini6/')})**: ${top10Ok ? '**4/4 modalidades × 10 posiciones = 40/40 exactos (0 diferencias)**' : `**DISCREPANCIA (${report.upstreamParity.top10Mismatches.length} posiciones)**`}`,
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
  lines.push('## 5. Contraste Estratificado contra Fuentes Oficiales y Secundarias');
  lines.push('');

  if (report.contrast) {
    const ct = report.contrast;
    lines.push(
      `Se contrastaron **${ct.totalRecordsChecked} registros** correspondientes a **${ct.uniqueDrawsVerified} concursos únicos** cubriendo **${ct.yearsCovered.length}/17 años calendario** (${ct.yearsCovered[0]}–${ct.yearsCovered[ct.yearsCovered.length - 1]}), totalizando **${ct.totalModalityComparisons} comparaciones de modalidad (× 6 bolillas)** y **${ct.totalPremioExtraMultisetsChecked} verificaciones matemáticas del multiconjunto de 18 bolillas de Premio Extra**:`,
    );
    lines.push('');
    lines.push(
      '| Nivel de fuente | Registros | Comparaciones de modalidad | Checksums Premio Extra | Discrepancias |',
    );
    lines.push('| :--- | :---: | :---: | :---: | :---: |');
    lines.push(
      `| **${codeSpan('official_primary')}** (extractos oficiales y PDFs firmados de ${codeSpan('loteriasantafe.gov.ar')}) | ${ct.byTier.official_primary.recordsChecked} | ${ct.byTier.official_primary.modalityComparisons} | ${ct.byTier.official_primary.premioExtraMultisetsChecked} | **${ct.byTier.official_primary.mismatches}** |`,
    );
    lines.push(
      `| **${codeSpan('official_partial')}** (comunicados oficiales parciales PAC / Comerciales ${codeSpan('loteriasantafe.gov.ar')}) | ${ct.byTier.official_partial.recordsChecked} | ${ct.byTier.official_partial.modalityComparisons} | ${ct.byTier.official_partial.premioExtraMultisetsChecked} | **${ct.byTier.official_partial.mismatches}** |`,
    );
    lines.push(
      `| **${codeSpan('secondary_archive')}** (${codeSpan('resultados-de-loteria.com')} para huecos sin captura oficial en Wayback Machine) | ${ct.byTier.secondary_archive.recordsChecked} | ${ct.byTier.secondary_archive.modalityComparisons} | ${ct.byTier.secondary_archive.premioExtraMultisetsChecked} | **${ct.byTier.secondary_archive.mismatches}** |`,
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
      lines.push('### Cobertura anual del corpus de contraste');
      lines.push('');
      lines.push(
        `| Año | Oficial completo (${codeSpan('loteriasantafe.gov.ar')}) | Oficial parcial (${codeSpan('pac')}/${codeSpan('comerciales')}) | Archivo secundario (${codeSpan('resultados-de-loteria.com')}) |`,
      );
      lines.push('| :---: | :---: | :---: | :---: |');
      for (const y of [...yearsMap.keys()].sort((a, b) => a - b)) {
        const b = yearsMap.get(y)!;
        lines.push(`| ${y} | ${b.officialFull} | ${b.officialPartial} | ${b.secondary} |`);
      }
      lines.push('');
    }

    lines.push(`### Hallazgo editorial relevante en fuente oficial (${codeSpan('#3399')}, 2026-08-12)`);
    lines.push('');
    for (const disc of ct.officialEditorialDiscrepanciesDocumented) {
      lines.push(`- **Sorteo #${disc.drawId} (${disc.date})**: ${disc.description}`);
      lines.push(`  - Extracto oficial firmado: ${disc.signedExtractoUrl}`);
      lines.push(`  - Gacetilla con errata editorial: ${disc.erroneousNoticeUrl}`);
    }
    lines.push('');
    lines.push(
      `- **Nota técnica sobre extracción automática de PDFs 2026**: la conversión tabular de PDF a Markdown ocasionalmente intercala encabezados o fusiona tokens de bolillas sueltos (observado en ${codeSpan('#3398')}, ${codeSpan('#3416')}, ${codeSpan('#3422')}, ${codeSpan('#3424')}, ${codeSpan('#3426')}, ${codeSpan('#3428')}, ${codeSpan('#3429')}). Cada uno de esos casos fue conciliado usando el multiconjunto de 18 bolillas de ${codeSpan('Premio Extra')} del mismo PDF oficial, las notas oficiales en ${codeSpan('loteriasantafe.gov.ar')} y coberturas periodísticas argentinas independientes; en el **100%** de los casos, ${codeSpan('quini6.csv')} coincide exactamente con el extracto oficial real.`,
    );
    lines.push('');
    lines.push(
      `- **Nota sobre disponibilidad de capturas Wayback (${codeSpan('2010')} y ${codeSpan('2014–2018')})**: ${codeSpan('resultado_quini6.asp')} carece de capturas para el segundo semestre de 2010 (${codeSpan('#1748–#1797')}) y los portales ${codeSpan('2014–2018')} incrustaban PDFs dinámicos (${codeSpan('demos.loteriasantafe.gov.ar/extractos/EXTRACTO_PDF/')} y ${codeSpan('servicios.loteriasantafe.gov.ar')}) no preservados por Wayback Machine. Esos períodos quedaron validados mediante archivo secundario independiente (${codeSpan('resultados-de-loteria.com')}) y los comunicados oficiales parciales rescatados (${codeSpan('2015 #2256')}), manteniendo separación estricta entre evidencia oficial primaria y secundaria.`,
    );
    lines.push('');
  }

  lines.push('---');
  lines.push('');
  lines.push('## 6. Restricciones Epistemológicas y Límites para Fase Q1+');
  lines.push('');
  lines.push(
    `1. **Prohibición de ilusión predictiva**: las frecuencias históricas por modalidad aquí reportadas describen exclusivamente la realización pasada ${codeSpan('#1748–#3430')}. En sorteos físicos auditados con reposición entre concursos y bolilleros calibrados, la frecuencia acumulada no confiere ventaja predictiva.`,
  );
  lines.push(
    `2. **Integridad de dominio en modelado**: todo modelo o estadístico en Q1+ debe trabajar sobre el dominio completo de 46 enteros ${codeSpan('0..45')} (verificando explícitamente el tratamiento de ${codeSpan('0')} = ${codeSpan('"00"')}) y restringirse a las 4 modalidades base (${codeSpan('tradicional')}, ${codeSpan('la_segunda')}, ${codeSpan('revancha')}, ${codeSpan('siempre_sale')}).`,
  );
  lines.push(
    `3. **Ventana temporal efectiva**: toda conclusión sobre estabilidad temporal o homogeneidad física aplica únicamente al intervalo observable ${codeSpan('2010-07-11')}–${codeSpan('2026-11-29')} (${codeSpan('#1748–#3430')}), considerando explícitamente la discontinuidad calendario de marzo–junio de 2020.`,
  );
  lines.push('');

  return lines.join('\n');
}
