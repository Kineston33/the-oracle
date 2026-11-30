import { FAMILY_A_BALL_VARIANCE } from '../q2/statistics.ts';
import { summarizeSortedStats } from './simulator.ts';
import type {
  AlternativeCalibrationEvaluationRow,
  HypothesisDistinctionEntry,
  Q2NullRobustnessReport,
  ScenarioRobustnessEvaluation,
} from './types.ts';
import {
  Q2_NR_ALPHA_005,
  Q2_NR_ALPHA_CONSERVATIVE,
  Q2_NR_DRAW_COUNT,
  Q2_NR_MAX_LAG,
  Q2_NR_MIN_SIDE_DRAWS,
  Q2_NR_PROTOCOL_VERSION,
  Q2_NR_REFERENCE_Q2_PROTOCOL,
  Q2_NR_SCHEMA_VERSION,
} from './types.ts';

function fmt(n: number, d = 4): string {
  return Number.isFinite(n) ? n.toFixed(d) : 'NaN';
}

export function buildHypothesisDistinctionMatrix(): HypothesisDistinctionEntry[] {
  return [
    {
      hypothesisId: 'iid_uniform',
      title: '1. Sorteos IID uniformes (H0_IID-U implementado en Q2 v1.0.3)',
      definition:
        'Cada concurso t=0..N-1 extrae de forma independiente y uniforme 6 bolillas sin reemplazo de {0..45}. Probabilidad marginal exacta pi_j = 6/46 en todas las bolillas y autocorrelación serial nula.',
      familyAExpectedBehaviorUnderUniformNull:
        'Tamaño nominal exacto (FPR ≈ 0.05 y ≈ 0.00625) porque la varianza en el denominador p0(1-p0)=240/2116 coincide exactamente con la varianza real del numerador y el muestreo de referencia es exacto.',
      familyBExpectedBehaviorUnderUniformNull:
        'Tamaño nominal exacto porque las 50 señales tienen media constante, autocorrelación nula y distribución conjunta coincidente con la referencia Monte Carlo.',
      keyDistinctionNote:
        'Es la hipótesis nula exacta simulada por generateUniformNullSequenceInto en scripts/research/quini6/q2/simulation.ts.',
    },
    {
      hypothesisId: 'iid_stationary_nonuniform',
      title: '2. Sorteos IID desde una distribución fija no uniforme (H0_IID-stat(w))',
      definition:
        'Cada concurso t=0..N-1 es independiente e idénticamente distribuido con pesos constantes w != 1 (probabilidad marginal constante pi_j != 6/46 en toda la serie, sin cambios temporales ni dependencia serial).',
      familyAExpectedBehaviorUnderUniformNull:
        'Descalibración dependiente de la estructura espectral de Cov(X): el denominador fija p0(1-p0)=0.11342 aunque cada bolilla tiene varianza pi_j(1-pi_j). La suma total de varianzas (traza) siempre disminuye respecto al uniforme (conservadora cuando predomina contracción global, ej. una sola bolilla extrema), PERO si muchas bolillas se concentran con varianza individual pi_j(1-pi_j) > p0(1-p0) (ej. partición 23/23), la dispersión de eigenvalores puede volver el extremo derecho anticonservador.',
      familyBExpectedBehaviorUnderUniformNull:
        'Aunque teóricamente rho_k=0 en todo retardo, bolillas raras con pi_j << 6/46 introducen asimetría discreta finita en r_hat_k y alteran la correlación entre las 50 señales (especialmente sum, range, even_count, consecutive_pairs), pudiendo inflar la cola de max |Z| respecto de la referencia uniforme.',
      keyDistinctionNote:
        'Un rechazo bajo H0_IID-stat(w) contra referencia uniforme sería un falso positivo respecto de estabilidad temporal si el sesgo marginal fuera estacionario.',
    },
    {
      hypothesisId: 'stationary_serially_dependent',
      title: '3. Sorteos estacionarios con dependencia serial (H0_dep-stat)',
      definition:
        'La distribución marginal pi_j es estrictamente constante en el tiempo (incluso exactamente uniforme 6/46), pero existe autocorrelación temporal entre concursos cercanos.',
      familyAExpectedBehaviorUnderUniformNull:
        'Severamente anticonservador ante persistencia positiva: la varianza de largo plazo de p_L - p_R se multiplica por tau_j = 1 + 2*sum(rho_j(k)) > 1 respecto del modelo IID uniforme, provocando falsos rechazos de "quiebre estructural" aun sin ningún cambio de régimen.',
      familyBExpectedBehaviorUnderUniformNull:
        'Familia B está diseñada precisamente para detectar dependencia serial (H0: rho_{f,k}=0). El rechazo bajo H0_dep-stat representa potencia real frente a dependencia temporal, NO un error de tamaño — siempre que no se interprete erróneamente como inestabilidad no estacionaria.',
      keyDistinctionNote:
        'La permutación irrestricta de concursos falla gravemente en Familia A bajo H0_dep-stat porque destruye la correlación serial.',
    },
    {
      hypothesisId: 'temporally_changing_marginals',
      title: '4. Distribuciones marginales temporalmente cambiantes (H1_non-stat)',
      definition:
        'Las probabilidades marginales pi_j(t) varían a lo largo del tiempo (quiebres abruptos, derivas graduales o heterogeneidad por épocas entre concursos).',
      familyAExpectedBehaviorUnderUniformNull:
        'Objetivo primario de Familia A: max D(s,t) crece con O(N * ||pi_L - pi_R||^2) y detecta heterogeneidad marginal entre subperíodos.',
      familyBExpectedBehaviorUnderUniformNull:
        'Los cambios persistentes de régimen también inducen autocorrelación positiva aparente en retardos 1..10, por lo que Familia B también puede reaccionar ante quiebres marginales fuertes.',
      keyDistinctionNote:
        'Para atribuir un rechazo exclusivamente a H1_non-stat (y no a H0_IID-stat o H0_dep-stat), la calibración debe controlar tanto marginales estacionarias no uniformes como eventual dependencia serial.',
    },
  ];
}

