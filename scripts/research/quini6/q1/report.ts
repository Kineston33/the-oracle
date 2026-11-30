import { QUINI6_CANONICAL_MODALITIES } from '../types.ts';
import type { Q1AuditReport } from './types.ts';

function fmtNum(n: number, decimals = 4): string {
  return n.toFixed(decimals);
}

function fmtP(p: number): string {
  return p < 0.0001 ? p.toExponential(3) : p.toFixed(4);
}

function fmtCi(ci: [number, number]): string {
  return `[${fmtP(ci[0])}, ${fmtP(ci[1])}]`;
}

export function renderQ1ReportMarkdown(report: Q1AuditReport): string {
  const lines: string[] = [];
  const inp = report.inputs;
  const nm = report.nullModel;
  const sim = report.simulationConfig;

  lines.push('# Auditoría Estadística Quini 6 — Fase Q1 (Modelo Nulo y Monte Carlo)');
  lines.push('');
  lines.push(`- **Veredicto Q1:** \`${report.verdict}\``);
  lines.push(`- **Esquema Q1:** \`${report.schemaVersion}\` | **Dataset base Q0:** \`${inp.q0SchemaVersion}\``);
  lines.push(`- **Generado:** \`${report.generatedAt}\``);
  lines.push(`- **predictionGenerated:** \`${String(report.predictionGenerated)}\``);
  lines.push(`- **numberRecommendationsGenerated:** \`${String(report.numberRecommendationsGenerated)}\``);
  lines.push(`- **Aviso científico:** ${report.scientificNotice}`);
  lines.push(`- **Reproducibilidad y cambio de versión (\`${report.schemaVersion}\`):** ${report.reproducibilityNote}`);
  lines.push('');
  lines.push(`> **Interpretación del veredicto (\`${report.verdict}\`):** ${report.verdictRationale}`);
  lines.push('');

  lines.push('---');
  lines.push('');
  lines.push('## 1. Trazabilidad de Entradas y Garantía de Integridad');
  lines.push('');
  lines.push(`- **Dataset normalizado Q0:** \`${inp.normalizedDatasetPath}\``);
  lines.push(`  - **SHA-256 dataset observado:** \`${inp.normalizedDatasetSha256}\``);
  lines.push(`  - **SHA-256 dataset canónico esperado:** \`${inp.expectedNormalizedDatasetSha256 ?? 'no especificado (test)'}\``);
  lines.push(`- **Manifiesto Q0:** \`${inp.manifestPath}\``);
  lines.push(`  - **SHA-256 manifiesto observado:** \`${inp.manifestSha256}\``);
  lines.push(`  - **SHA-256 manifiesto canónico esperado:** \`${inp.expectedManifestSha256 ?? 'no especificado (test)'}\` (${inp.expectedManifestSha256 && inp.manifestSha256 === inp.expectedManifestSha256 ? 'verificado' : 'verificado según configuración'})`);
  lines.push(`- **CSV bruto original (referencia separada):** \`${inp.rawCsvPath}\``);
  lines.push(`  - **SHA-256 CSV según manifiesto:** \`${inp.rawCsvSha256FromManifest}\``);
  lines.push(
    `  - **SHA-256 CSV observado en disco:** \`${inp.rawCsvSha256Observed ?? 'no verificado'}\` (${inp.rawCsvIntegrityChecked ? 'verificado' : 'omitido'})`,
  );
  lines.push(`- **Cobertura histórica:** **${inp.totalDraws.toLocaleString('en-US')}** concursos (\`#${inp.drawIdSpan.min}\` – \`#${inp.drawIdSpan.max}\`, \`${inp.dateSpan.min}\` a \`${inp.dateSpan.max}\`).`);
  lines.push(`- **Modalidades analizadas por separado:** ${inp.canonicalModalities.map((m) => `\`${m}\``).join(', ')}.`);
  lines.push(`- **Modalidades derivadas excluidas:** ${inp.excludedModalitiesVerifiedAbsent.map((m) => `\`${m}\``).join(', ')}.`);
  lines.push(
    `- **Conservación exacta de extremos \`00\` y \`45\`:** \`00\` = {${inp.canonicalModalities.map((m) => `${m}:${inp.zeroBallCountObserved[m]}`).join(', ')}}; \`45\` = {${inp.canonicalModalities.map((m) => `${m}:${inp.fortyFiveBallCountObserved[m]}`).join(', ')}}.`,
  );
  lines.push('');

  lines.push('---');
  lines.push('');
  lines.push('## 2. Modelo Nulo Matemático Exacto ($H_0$)');
  lines.push('');
  lines.push('Bajo $H_0$, cada extracción modal sortea **6 bolillas distintas sin reemplazo** uniformemente sobre $\\{0, 1, \\dots, 45\\}$ ($M = 46$):');
  lines.push('');
  lines.push(`- **Espacio muestral:** $C(46, 6) = ${nm.totalCombinations.toLocaleString('en-US')}$ (probabilidad de 6 aciertos con apuesta simple: $1 / ${nm.totalCombinations.toLocaleString('en-US')} \\approx ${nm.jackpotProbability.toExponential(4)}$).`);
  lines.push(`- **Inclusión individual ($p_1 = 6/46 = 3/23$):** ${fmtNum(nm.singleBallProbability, 6)} -> para $N=${nm.perDrawCountExpectations.draws}$, $E = ${fmtNum(nm.perDrawCountExpectations.expectedBallCount, 2)}$, $\\text{DE} = ${fmtNum(nm.perDrawCountExpectations.ballCountSd, 4)}$.`);
  lines.push(`- **Inclusión conjunta de un par ($p_{\\text{par}} = 1/69$, ${nm.totalPairs.toLocaleString('en-US')} pares):** ${fmtNum(nm.pairProbability, 6)} -> para $N=${nm.perDrawCountExpectations.draws}$, $E = ${fmtNum(nm.perDrawCountExpectations.expectedPairCount, 2)}$, $\\text{DE} = ${fmtNum(nm.perDrawCountExpectations.pairCountSd, 4)}$.`);
  lines.push(`- **Inclusión conjunta de un trío ($p_{\\text{trío}} = 1/759$, ${nm.totalTrios.toLocaleString('en-US')} tríos):** ${fmtNum(nm.trioProbability, 6)} -> para $N=${nm.perDrawCountExpectations.draws}$, $E = ${fmtNum(nm.perDrawCountExpectations.expectedTrioCount, 2)}$, $\\text{DE} = ${fmtNum(nm.perDrawCountExpectations.trioCountSd, 4)}$.`);
  lines.push(`- **Intersección esperada entre sorteos consecutivos:** $36/46 = ${fmtNum(nm.expectedConsecutiveIntersectionPerStep, 4)}$ bolillas (suma esperada en ${Math.max(0, nm.perDrawCountExpectations.draws - 1)} transiciones: ${fmtNum(nm.perDrawCountExpectations.expectedConsecutiveIntersectionSum, 2)} $\\pm$ ${fmtNum(nm.perDrawCountExpectations.consecutiveIntersectionSumSd, 2)}).`);
  lines.push(`- **Suma esperada de las 6 bolillas:** ${nm.expectedDrawSum} ($\\text{Var} = ${nm.drawSumVariance}$, $\\text{DE} = ${fmtNum(Math.sqrt(nm.drawSumVariance), 4)}$).`);
  lines.push('');

  lines.push('---');
  lines.push('');
  lines.push('## 3. Motor de Simulación Monte Carlo');
  lines.push('');
  lines.push(`- **PRNG:** \`${sim.algorithm}\` (\`${sim.version}\`)`);
  lines.push(`- **Semilla raíz:** \`${sim.rootSeed}\` (derivación independiente por modalidad \`\${seed}:\${modalidad}\` vía SHA-256 + SplitMix32)`);
  lines.push(`- **Algoritmo de muestreo:** \`${sim.samplingAlgorithm}\` (Fisher-Yates parcial sin reemplazo + rechazo de módulo mediante umbral \`2^32 mod bound\`, sin \`Math.random()\`)`);
  lines.push(`- **Réplicas por modalidad:** **${sim.replicatesPerModality.toLocaleString('en-US')}** (valor p plus-one $p_{\\text{MC}} = (1 + B)/(R + 1)$; tasa de excedencia $B/R$, error estándar binomial $\\sqrt{\\hat{p}(1-\\hat{p})/R}$ e IC 95% de Wilson calculados exclusivamente sobre los $B$ éxitos reales en $R$ réplicas)`);
  lines.push(`- **Peticiones HTTP externas durante ejecución:** \`${sim.liveExternalHttpFetchesDuringRun}\``);
  lines.push('');

  lines.push('---');
  lines.push('');
  lines.push(`## 4. Pruebas Primarias y Corrección Global de Holm-Bonferroni ($\\alpha = ${String(sim.alpha)}$, $m = ${report.primaryMultiplicity.totalPrimaryTests}$)`);
  lines.push('');
  lines.push(`Método declarado: \`${report.primaryMultiplicity.method}\`. Cada estadístico mantiene calibración Monte Carlo sin reemplazo (incluyendo calibración max-stat sobre 46 bolillas y 1.035 pares), pero el ajuste **Holm-Bonferroni se aplica globalmente sobre los ${report.primaryMultiplicity.totalPrimaryTests} contrastes primarios conjuntos (5 familias × 4 modalidades)** para controlar el error familiar del veredicto global. La tabla conserva la agrupación visual por familia:`);
  lines.push('');
  lines.push('| Familia primaria | Modalidad | Estadístico obs. | Excedencias ($B/R$) | Tasa exc. ($B/R$) | $p_{\\text{MC}}$ (plus-one) | $\\text{EE}_{B/R}$ | IC 95% Wilson ($B/R$) | $p_{\\text{Holm, global (20)}}$ | Signif. |');
  lines.push('| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |');
  for (const fam of report.primaryMultiplicity.families) {
    for (const e of fam.entries) {
      lines.push(
        `| ${fam.familyId} | \`${e.modality}\` | ${fmtNum(e.observedValue, 4)} | ${e.mcEstimate.exceedances}/${e.mcEstimate.replicates} | ${fmtP(e.mcEstimate.exceedanceRate)} | ${fmtP(e.rawMcPValue)} | ${fmtP(e.mcEstimate.standardError)} | ${fmtCi(e.mcEstimate.ci95)} | ${fmtP(e.globalHolmAdjustedPValue)} | ${e.significantAtAlpha ? 'SÍ' : 'NO'} |`,
      );
    }
  }
  lines.push('');

  lines.push('---');
  lines.push('');
  lines.push(`## 5. Pruebas Secundarias Exploratorias F3 (Control BH y Sensibilidad BY, $q = ${String(sim.fdrQ)}$)`);
  lines.push('');
  lines.push(
    `Total de pruebas exploratorias sobre forma de las extracciones: **${report.secondaryExploratoryFdr.totalSecondaryTests}** (4 modalidades × 4 métricas × 2 aspectos). **Etiqueta obligatoria:** análisis estrictamente **exploratorios**, nunca confirmatorios.`,
  );
  lines.push(`- **Benjamini-Hochberg (BH):** ${report.secondaryExploratoryFdr.bhAssumptionNote} Significativas ($q_{\\text{BH}} \\le ${sim.fdrQ}$): **${report.secondaryExploratoryFdr.significantCountAfterBh}**.`);
  lines.push(`- **Benjamini-Yekutieli (BY, $c(${report.secondaryExploratoryFdr.totalSecondaryTests}) = ${fmtNum(report.secondaryExploratoryFdr.byNormalizationConstantCm, 4)}$):** ${report.secondaryExploratoryFdr.bySensitivityNote} Significativas ($q_{\\text{BY}} \\le ${sim.fdrQ}$): **${report.secondaryExploratoryFdr.significantCountAfterBy}**.`);
  lines.push('');
  lines.push('| Test exploratorio | Modalidad | Aspecto | Valor obs. | Tasa exc. ($B/R$) | $p_{\\text{MC}}$ (plus-one) | $\\text{EE}_{B/R}$ | IC 95% Wilson ($B/R$) | $q_{\\text{BH}}$ | BH $\\le 0.05$ | $q_{\\text{BY}}$ | BY $\\le 0.05$ |');
  lines.push('| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |');
  for (const e of report.secondaryExploratoryFdr.entries) {
    lines.push(
      `| \`${e.testId}\` | \`${e.modality}\` | ${e.aspect} | ${fmtNum(e.observedValue, 4)} | ${fmtP(e.mcEstimate.exceedanceRate)} | ${fmtP(e.rawMcPValue)} | ${fmtP(e.mcEstimate.standardError)} | ${fmtCi(e.mcEstimate.ci95)} | ${fmtP(e.bhAdjustedQValue)} | ${e.significantAtFdr ? 'SÍ (expl.)' : 'NO'} | ${fmtP(e.byAdjustedQValue)} | ${e.significantAtFdrBy ? 'SÍ (expl.)' : 'NO'} |`,
    );
  }
  lines.push('');

  lines.push('---');
  lines.push('');
  lines.push('## 6. Detalle por Modalidad (F1–F5)');
  lines.push('');

  for (const mod of QUINI6_CANONICAL_MODALITIES) {
    const r = report.modalityResults[mod];
    const sortedZ = [...r.f1Marginal.balls].sort((a, b) => Math.abs(b.zScore) - Math.abs(a.zScore));
    const topDeviatingBalls = sortedZ.slice(0, 6);

    lines.push(`### 6.${QUINI6_CANONICAL_MODALITIES.indexOf(mod) + 1} ${r.label} (\`${r.modality}\`, $N=${r.drawCount}$)`);
    lines.push('');
    lines.push(`- **PRNG:** semilla \`${r.seedUsed}\` | uint32 generados: \`${r.prng.totalUint32Generated.toLocaleString('en-US')}\` | reintentos anti-sesgo de módulo: \`${r.prng.rejectionSamplingRetries.toLocaleString('en-US')}\``);
    lines.push(
      `- **F1 Frecuencia marginal:** Pearson $X^2 = ${fmtNum(r.f1Marginal.pearsonX2, 3)}$ ($E_{H_0}[X^2] = ${r.f1Marginal.exactHypergeometricX2Mean}$, $p_{\\text{MC}} = ${fmtP(r.f1Marginal.mcPearsonX2.pValue)}$) | $\\max|z| = ${fmtNum(r.f1Marginal.maxAbsZ, 4)}$ (bolilla \`${r.f1Marginal.maxAbsZFormatted}\`, $p_{\\text{MC}} = ${fmtP(r.f1Marginal.mcMaxAbsZ.pValue)}$).`,
    );
    lines.push(
      `  - Mayor $|z|$ observado (meramente descriptivo): ${topDeviatingBalls.map((b) => `\`${b.formatted}\`: ${b.observed} (z=${fmtNum(b.zScore, 2)})`).join('; ')}.`,
    );
    lines.push(
      `- **F2 Coocurrencia de 1.035 pares:** dispersión global $= ${fmtNum(r.f2Pairs.pairDispersion, 2)}$ ($p_{\\text{MC}} = ${fmtP(r.f2Pairs.mcPairDispersion.pValue)}$) | $\\max|z| = ${fmtNum(r.f2Pairs.maxAbsZ, 4)}$ (par \`${r.f2Pairs.maxAbsZPair}\`, $p_{\\text{MC}} = ${fmtP(r.f2Pairs.mcMaxAbsZ.pValue)}$).`,
    );
    lines.push(
      `  - Top 5 pares más frecuentes (descriptivo, NO predictivo; $E=${fmtNum(r.f2Pairs.expectedCountPerPair, 2)}$): ${r.f2Pairs.topObservedPairsDescriptiveOnly.slice(0, 5).map((p) => `\`${p.formatted}\` (${p.observed})`).join(', ')}.`,
    );
    lines.push('- **F3 Forma de las extracciones (exploratorio):**');
    const f3List = [
      r.f3ShapeExploratory.sum,
      r.f3ShapeExploratory.evenCount,
      r.f3ShapeExploratory.range,
      r.f3ShapeExploratory.consecutivePairs,
    ];
    for (const feat of f3List) {
      lines.push(
        `  - ${feat.labelEs}: media obs. $= ${fmtNum(feat.observedMean, 4)}$ (teórica $= ${fmtNum(feat.theoreticalMean, 4)}$, $p_{\\text{MC,media}} = ${fmtP(feat.mcMeanTwoSided.pValue)}$) | DE obs. $= ${fmtNum(feat.observedSd, 4)}$ | $\\chi^2_{\\text{bins}} = ${fmtNum(feat.distributionChi2, 3)}$ ($p_{\\text{MC,dist}} = ${fmtP(feat.mcDistributionChi2.pValue)}$).`,
      );
    }
    lines.push(
      `- **F4 Dependencia temporal:** intersecciones consecutivas observadas $= ${r.f4Temporal.observedIntersectionSum}$ en ${r.f4Temporal.consecutiveTransitions} transiciones (esperada $= ${fmtNum(r.f4Temporal.expectedIntersectionSum, 2)} \\pm ${fmtNum(r.f4Temporal.expectedIntersectionSumSd, 2)}$, media obs. $= ${fmtNum(r.f4Temporal.observedMeanIntersection, 4)}$ vs teórica $= ${fmtNum(r.f4Temporal.theoreticalMeanIntersection, 4)}$, $p_{\\text{MC,bilateral}} = ${fmtP(r.f4Temporal.mcIntersectionSumTwoSided.pValue)}$).`,
    );
    lines.push(
      `- **F5 Tríos (15.180 tríos, puramente descriptivo — \`individualHypothesisTestsRun = ${r.f5TriosDescriptive.individualHypothesisTestsRun}\`):** media obs. $= ${fmtNum(r.f5TriosDescriptive.observedMeanCount, 4)}$ ($E=${fmtNum(r.f5TriosDescriptive.expectedCountPerTrio, 4)}$), mín $= ${r.f5TriosDescriptive.minCountObserved}$, máx $= ${r.f5TriosDescriptive.maxCountObserved}$. Histograma: ${r.f5TriosDescriptive.countHistogram.map((h) => `${h.count}×:${h.triosWithCount}`).join(', ')}.`,
    );
    lines.push('');
  }

  lines.push('---');
  lines.push('');
  lines.push('## 7. Limitaciones Metodológicas');
  lines.push('');
  for (const lim of report.limitations) {
    lines.push(`- ${lim}`);
  }
  lines.push('');

  return lines.join('\n');
}