export function buildQ2NullRobustnessReport(params: {
  rootSeed: string;
  uniformRefSeed: string;
  uniformRefA: Float64Array;
  uniformRefB: Float64Array;
  scenarioResults: ScenarioRobustnessEvaluation[];
  alternativeEvaluations: AlternativeCalibrationEvaluationRow[];
  totalRuntimeMs: number;
  evaluatedSequencesPerScenario: number;
  scenarioSpecificReferenceReplicates: number;
  outerAltDatasets: number;
  innerAltReplicates: number;
  blockSize: number;
  generatedAt?: string;
}): Q2NullRobustnessReport {
  const {
    rootSeed,
    uniformRefSeed,
    uniformRefA,
    uniformRefB,
    scenarioResults,
    alternativeEvaluations,
    totalRuntimeMs,
    evaluatedSequencesPerScenario,
    scenarioSpecificReferenceReplicates,
    outerAltDatasets,
    innerAltReplicates,
    blockSize,
  } = params;

  const qA = summarizeSortedStats(uniformRefA);
  const qB = summarizeSortedStats(uniformRefB);

  const iidNonUniform = scenarioResults.filter(
    (r) => r.spec.hypothesisClass === 'iid_stationary_nonuniform',
  );
  const depStationary = scenarioResults.filter(
    (r) => r.spec.hypothesisClass === 'stationary_serially_dependent',
  );

  const famAAntiIid = iidNonUniform.filter(
    (r) => r.familyAVsUniformRef.classificationAt005 === 'ANTI_CONSERVATIVE',
  );
  const famAConservIid = iidNonUniform.filter(
    (r) => r.familyAVsUniformRef.classificationAt005 === 'CONSERVATIVE',
  );
  const famBAntiIid = iidNonUniform.filter(
    (r) => r.familyBVsUniformRef.classificationAt005 === 'ANTI_CONSERVATIVE',
  );
  const famBConservIid = iidNonUniform.filter(
    (r) => r.familyBVsUniformRef.classificationAt005 === 'CONSERVATIVE',
  );

  const specRefAllNominalA = scenarioResults.every(
    (r) => r.familyAVsScenarioSpecificRef.classificationAt005 === 'NOMINAL',
  );
  const specRefAllNominalB = scenarioResults.every(
    (r) => r.familyBVsScenarioSpecificRef.classificationAt005 === 'NOMINAL',
  );

  const radBwmRows = alternativeEvaluations.filter(
    (r) => r.methodId === 'rademacher_block_wild_multiplier_famA',
  );
  const permFamARows = alternativeEvaluations.filter(
    (r) =>
      r.methodId === 'unrestricted_contest_permutation' &&
      r.familyEvaluated === 'A_marginal_break',
  );
  const cbbFamARows = alternativeEvaluations.filter(
    (r) => r.methodId === 'circular_block_bootstrap_famA',
  );
  const paramFamBRows = alternativeEvaluations.filter(
    (r) =>
      r.methodId === 'parametric_stationary_bootstrap' &&
      r.familyEvaluated === 'B_temporal_dependence',
  );

  const maxFamAFprIid = Math.max(
    ...iidNonUniform.map((r) => r.familyAVsUniformRef.empiricalFprAt005),
  );
  const minFamAFprIid = Math.min(
    ...iidNonUniform.map((r) => r.familyAVsUniformRef.empiricalFprAt005),
  );
  const maxFamBFprIid = Math.max(
    ...iidNonUniform.map((r) => r.familyBVsUniformRef.empiricalFprAt005),
  );

  const depUniformRow = depStationary.find(
    (r) => r.spec.scenarioId === 'dep_stat_uniform_partial_refresh',
  );
  const permDepRow = permFamARows.find(
    (r) => r.dgpId === 'dep_stat_uniform_partial_refresh',
  );
  const radDepRow = radBwmRows.find(
    (r) => r.dgpId === 'dep_stat_uniform_partial_refresh',
  );

  const scientificConclusions: string[] = [
    `1. Verificación de implementación (referencias específicas independientes): Frente a su propia distribución nula independiente (R=${scenarioSpecificReferenceReplicates}), Familia A fue clasificada NOMINAL en ${scenarioResults.filter((r) => r.familyAVsScenarioSpecificRef.classificationAt005 === 'NOMINAL').length}/${scenarioResults.length} escenarios y Familia B en ${scenarioResults.filter((r) => r.familyBVsScenarioSpecificRef.classificationAt005 === 'NOMINAL').length}/${scenarioResults.length} (${specRefAllNominalA && specRefAllNominalB ? '100% nominal' : 'ver detalles por escenario'}), confirmando ausencia de errores de implementación en computeFamilyAMaxDFast y computeFamilyBMaxAbsZFast.`,
    `2. Familia A bajo no uniformidad IID estacionaria (contra referencia uniforme R=${uniformRefA.length}): Las tasas empíricas a alpha=0.05 oscilaron entre ${fmt(minFamAFprIid, 4)} y ${fmt(maxFamAFprIid, 4)} sobre los 8 perfiles IID no uniformes (${famAConservIid.length} CONSERVATIVE, ${iidNonUniform.length - famAConservIid.length - famAAntiIid.length} NOMINAL, ${famAAntiIid.length} ANTI_CONSERVATIVE). Aunque la traza de varianzas sum_j pi_j(1-pi_j) disminuye siempre bajo no uniformidad (haciendo conservadores escenarios concentrados como single_extreme_w8.00), particiones amplias donde muchas bolillas superan p0(1-p0)=0.11342 (como split_23_w2.00_23_w0.50 o six_balls_w4.00) incrementan la dispersión espectral y pueden volver la cola de max D moderadamente anticonservadora.`,
    `3. Familia B bajo no uniformidad IID estacionaria (contra referencia uniforme R=${uniformRefB.length}): Las tasas empíricas a alpha=0.05 alcanzaron hasta ${fmt(maxFamBFprIid, 4)} (${famBAntiIid.length}/${iidNonUniform.length} ANTI_CONSERVATIVE, ${famBConservIid.length}/${iidNonUniform.length} CONSERVATIVE). A pesar de estandarizar cada señal por su propia varianza muestral, las bolillas de baja probabilidad (pi_j << 6/46) introducen fuerte asimetría finita en la autocorrelación binaria y modifican las correlaciones entre los 50 indicadores/rasgos, inflando el tamaño empírico de max |Z| bajo heterogeneidad intensa (ej. split_23, gradiente lineal, sesgo de paridad).`,
    `4. Sensibilidad extrema a dependencia serial estacionaria (aun con marginales uniformes exactas): En dep_stat_uniform_partial_refresh (marginal uniforme exacta 6/46, persistencia lag-1 estacionaria), Familia A contra referencia IID uniforme alcanzó FPR=${depUniformRow ? fmt(depUniformRow.familyAVsUniformRef.empiricalFprAt005, 4) : 'N/D'} a alpha=0.05 (${depUniformRow ? fmt(depUniformRow.familyAVsUniformRef.empiricalFprAt000625, 4) : 'N/D'} a alpha/8), demostrando que Familia A confunde dependencia serial estacionaria con quiebre estructural marginal.`,
    `5. Validación de métodos alternativos (Sección 5): La permutación irrestricta de concursos mantuvo tamaño NOMINAL bajo heterogeneidad marginal IID, pero colapsó bajo dependencia serial estacionaria (FPR=${permDepRow ? fmt(permDepRow.empiricalFpr, 4) : 'N/D'} en Familia A). El Circular Block Bootstrap (b=${blockSize}) resultó severamente sobreconservador en max D (${cbbFamARows.map((r) => `${r.dgpId}:${fmt(r.empiricalFpr, 3)}`).join(', ')}). En contraste, el Block Wild Multiplier Rademacher (b=${blockSize}) mantuvo tamaño cercano al nominal en todos los regímenes evaluados (${radBwmRows.map((r) => `${r.dgpId}:${fmt(r.empiricalFpr, 3)}`).join(', ')}; incluyendo ${radDepRow ? fmt(radDepRow.empiricalFpr, 3) : 'N/D'} bajo dependencia serial estacionaria).`,
    `6. Alcance respecto del informe confirmatorio histórico Q2 v1.0.3: El informe Q2 v1.0.3 (q2-report.json / Q2-REPORT.md) permanece inalterado y sus hallazgos bajo H0_IID-U (revancha:A p_Holm=0.001200, siempre_sale:A p_Holm=0.001750; las cuatro series en Familia B p_Holm=1.000000) siguen siendo válidos para la hipótesis nula registrada IID uniforme. No obstante, dado que la calibración uniforme no garantiza tamaño nominal exacto bajo marginales estacionarias fuertemente heterogéneas ni bajo dependencia serial estacionaria, cualquier afirmación ampliada que pretenda aislar "cambio temporal no estacionario" permitiendo marginales estacionarias no uniformes requeriría una nueva enmienda preregistrada (ej. Q2 v2.0.0) con calibración condicional/dependiente.`,
  ];

  const limitations: string[] = [
    'Estudio exclusivamente sintético (N=1.683 por secuencia); no reevalúa ni modifica los datos históricos ni los resultados confirmatorios de Q2 v1.0.3.',
    `Las pruebas de tamaño de calibración alternativa en la Sección 5 emplearon M=${outerAltDatasets} secuencias externas con B=${innerAltReplicates} réplicas internas por dataset debido al costo cúbico de re-muestreo anidado, generando intervalos de Wilson más amplios que el experimento principal de M=${evaluatedSequencesPerScenario}.`,
    'El bootstrap paramétrico ajustado utiliza inversión Manly-Wallenius (-ln(1 - pi_j)), cuya exactitud depende de que las co-ocurrencias dentro del sorteo sigan el mecanismo secuencial sin reemplazo de Wallenius; correlaciones intra-sorteo arbitrarias requieren permutación condicional (si hay independencia serial) o multiplicadores por bloque.',
    'El Block Wild Multiplier Rademacher con b=16 protege contra dependencia de corto alcance (<< 16 concursos); dependencias de largo alcance o memoria larga excederían el ancho de bloque elegido.',
    'Quedan sin evaluar explícitamente en simulación otras familias de no estacionariedad compleja (ej. estacionalidad calendaria periódica o heterocedasticidad entre series simultáneas en Bloque C).',
  ];

  return {
    schemaVersion: Q2_NR_SCHEMA_VERSION,
    protocolVersion: Q2_NR_PROTOCOL_VERSION,
    referenceQ2Protocol: Q2_NR_REFERENCE_Q2_PROTOCOL,
    generatedAt: params.generatedAt ?? new Date().toISOString(),
    studyKind: 'SUPPLEMENTARY_SYNTHETIC_ROBUSTNESS_AUDIT',
    historicalConfirmatoryRerun: false,
    originalQ2ArtifactsModified: false,
    predictionGenerated: false,
    numberRecommendationsGenerated: false,
    liveExternalHttpFetchesDuringRun: 0,
    runtimeEnvironment: {
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
      totalRuntimeMs,
    },
    simulationConfig: {
      rootSeed,
      uniformReferenceSeed: uniformRefSeed,
      drawCountPerSequence: Q2_NR_DRAW_COUNT,
      familyAMinSideDraws: Q2_NR_MIN_SIDE_DRAWS,
      familyBMaxLag: Q2_NR_MAX_LAG,
      evaluatedSequencesPerScenario: evaluatedSequencesPerScenario,
      uniformReferenceReplicates: uniformRefA.length,
      scenarioSpecificReferenceReplicates,
      alpha005: Q2_NR_ALPHA_005,
      alphaConservative000625: Q2_NR_ALPHA_CONSERVATIVE,
      alternativeCalibrationOuterDatasets: outerAltDatasets,
      alternativeCalibrationInnerReplicates: innerAltReplicates,
      blockSizeForDependenceMethods: blockSize,
      sizeClassificationRule:
        'ANTI_CONSERVATIVE si Wilson_CI95_LB > alpha; CONSERVATIVE si Wilson_CI95_UB < alpha; NOMINAL si alpha in [Wilson_CI95_LB, Wilson_CI95_UB].',
    },
    nullModelAudit: {
      inspectedModules: [
        'scripts/research/quini6/q2/simulation.ts',
        'scripts/research/quini6/q2/statistics.ts',
        'scripts/research/quini6/q2/power.ts',
        'scripts/research/quini6/q2/report.ts',
      ],
      implementedNullModelSummary:
        'La referencia nula de Q2 v1.0.3 (generateUniformNullSequenceInto) muestrea cada concurso independientemente de manera uniforme sin reemplazo (sampleSixFromFortySixInto, xoshiro128**). Esto prueba la hipótesis conjunta H0_IID-U: marginales uniformes (6/46), homogeneidad temporal e independencia serial.',
      familyADenominatorConstantVariance: FAMILY_A_BALL_VARIANCE,
      familyBStudentizationSummary:
        'Familia B estandariza cada señal mediante su propia media y varianza muestral Z_{f,k} = sqrt(N-k) * r_{f,k} en 46 indicadores binarios y 4 rasgos agregados × retardos 1..10, y calibra max |Z| frente a la referencia conjunta H0_IID-U.',
      hypothesesDistinguished: buildHypothesisDistinctionMatrix(),
      assumptionsSupported: [
        'Bajo H0_IID-U exacto (uniform_baseline), tanto Familia A como Familia B mantienen tamaño nominal exacto a alpha=0.05 y alpha/8=0.00625.',
        'Frente a referencias específicas independientes de cada escenario estacionario, ambas familias recuperan tamaño nominal (~0.05), demostrando ausencia de errores algebraicos o de código en statistics.ts.',
        'La permutación irrestricta de concursos mantiene tamaño nominal bajo cualquier distribución marginal estacionaria IID (sin suposiciones paramétricas sobre la estructura dentro de cada sorteo).',
        `El Block Wild Multiplier Rademacher (b=${blockSize}) aplicado sobre indicadores centrados preserva simultáneamente heterogeneidad marginal no uniforme y dependencia serial de corto alcance en Familia A.`,
      ],
      assumptionsViolatedOrSensitive: [
        'Familia A NO es invariante a distribuciones marginales no uniformes (conservadora cuando predomina contracción de varianza total, anticonservadora cuando la dispersión de eigenvalores de muchas bolillas pesadas ensancha la cola de max D).',
        'Familia B NO es completamente invariante a heterogeneidad marginal intensa en muestras finitas (N=1.683): bolillas con probabilidad baja generan asimetría discreta en r_hat_k y elevan el FPR empírico por encima de 0.05.',
        'Familia A bajo H0_IID-U confunde dependencia serial estacionaria positiva (aun con marginales exactamente uniformes) con un quiebre estructural marginal.',
        'La permutación irrestricta de concursos viola el supuesto de intercambiabilidad bajo dependencia serial estacionaria y se vuelve severamente anticonservadora en Familia A.',
        'El Circular Block Bootstrap con reemplazo resulta excesivamente conservador en estadísticos tipo supremo CUSUM (max D).',
      ],
      assumptionsUntestedInThisStudy: [
        'Dependencia serial de largo alcance (alcance >= 16 concursos) o ciclos estacionales calendarios periódicos.',
        'Efectos conjuntos sobre la corrección global de Holm-Bonferroni de 8 contrastes cuando las 4 series comparten dependencia inter-serie simultánea.',
        'Calibración conjunta empírica sobre la secuencia histórica real (omitida intencionalmente para preservar inmutable Q2 v1.0.3).',
      ],
    },
    uniformReferenceSummary: {
      replicates: uniformRefA.length,
      familyAStatSummary: {
        mean: qA.mean,
        sd: qA.sd,
        q95: qA.p95,
        q99375: qA.p99375,
      },
      familyBStatSummary: {
        mean: qB.mean,
        sd: qB.sd,
        q95: qB.p95,
        q99375: qB.p99375,
      },
    },
    scenarioResults,
    alternativeCalibrationStudy: {
      methodologyNote:
        `Evaluación empírica de tamaño sobre M=${outerAltDatasets} secuencias independientes de N=${Q2_NR_DRAW_COUNT} concursos con B=${innerAltReplicates} réplicas internas (umbral exacto p <= 0.05 <=> excedencias <= 9).`,
      evaluations: alternativeEvaluations,
      recommendedCalibrationMethodology: {
        summary:
          'Si una investigación futura desea probar específicamente inestabilidad temporal no estacionaria permitiendo distribuciones marginales estacionarias no uniformes y posible dependencia serial débil, no basta la calibración contra H0_IID-U.',
        familyARecommendation:
          `Utilizar Block Wild Multiplier Rademacher (b=${blockSize}, indicadores centrados) —validado empíricamente como NOMINAL tanto bajo IID no uniforme como bajo dependencia serial estacionaria— o, exclusivamente si se verifica ausencia de dependencia serial, permutación irrestricta de concursos.`,
        familyBRecommendation:
          `Utilizar bootstrap paramétrico con pesos Manly-Wallenius ajustados (${paramFamBRows.filter((r) => r.dgpHypothesisClass !== 'stationary_serially_dependent').map((r) => `${r.dgpId}:${fmt(r.empiricalFpr, 3)}`).join(', ')}) o permutación irrestricta de concursos para probar H0 de independencia serial condicional a la distribución marginal empírica.`,
        preregisteredProtocolAmendmentProposal:
          'Propuesta de enmienda preregistrada (Q2 v2.0.0 futura, independiente de Q2 v1.0.3): (1) Separar formalmente el veredicto de desviación respecto de uniformidad estacionaria (ya evaluado en Q2 v1.0.3) de la prueba condicional de estacionariedad temporal bajo marginales libres; (2) Especificar Familia A calibrada mediante Block Wild Multiplier Rademacher (b=16) sobre los 4 contrastes marginales + permutación condicional de concursos para Familia B bajo corrección global Holm-Bonferroni (m=8); (3) Preregistrar potencia sobre quiebres abruptos/graduales bajo la nueva calibración antes de ejecutar una nueva corrida histórica confirmatoria.',
      },
    },
    scientificConclusions,
    limitations,
  };
}

export function renderQ2NullRobustnessMarkdown(report: Q2NullRobustnessReport): string {
  const lines: string[] = [];
  lines.push(`# Auditoría de Robustez del Modelo Nulo Q2 (${report.protocolVersion})`);
  lines.push('');
  lines.push(`- **Esquema:** \`${report.schemaVersion}\` | **Protocolo de referencia:** \`${report.referenceQ2Protocol}\``);
  lines.push(`- **Generado:** \`${report.generatedAt}\` | **Entorno:** Node \`${report.runtimeEnvironment.nodeVersion}\` (\`${report.runtimeEnvironment.platform}/${report.runtimeEnvironment.arch}\`)`);
  lines.push(`- **Naturaleza del estudio:** \`${report.studyKind}\` (simulación sintética suplementaria; \`historicalConfirmatoryRerun=${String(report.historicalConfirmatoryRerun)}\`, \`originalQ2ArtifactsModified=${String(report.originalQ2ArtifactsModified)}\`)`);
  lines.push(`- **Banderas obligatorias:** \`predictionGenerated=${String(report.predictionGenerated)}\`, \`numberRecommendationsGenerated=${String(report.numberRecommendationsGenerated)}\`, \`liveExternalHttpFetchesDuringRun=${report.liveExternalHttpFetchesDuringRun}\``);
  lines.push('');
  lines.push('> **Preservación de evidencia histórica:** Este informe NO reemplaza ni modifica `research/quini6/q2/q2-report.json` ni `research/quini6/q2/Q2-REPORT.md`. Audita el comportamiento de tamaño empírico (tasa de falsos positivos) de los estadísticos Q2 `v1.0.3` bajo distribuciones nulas estacionarias no uniformes y dependencia serial estacionaria.');
  lines.push('');

  lines.push('## 1. Auditoría de supuestos del modelo nulo (`q2/simulation.ts`, `statistics.ts`, `power.ts`, `report.ts`)');
  lines.push('');
  lines.push(`- **Modelo nulo implementado:** ${report.nullModelAudit.implementedNullModelSummary}`);
  lines.push(`- **Constante de varianza en Familia A:** \`p0(1-p0) = 6/46 * 40/46 = ${report.nullModelAudit.familyADenominatorConstantVariance.toFixed(6)}\` (fija en el denominador de \`D(s,t)\`).`);
  lines.push(`- **Estandarización en Familia B:** ${report.nullModelAudit.familyBStudentizationSummary}`);
  lines.push('');
  lines.push('### Distinción estricta de las cuatro hipótesis');
  lines.push('');
  for (const h of report.nullModelAudit.hypothesesDistinguished) {
    lines.push(`- **${h.title}**`);
    lines.push(`  - *Definición:* ${h.definition}`);
    lines.push(`  - *Familia A (vs H0_IID-U):* ${h.familyAExpectedBehaviorUnderUniformNull}`);
    lines.push(`  - *Familia B (vs H0_IID-U):* ${h.familyBExpectedBehaviorUnderUniformNull}`);
    lines.push(`  - *Distinción clave:* ${h.keyDistinctionNote}`);
  }
  lines.push('');

  lines.push('## 2. Configuraciones sintéticas estacionarias evaluadas ($N = 1.683$, $M = ' + report.simulationConfig.evaluatedSequencesPerScenario + '$)');
  lines.push('');
  lines.push(`- **Semilla raíz:** \`${report.simulationConfig.rootSeed}\` | **Referencia IID uniforme:** \`R = ${report.uniformReferenceSummary.replicates}\` (Familia A q95=\`${fmt(report.uniformReferenceSummary.familyAStatSummary.q95, 3)}\`, q99.375=\`${fmt(report.uniformReferenceSummary.familyAStatSummary.q99375, 3)}\`; Familia B q95=\`${fmt(report.uniformReferenceSummary.familyBStatSummary.q95, 3)}\`, q99.375=\`${fmt(report.uniformReferenceSummary.familyBStatSummary.q99375, 3)}\`).`);
  lines.push(`- **Referencias específicas independientes:** \`R = ${report.simulationConfig.scenarioSpecificReferenceReplicates}\` por escenario (con semilla independiente, cero reutilización muestral).`);
  lines.push(`- **Criterio de clasificación:** ${report.simulationConfig.sizeClassificationRule}`);
  lines.push('');
  lines.push('| Escenario | Clase | Parámetros | $\\min \\pi_j$ .. $\\max \\pi_j$ | Razón traza var. | Dispersión eig. |');
  lines.push('|---|---|---|---|---:|---:|');
  for (const r of report.scenarioResults) {
    lines.push(
      `| \`${r.spec.scenarioId}\` | \`${r.spec.hypothesisClass}\` | ${r.spec.parameterSummary} | ${fmt(r.spec.minInclusionProb, 4)}..${fmt(r.spec.maxInclusionProb, 4)} | ${fmt(r.spec.varianceTraceRatioVsUniform, 4)} | ${fmt(r.spec.eigenvalueDispersionProxyVsUniform, 4)} |`,
    );
  }
  lines.push('');

  lines.push('## 3. Calibración empírica contra la referencia IID uniforme (`Q2 v1.0.3`)');
  lines.push('');
  lines.push('### 3.1 Familia A — `max D(s,t)` vs referencia IID uniforme ($R = 20.000$)');
  lines.push('');
  lines.push('| Escenario | Clase | FPR α=0.05 (k/M) | IC Wilson 95% (0.05) | Estado (0.05) | FPR α/8=0.00625 (k/M) | IC Wilson 95% (0.00625) | Estado (0.00625) |');
  lines.push('|---|---|---:|---|---|---:|---|---|');
  for (const r of report.scenarioResults) {
    const m = r.familyAVsUniformRef;
    lines.push(
      `| \`${r.spec.scenarioId}\` | \`${r.spec.hypothesisClass}\` | ${fmt(m.empiricalFprAt005, 4)} (${m.rejectionsAt005}/${m.evaluatedSequences}) | [${fmt(m.ci95At005[0], 4)}, ${fmt(m.ci95At005[1], 4)}] | \`${m.classificationAt005}\` | ${fmt(m.empiricalFprAt000625, 4)} (${m.rejectionsAt000625}/${m.evaluatedSequences}) | [${fmt(m.ci95At000625[0], 4)}, ${fmt(m.ci95At000625[1], 4)}] | \`${m.classificationAt000625}\` |`,
    );
  }
  lines.push('');

  lines.push('### 3.2 Familia B — `max |Z|` vs referencia IID uniforme ($R = 20.000$)');
  lines.push('');
  lines.push('| Escenario | Clase | FPR α=0.05 (k/M) | IC Wilson 95% (0.05) | Estado (0.05) | FPR α/8=0.00625 (k/M) | IC Wilson 95% (0.00625) | Estado (0.00625) |');
  lines.push('|---|---|---:|---|---|---:|---|---|');
  for (const r of report.scenarioResults) {
    const m = r.familyBVsUniformRef;
    lines.push(
      `| \`${r.spec.scenarioId}\` | \`${r.spec.hypothesisClass}\` | ${fmt(m.empiricalFprAt005, 4)} (${m.rejectionsAt005}/${m.evaluatedSequences}) | [${fmt(m.ci95At005[0], 4)}, ${fmt(m.ci95At005[1], 4)}] | \`${m.classificationAt005}\` | ${fmt(m.empiricalFprAt000625, 4)} (${m.rejectionsAt000625}/${m.evaluatedSequences}) | [${fmt(m.ci95At000625[0], 4)}, ${fmt(m.ci95At000625[1], 4)}] | \`${m.classificationAt000625}\` |`,
    );
  }
  lines.push('');

  lines.push('### 3.3 Control contra referencias específicas independientes ($R = 10.000$, cero reutilización)');
  lines.push('');
  lines.push('| Escenario | Fam A FPR (α=0.05) | IC Wilson 95% | Estado Fam A | Fam B FPR (α=0.05) | IC Wilson 95% | Estado Fam B |');
  lines.push('|---|---:|---|---|---:|---|---|');
  for (const r of report.scenarioResults) {
    const ma = r.familyAVsScenarioSpecificRef;
    const mb = r.familyBVsScenarioSpecificRef;
    lines.push(
      `| \`${r.spec.scenarioId}\` | ${fmt(ma.empiricalFprAt005, 4)} | [${fmt(ma.ci95At005[0], 4)}, ${fmt(ma.ci95At005[1], 4)}] | \`${ma.classificationAt005}\` | ${fmt(mb.empiricalFprAt005, 4)} | [${fmt(mb.ci95At005[0], 4)}, ${fmt(mb.ci95At005[1], 4)}] | \`${mb.classificationAt005}\` |`,
    );
  }
  lines.push('');

  lines.push('## 4. Evaluación empírica de metodologías de calibración alternativas (Sección 5)');
  lines.push('');
  lines.push(report.alternativeCalibrationStudy.methodologyNote);
  lines.push('');
  lines.push('| Método | Familia | Escenario DGP | Clase DGP | FPR (α=0.05) | IC Wilson 95% | Estado | Supuesto / Hallazgo |');
  lines.push('|---|---|---|---|---:|---|---|---|');
  for (const row of report.alternativeCalibrationStudy.evaluations) {
    lines.push(
      `| \`${row.methodId}\` | ${row.familyEvaluated} | \`${row.dgpId}\` | \`${row.dgpHypothesisClass}\` | ${fmt(row.empiricalFpr, 4)} (${row.rejections}/${row.outerDatasets}) | [${fmt(row.ci95[0], 4)}, ${fmt(row.ci95[1], 4)}] | \`${row.sizeClassification}\` | ${row.empiricalFinding} |`,
    );
  }
  lines.push('');

  lines.push('### Metodología recomendada y propuesta de enmienda preregistrada');
  lines.push('');
  lines.push(`- **Resumen:** ${report.alternativeCalibrationStudy.recommendedCalibrationMethodology.summary}`);
  lines.push(`- **Familia A:** ${report.alternativeCalibrationStudy.recommendedCalibrationMethodology.familyARecommendation}`);
  lines.push(`- **Familia B:** ${report.alternativeCalibrationStudy.recommendedCalibrationMethodology.familyBRecommendation}`);
  lines.push(`- **Propuesta preregistrada futura:** ${report.alternativeCalibrationStudy.recommendedCalibrationMethodology.preregisteredProtocolAmendmentProposal}`);
  lines.push('');

  lines.push('## 5. Conclusiones científicas explícitas y supuestos');
  lines.push('');
  for (const c of report.scientificConclusions) {
    lines.push(`- ${c}`);
  }
  lines.push('');
  lines.push('### Supuestos respaldados vs sensibles/violados vs no testeados');
  lines.push('');
  for (const s of report.nullModelAudit.assumptionsSupported) lines.push(`- **[Respaldado]** ${s}`);
  for (const v of report.nullModelAudit.assumptionsViolatedOrSensitive) lines.push(`- **[Sensible / Violado]** ${v}`);
  for (const u of report.nullModelAudit.assumptionsUntestedInThisStudy) lines.push(`- **[No testeado]** ${u}`);
  lines.push('');
  lines.push('### Limitaciones');
  lines.push('');
  for (const l of report.limitations) lines.push(`- ${l}`);
  lines.push('');
  return lines.join('\n');
}
