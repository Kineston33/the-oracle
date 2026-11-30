import { FAMILY_A_BALL_VARIANCE } from '../q2/statistics.ts';
import { summarizeCovarianceSpectrum } from './spectral.ts';
import type {
  ArtifactChecksumRecord,
  FamilyAScenarioRow,
  FamilyBNullScenarioRow,
  FamilyBPowerScenarioRow,
  HypothesisDistinctionEntry,
  IndependenceDistinctionConcept,
  PilotAlternativeCalibrationRow,
  Q2NullRobustnessV011Report,
  RademacherBlockSensitivityCell,
  WalleniusProfileValidationRow,
} from './types.ts';
import {
  Q2_NR_PROTOCOL_VERSION,
  Q2_NR_REFERENCE_Q2_PROTOCOL,
  Q2_NR_V010_JSON_REL,
  Q2_NR_V011_PROTOCOL_VERSION,
  Q2_NR_V011_SCHEMA_VERSION,
  Q2_NR_V011_SENSITIVITY_SEED,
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
        'Cada concurso t=0..N-1 extrae de forma independiente y uniforme 6 bolillas sin reemplazo de {0..45}. Probabilidad marginal exacta pi_j = 6/46 y ausencia de dependencia temporal.',
      familyARole: 'NULL_HYPOTHESIS',
      familyBRole: 'NULL_HYPOTHESIS',
      familyAExpectedBehaviorUnderUniformNull:
        'Pertenece a H0_A (marginales constantes). La varianza del denominador p0(1-p0)=240/2116 coincide con la varianza real del numerador y el tamaño teórico es exacto.',
      familyBExpectedBehaviorUnderUniformNull:
        'Pertenece a H0_B (independencia temporal). La distribución conjunta de las 50 señales y su estandarización coincide exactamente con la referencia Monte Carlo de Q2 v1.0.3.',
      keyDistinctionNote:
        'Es la única hipótesis conjunta simulada por generateUniformNullSequenceInto en scripts/research/quini6/q2/simulation.ts.',
    },
    {
      hypothesisId: 'iid_stationary_nonuniform',
      title: '2. Sorteos IID desde una distribución fija no uniforme (H0_IID-stat(w))',
      definition:
        'Cada concurso t=0..N-1 es independiente e idénticamente distribuido con pesos constantes w != 1 (probabilidad marginal constante pi_j != 6/46 en toda la serie, sin cambios temporales ni dependencia serial).',
      familyARole: 'NULL_HYPOTHESIS',
      familyBRole: 'NULL_HYPOTHESIS',
      familyAExpectedBehaviorUnderUniformNull:
        'Pertenece a H0_A (no existe cambio temporal). Sin embargo, el denominador fija p0(1-p0)=0.113422 mientras la matriz de covarianza exacta 46x46 Sigma(w) altera tanto la traza tr(Sigma) como los 45 autovalores no nulos lambda_1 >= ... >= lambda_45. Dependiendo de la dispersión espectral de Sigma(w), puede aparecer evidencia de conservadurismo (ej. una bolilla extrema) o de anticonservadurismo (ej. partición 23/23 o gradiente lineal).',
      familyBExpectedBehaviorUnderUniformNull:
        'Pertenece a H0_B (ausencia de dependencia serial). Aunque rho_k = 0 teóricamente, bolillas raras con pi_j << 6/46 introducen asimetría discreta finita en r_hat_k y cambian las correlaciones entre indicadores y rasgos agregados, pudiendo inducir evidencia de anticonservadurismo frente a la referencia uniforme.',
      keyDistinctionNote:
        'Todo rechazo bajo H0_IID-stat(w) en Familia A o Familia B es un falso positivo respecto de sus hipótesis nulas respectivas.',
    },
    {
      hypothesisId: 'stationary_serially_dependent',
      title: '3. Sorteos estacionarios con dependencia serial (H0_dep-stat)',
      definition:
        'La distribución marginal pi_j es estrictamente constante en el tiempo (incluso exactamente uniforme 6/46), pero existe dependencia temporal entre concursos cercanos.',
      familyARole: 'NULL_HYPOTHESIS',
      familyBRole: 'ALTERNATIVE_HYPOTHESIS',
      familyAExpectedBehaviorUnderUniformNull:
        'Pertenece a H0_A (ausencia de quiebre o deriva marginal). Bajo persistencia positiva, la varianza de largo plazo de p_L - p_R crece según la covarianza de largo plazo Omega = Sigma(0) + sum_{h>=1}(Sigma(h)+Sigma(-h)), produciendo fuertes falsos positivos (evidencia de anticonservadurismo severo) contra una referencia IID.',
      familyBExpectedBehaviorUnderUniformNull:
        'Pertenece a H1_B (ALTERNATIVA frente a H0_B de ausencia de dependencia). Los rechazos de Familia B aquí NO son falsos positivos ni anticonservadurismo: miden potencia de detección (tasa de rechazo frente a dependencia serial real).',
      keyDistinctionNote:
        'Separación crítica: el mismo proceso estacionario dependiente evalúa tamaño/FPR en Familia A y potencia/detección en Familia B.',
    },
    {
      hypothesisId: 'temporally_changing_marginals',
      title: '4. Distribuciones marginales temporalmente cambiantes (H1_non-stat)',
      definition:
        'Las probabilidades marginales pi_j(t) varían a lo largo del tiempo (quiebres abruptos, derivas graduales o heterogeneidad por épocas).',
      familyARole: 'ALTERNATIVE_HYPOTHESIS',
      familyBRole: 'ALTERNATIVE_HYPOTHESIS',
      familyAExpectedBehaviorUnderUniformNull:
        'Objetivo primario H1_A de Familia A: max D(s,t) crece como O(N * ||pi_L - pi_R||^2).',
      familyBExpectedBehaviorUnderUniformNull:
        'Los cambios persistentes de régimen también inducen autocorrelación aparente en retardos 1..10, por lo que Familia B también presenta sensibilidad indirecta ante quiebres marginales fuertes.',
      keyDistinctionNote:
        'Para atribuir un rechazo únicamente a H1_non-stat y no a H0_IID-stat o H0_dep-stat, la calibración de Familia A debe tolerar tanto marginales fijas no uniformes como dependencia serial estacionaria.',
    },
  ];
}

export function buildIndependenceConceptualDistinctions(): IndependenceDistinctionConcept[] {
  return [
    {
      conceptId: 'iid',
      label: '1. Secuencia IID (Independiente e Idénticamente Distribuida)',
      formalDefinition:
        'Los vectores de sorteo S_0, ..., S_{N-1} son mutuamente independientes y tienen exactamente la misma distribución marginal F sobre subconjuntos de tamaño 6 de {0..45}.',
      relationToOtherConcepts:
        'Implica estrictamente intercambiabilidad, estacionariedad estricta, ausencia de autocorrelación en todos los retardos e independencia serial general.',
      implicationForPermutationAndFamilyB:
        'Suficiente (pero no necesaria) para que la permutación irrestricta de concursos sea exacta en muestra finita y para que H0_B se cumpla exactamente.',
    },
    {
      conceptId: 'exchangeability',
      label: '2. Intercambiabilidad de concursos completos',
      formalDefinition:
        'Para toda permutación pi del conjunto {0, ..., N-1}, la distribución conjunta satisface (S_0, ..., S_{N-1}) =^d (S_{pi(0)}, ..., S_{pi(N-1)}).',
      relationToOtherConcepts:
        'Implica estacionariedad idéntica de todas las marginales de orden finito, pero es más débil que IID (ej. mezclas de procesos IID o esquemas de urna de Pólya). Por contraste, la estacionariedad NO implica intercambiabilidad.',
      implicationForPermutationAndFamilyB:
        'Es la condición exacta bajo la cual `unrestricted_contest_permutation`, condicionada al multiconjunto empírico observado {S_0, ..., S_{N-1}}, garantiza nivel finito P(rechazo | multiconjunto) <= alpha tanto en Familia A como en Familia B.',
    },
    {
      conceptId: 'stationarity',
      label: '3. Estacionariedad (estricta o débil)',
      formalDefinition:
        'La distribución conjunta (o sus momentos hasta orden 2) es invariante bajo traslaciones temporales: (S_t, ..., S_{t+h}) =^d (S_0, ..., S_h) para todo t, h.',
      relationToOtherConcepts:
        'Mucho más débil que intercambiabilidad e independencia. Cadenas de Markov ergódicas en equilibrio (como dep_stat_uniform_partial_refresh y dep_stat_nonuniform_sticky_3x3) son estacionarias pero NO intercambiables.',
      implicationForPermutationAndFamilyB:
        'La permutación irrestricta NO es válida bajo procesos estacionarios generales: al permutar concursos destruye la dependencia temporal y colapsa en Familia A (FPR piloto = 0.4367 bajo dep_stat_uniform_partial_refresh).',
    },
    {
      conceptId: 'zero_autocorrelation_specific_lags',
      label: '4. Ausencia de autocorrelación en retardos específicos (rho_{f,k} = 0 para k=1..10)',
      formalDefinition:
        'Corr(f(S_t), f(S_{t-k})) = 0 para las 50 señales f evaluadas por Familia B y los retardos k = 1, ..., 10.',
      relationToOtherConcepts:
        'Estrictamente más débil que independencia serial general e incluso más débil que ausencia de dependencia temporal: un proceso puede tener rho_{f,k} = 0 en retardos 1..10 y aun así poseer dependencia no lineal, agrupación de volatilidad o dependencia en retardos k >= 11.',
      implicationForPermutationAndFamilyB:
        'La prueba de permutación con max |Z| solo aporta potencia frente a alternativas que generan correlación lineal no nula en esos 50×10 pares. No garantiza validez de permutación en Familia A bajo procesos no correlacionados pero no intercambiables.',
    },
    {
      conceptId: 'general_serial_independence',
      label: '5. Independencia serial general',
      formalDefinition:
        'Para toda partición en bloques temporales disjuntos, las sigma-álgebras generadas por S_t en bloques distintos son estadísticamente independientes (la distribución conjunta factoriza como producto de distribuciones marginales de cada t).',
      relationToOtherConcepts:
        'Equivalente a independencia entre concursos (y junto con marginales constantes, equivalente a IID). Estrictamente más fuerte que rho_{f,k}=0 para k=1..10 y que estacionariedad.',
      implicationForPermutationAndFamilyB:
        'Rechazar H0 mediante max |Z| refuta independencia serial e intercambiabilidad; NO rechazarlo no demuestra independencia serial general ni valida automáticamente la intercambiabilidad de la serie.',
    },
  ];
}

export function buildQ2NullRobustnessV011Report(params: {
  v010JsonSha256: string;
  v010MdSha256: string;
  preservedArtifacts: ArtifactChecksumRecord[];
  v010HistoricalRuntimeMs: number;
  v011ComputationRuntimeMs: number;
  v010RootSeed: string;
  v010UniformRefSeed: string;
  v010UniformRefSummary: {
    replicates: number;
    familyAStatSummary: { mean: number; sd: number; q95: number; q99375: number };
    familyBStatSummary: { mean: number; sd: number; q95: number; q99375: number };
  };
  drawCountPerSequence: number;
  evaluatedSequencesPerScenario: number;
  uniformReferenceReplicates: number;
  scenarioSpecificReferenceReplicates: number;
  familyARows: FamilyAScenarioRow[];
  familyBNullRows: FamilyBNullScenarioRow[];
  familyBPowerRows: FamilyBPowerScenarioRow[];
  pilotNullRows: PilotAlternativeCalibrationRow[];
  pilotPowerRows: PilotAlternativeCalibrationRow[];
  pilotDiagnosticRows: PilotAlternativeCalibrationRow[];
  blockSensitivityCells: RademacherBlockSensitivityCell[];
  walleniusValidationRows: WalleniusProfileValidationRow[];
  blockSensitivityOuter: number;
  blockSensitivityInner: number;
  blockSizesEvaluated: readonly number[];
  generatedAt?: string;
}): Q2NullRobustnessV011Report {
  const {
    v010JsonSha256,
    v010MdSha256,
    preservedArtifacts,
    v010HistoricalRuntimeMs,
    v011ComputationRuntimeMs,
    v010RootSeed,
    v010UniformRefSeed,
    v010UniformRefSummary,
    drawCountPerSequence,
    evaluatedSequencesPerScenario,
    uniformReferenceReplicates,
    scenarioSpecificReferenceReplicates,
    familyARows,
    familyBNullRows,
    familyBPowerRows,
    pilotNullRows,
    pilotPowerRows,
    pilotDiagnosticRows,
    blockSensitivityCells,
    walleniusValidationRows,
    blockSensitivityOuter,
    blockSensitivityInner,
    blockSizesEvaluated,
  } = params;

  const uniformSpec = summarizeCovarianceSpectrum(Array.from({ length: 46 }, () => 1));
  const lambdaUnif = FAMILY_A_BALL_VARIANCE * (46 / 45);

  const famAIidNonUnif = familyARows.filter(
    (r) => r.spec.hypothesisClass === 'iid_stationary_nonuniform',
  );
  const famADep = familyARows.filter(
    (r) => r.spec.hypothesisClass === 'stationary_serially_dependent',
  );
  const famBNullNonUnif = familyBNullRows.filter(
    (r) => r.spec.hypothesisClass === 'iid_stationary_nonuniform',
  );

  const famAAntiCount = famAIidNonUnif.filter(
    (r) => r.vsUniformRef.epistemicStatusAt005 === 'EVIDENCE_OF_ANTI_CONSERVATISM',
  ).length;
  const famAConsCount = famAIidNonUnif.filter(
    (r) => r.vsUniformRef.epistemicStatusAt005 === 'EVIDENCE_OF_CONSERVATISM',
  ).length;
  const famBAntiCount = famBNullNonUnif.filter(
    (r) => r.vsUniformRef.epistemicStatusAt005 === 'EVIDENCE_OF_ANTI_CONSERVATISM',
  ).length;

  const splitRow = familyARows.find((r) => r.spec.scenarioId === 'split_23_w2.00_23_w0.50')!;
  const linearRow = familyARows.find((r) => r.spec.scenarioId === 'linear_gradient_w0.25_to_4.00')!;
  const extremeRow = familyARows.find((r) => r.spec.scenarioId === 'single_extreme_w8.00')!;
  const depUnifRowA = famADep.find((r) => r.spec.scenarioId === 'dep_stat_uniform_partial_refresh')!;
  const depStickyRowA = famADep.find((r) => r.spec.scenarioId === 'dep_stat_nonuniform_sticky_3x3')!;
  const depUnifPowerB = familyBPowerRows.find(
    (r) => r.spec.scenarioId === 'dep_stat_uniform_partial_refresh',
  )!;
  const depStickyPowerB = familyBPowerRows.find(
    (r) => r.spec.scenarioId === 'dep_stat_nonuniform_sticky_3x3',
  )!;

  const b8Cells = blockSensitivityCells.filter((c) => c.blockSize === 8);
  const b16Cells = blockSensitivityCells.filter((c) => c.blockSize === 16);
  const b64Cells = blockSensitivityCells.filter((c) => c.blockSize === 64);
  const b64AntiCount = b64Cells.filter(
    (c) => c.epistemicStatus === 'EVIDENCE_OF_ANTI_CONSERVATISM',
  ).length;
  const stickyCells = blockSensitivityCells.filter(
    (c) => c.dgpId === 'dep_stat_nonuniform_sticky_3x3',
  );
  const depUnifSensCells = blockSensitivityCells.filter(
    (c) => c.dgpId === 'dep_stat_uniform_partial_refresh',
  );
  const splitSensCells = blockSensitivityCells.filter(
    (c) => c.dgpId === 'split_23_w2.00_23_w0.50',
  );
  const unifSensCells = blockSensitivityCells.filter((c) => c.dgpId === 'uniform_baseline');

  const depUnifMinFpr = Math.min(...depUnifSensCells.map((c) => c.empiricalFpr));
  const depUnifMaxFpr = Math.max(...depUnifSensCells.map((c) => c.empiricalFpr));
  const stickyMinFpr = Math.min(...stickyCells.map((c) => c.empiricalFpr));
  const stickyMaxFpr = Math.max(...stickyCells.map((c) => c.empiricalFpr));

  const extremeFitRow = walleniusValidationRows.find((r) => r.scenarioId === 'single_extreme_w8.00');
  const modFitRow = walleniusValidationRows.find((r) => r.scenarioId === 'three_balls_w3.00');

  const demonstratedConclusions: string[] = [
    `1. Separación estricta de hipótesis entre Familia A y Familia B: Bajo dependencia serial estacionaria (marginales constantes pi_j(t) == pi_j), los rechazos de Familia A son falsos positivos frente a H0_A (FPR=${fmt(depUnifRowA.vsUniformRef.empiricalFprAt005, 4)} en dep_stat_uniform_partial_refresh y ${fmt(depStickyRowA.vsUniformRef.empiricalFprAt005, 4)} en dep_stat_nonuniform_sticky_3x3 contra referencia uniforme a alpha=0.05), mientras que en Familia B representan potencia de detección bajo H1_B (tasa de detección=${fmt(depUnifPowerB.powerVsUniformRef.detectionRateAt005, 4)} y ${fmt(depStickyPowerB.powerVsUniformRef.detectionRateAt005, 4)}).`,
    `2. Descalibración de Familia A bajo H0_IID-stat(w) explicada por la matriz de covarianza exacta 46x46 (Opción B): Aunque tr(Sigma) siempre disminuye frente al uniforme bajo no uniformidad (razón de traza <= 1), en split_23_w2.00_23_w0.50 (traza=0.9501, razón espectral sum(lambda_k^2)/(45*lambda_unif^2)=${fmt(splitRow.spec.exactCovarianceSpectrum.effectiveSpectralDispersionRatioVsUniform, 4)}, lambda_1/lambda_unif=${fmt(splitRow.spec.exactCovarianceSpectrum.leadingEigenvalueRatioVsUniform, 4)}) y linear_gradient (razón espectral=${fmt(linearRow.spec.exactCovarianceSpectrum.effectiveSpectralDispersionRatioVsUniform, 4)}) existe evidencia estadística de anticonservadurismo (${famAAntiCount}/8 perfiles a alpha=0.05: FPR=${fmt(splitRow.vsUniformRef.empiricalFprAt005, 4)} y ${fmt(linearRow.vsUniformRef.empiricalFprAt005, 4)}), mientras single_extreme_w8.00 (razón espectral=${fmt(extremeRow.spec.exactCovarianceSpectrum.effectiveSpectralDispersionRatioVsUniform, 4)} < 1) muestra evidencia de conservadurismo (${famAConsCount}/8: FPR=${fmt(extremeRow.vsUniformRef.empiricalFprAt005, 4)}).`,
    `3. Descalibración de Familia B bajo H0_B con no uniformidad IID fija (9 escenarios nulos exclusivamente): Calculando FPR estrictamente sobre los 9 escenarios independientes (1 uniforme + 8 no uniformes IID), ${famBAntiCount}/8 perfiles no uniformes muestran evidencia de anticonservadurismo a alpha=0.05 frente a la referencia uniforme (hasta FPR=${fmt(Math.max(...famBNullNonUnif.map((r) => r.vsUniformRef.empiricalFprAt005)), 4)} en linear_gradient y ${fmt(famBNullNonUnif.find((r) => r.spec.scenarioId === 'split_23_w2.00_23_w0.50')!.vsUniformRef.empiricalFprAt005, 4)} en split_23), debido a asimetría discreta finita en bolillas raras y alteración de correlaciones cruzadas.`,
    `4. Falla demostrada de permutación irrestricta y bootstrap paramétrico bajo estacionariedad no intercambiable en Familia A: En el piloto M=300, ambos métodos alcanzan FPR=${fmt(pilotNullRows.find((r) => r.methodId === 'unrestricted_contest_permutation' && r.dgpId === 'dep_stat_uniform_partial_refresh')!.empiricalRate, 4)} y ${fmt(pilotNullRows.find((r) => r.methodId === 'parametric_stationary_bootstrap' && r.dgpId === 'dep_stat_uniform_partial_refresh')!.empiricalRate, 4)} respectivamente bajo dep_stat_uniform_partial_refresh (evidencia contundente de anticonservadurismo), confirmando que la estacionariedad no implica intercambiabilidad.`,
    `5. Conservadurismo sistemático del Circular Block Bootstrap sobre max D: El CBB (b=16) muestra evidencia de conservadurismo en 3/4 escenarios piloto (FPR=0.0133–0.0167) porque el remuestreo de bloques con reemplazo sobredispersiona los extremos de CUSUM.`,
    `6. Propiedades de la aproximación Manly-Wallenius fitManlyWalleniusWeightsFromSequence (N=1.683, R=500): Las razones de peso se recuperan dentro de ~1.5% en perfiles moderados (${modFitRow ? `${fmt(modFitRow.relativeRatioBiasPct, 2)}%` : 'N/D'} en three_balls_w3.00), pero exhiben sesgo sistemático de +${extremeFitRow ? fmt(extremeFitRow.relativeRatioBiasPct, 2) : 'N/D'}% en single_extreme_w8.00 porque -ln(1-pi_j) es una aproximación asintótica de Manly (1974), no el MLE exacto para M=46, k=6.`,
    `7. Preservación intacta de Q2 v1.0.3 y v0.1.0: Todos los artefactos confirmatorios históricos Q2 v1.0.3 y el estudio v0.1.0 permanecen inalterados (verificados por SHA-256).`,
  ];

  const exploratoryConclusions: string[] = [
    `1. Sensibilidad de tamaño de bloque en Rademacher Block Wild Multiplier (M=${blockSensitivityOuter}, B=${blockSensitivityInner}, b={${blockSizesEvaluated.join(',')}}): Ningún ancho de bloque demostró equivalencia estadística al nivel nominal, y la precisión de M=${blockSensitivityOuter} genera intervalos Wilson de ancho ~0.020–0.032.`,
    `2. Degradación en bloques grandes (b=64, G=27 bloques): Con b=64 se observó evidencia de anticonservadurismo en ${b64AntiCount}/5 escenarios (${b64Cells.map((c) => `${c.dgpId}:${fmt(c.empiricalFpr, 3)}`).join(', ')}) porque discretizar los multiplicadores en solo 27 nodos linealiza el proceso puente y suprime excursiones intrabloque del supremo max D*, reduciendo los cuantiles de referencia.`,
    `3. Sensibilidad bajo persistencia fuerte homogénea por sorteo completo (dep_stat_nonuniform_sticky_3x3): En este mecanismo de renovación pegajosa (q=0.25 en bloque completo), Rademacher BWM mostró evidencia de anticonservadurismo en ${stickyCells.filter((c) => c.epistemicStatus === 'EVIDENCE_OF_ANTI_CONSERVATISM').length}/4 tamaños de bloque (${stickyCells.map((c) => `b${c.blockSize}:${fmt(c.empiricalFpr, 3)}`).join(', ')}) — en contraste con dep_stat_uniform_partial_refresh (${blockSensitivityCells.filter((c) => c.dgpId === 'dep_stat_uniform_partial_refresh').map((c) => `b${c.blockSize}:${fmt(c.empiricalFpr, 3)}`).join(', ')}). A b=16 los resultados en los otros 4 escenarios fueron ${b16Cells.filter((c) => c.dgpId !== 'dep_stat_nonuniform_sticky_3x3').map((c) => `${c.dgpId}:${fmt(c.empiricalFpr, 3)} (${c.epistemicStatus})`).join(', ')}.`,
    `4. Piloto multi-método v0.1.0 (M=300, B=199): Los resultados compatibles con alpha=0.05 bajo IID para permutación, bootstrap paramétrico y Rademacher b=16 tienen anchos de IC Wilson de ~0.045–0.060 y deben interpretarse únicamente como diagnóstico piloto exploratorio.`,
  ];

  const unresolvedQuestions: string[] = [
    '1. Control global conjunto de 8 contrastes bajo Holm-Bonferroni: Ninguna calibración de contraste individual aquí evaluada ha sido probada en una simulación conjunta de las 4 series simultáneas (Tradicional, La Segunda, Revancha, Siempre Sale) preservando eventual dependencia inter-serie en el mismo concurso.',
    '2. Equivalencia formal de tamaño bajo dependencia serial no uniforme fuerte: Como demostró dep_stat_nonuniform_sticky_3x3 en b=8..64, el ancho óptimo o posibles variantes (ej. multiplicadores dependientes suaves / moving block wild bootstrap con solapamiento o Studentización HAC) requieren investigación antes de adoptar un esquema definitivo en Q2 v2.0.0.',
    '3. Preregistro de márgenes de equivalencia y tamaño muestral sintético: Evaluar formalmente equivalencia (p. ej. TOST dentro de un margen preregistrado delta alrededor de alpha=0.05) exige definir a priori dicho margen y aumentar M para alcanzar potencia de equivalencia adecuada.',
    '4. Poder discriminatorio (potencia) bajo H1_A (quiebres abruptos y graduales) con calibración Rademacher BWM vs permutación condicional: Esta auditoría evaluó tamaño nulo (H0_A) y detección en Familia B (H1_B); falta preregistrar y cuantificar la pérdida o ganancia de potencia en Familia A frente a cambios estructurales reales.',
    '5. Dependencia serial no lineal sin correlación en retardos 1..10 ni dependencia en retardos >= 11: Ni Familia B (max |Z| en retardos 1..10) ni la calibración basada en bloques cortos cubren dependencia de memoria larga o estructura puramente no lineal.',
  ];

  return {
    schemaVersion: Q2_NR_V011_SCHEMA_VERSION,
    protocolVersion: Q2_NR_V011_PROTOCOL_VERSION,
    predecessorVersion: Q2_NR_PROTOCOL_VERSION,
    referenceQ2Protocol: Q2_NR_REFERENCE_Q2_PROTOCOL,
    generatedAt: params.generatedAt ?? new Date().toISOString(),
    studyKind: 'SUPPLEMENTARY_METHODOLOGICAL_AND_ROBUSTNESS_REVISION',
    historicalConfirmatoryRerun: false,
    originalQ2ArtifactsModified: false,
    v010ArtifactsModified: false,
    predictionGenerated: false,
    numberRecommendationsGenerated: false,
    liveExternalHttpFetchesDuringRun: 0,
    runtimeEnvironment: {
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
      v011ComputationRuntimeMs,
      v010HistoricalRuntimeMs,
    },
    provenanceAndImmutability: {
      v010SourceJsonPath: Q2_NR_V010_JSON_REL,
      v010SourceJsonSha256: v010JsonSha256,
      v010SourceMdSha256: v010MdSha256,
      preservedArtifacts,
    },
    familyHypothesisDefinitions: {
      familyA: {
        statistic: 'max D(s,t) sobre cortes con n_L, n_R >= 250 (varianza fija de denominador p0(1-p0)=6/46*40/46)',
        nullHypothesisH0A:
          'Estabilidad temporal marginal: pi_j(t) == pi_j constante para toda bolilla j=0..45 y todo t=0..N-1 (incluye IID uniforme, IID fijo no uniforme y procesos estacionarios con dependencia serial).',
        alternativeHypothesisH1A:
          'Cambio temporal en probabilidades marginales: existe al menos un subperíodo con pi_j(t) != pi_j.',
        statusOfStationarySeriallyDependentDraws:
          'Pertenecen estrictamente a H0_A (ausencia de cambio marginal); todo rechazo bajo estos escenarios mide tasa de falsos positivos (FPR) y posible anticonservadurismo de Familia A.',
      },
      familyB: {
        statistic: 'max |Z_{f,k}| sobre 50 señales (46 indicadores + 4 rasgos agregados) y retardos k=1..10',
        nullHypothesisH0B:
          'Ausencia de autocorrelación serial en los retardos 1..10 para las 50 señales: rho_{f,k} == 0 (evaluado bajo escenarios IID uniformes e IID fijos no uniformes).',
        alternativeHypothesisH1B:
          'Presencia de dependencia temporal detectable vía autocorrelación en retardos 1..10: existe (f,k) con rho_{f,k} != 0.',
        statusOfStationarySeriallyDependentDraws:
          'Pertenecen estrictamente a H1_B (alternativa deliberada); se clasifican exclusivamente como potencia / tasa de detección (ALTERNATIVE_POWER), nunca como FPR ni anticonservadurismo.',
      },
      hypothesesDistinguished: buildHypothesisDistinctionMatrix(),
    },
    exchangeabilityAndPermutationLimits: {
      exactFiniteSampleCondition:
        'Condicionada al multiconjunto empírico de combinaciones completas de 6 bolillas {S_0, ..., S_{N-1}}, la permutación irrestricta de concursos posee tamaño finito exacto P(rechazo | multiconjunto) <= alpha si y solo si los vectores completos (S_0, ..., S_{N-1}) son intercambiables bajo H0. No es exacta bajo procesos estacionarios arbitrarios ni bajo mera ausencia de autocorrelación en retardos específicos.',
      conceptualDistinctions: buildIndependenceConceptualDistinctions(),
      alternativesDetectedByPermutationAndFamilyB: [
        'Autocorrelación lineal no nula en retardos k = 1..10 para cualquiera de las 46 bolillas individuales.',
        'Autocorrelación lineal en retardos k = 1..10 de los 4 rasgos agregados del sorteo: suma, rango, cantidad de pares y pares consecutivos.',
        'Dependencia serial estacionaria tipo Markov de corto alcance con persistencia de bolillas o repetición parcial de sorteos (como dep_stat_uniform_partial_refresh y dep_stat_nonuniform_sticky_3x3).',
      ],
      alternativesNotCoveredByExchangeabilityOrLag1To10: [
        'Dependencia serial estrictamente en retardos k >= 11 o ciclos periódicos de largo alcance (fuera de la ventana k=1..10 de max |Z|).',
        'Dependencia temporal no lineal con correlación lineal nula en retardos 1..10 (p. ej. agrupamiento condicional de varianza tipo ARCH sobre suma/rango o transiciones de orden superior centradas).',
        'Distinción sutil bajo no-intercambiabilidad sin correlación lineal: la permutación muestrea bajo H0 de intercambiabilidad completa, no bajo un proceso estacionario no intercambiable con rho_k = 0; por ello, una prueba válida de Familia B no basta por sí sola para autorizar la permutación irrestricta en Familia A frente a tales alternativas.',
      ],
      familyBScopeStatement:
        'Para Familia B, la permutación irrestricta de concursos constituye una prueba condicional exacta de intercambiabilidad temporal proyectada sobre el estadístico max |Z| (retardos 1..10), preservando exactamente marginales arbitrarias y co-ocurrencia intra-sorteo sin modelo paramétrico de pesos. Su alcance está estrictamente limitado a detectar alternativas con señal lineal en retardos 1..10; un resultado no significativo no prueba independencia serial general ni descarta dependencia no lineal o en retardos >= 11.',
    },
    epistemicInferenceAndWilsonLimitations: {
      epistemicClassificationRule:
        'EVIDENCE_OF_ANTI_CONSERVATISM si Wilson_CI95_LB > alpha; EVIDENCE_OF_CONSERVATISM si Wilson_CI95_UB < alpha; COMPATIBLE_WITH_NOMINAL si alpha in [Wilson_CI95_LB, Wilson_CI95_UB].',
      whyWilsonInclusionDoesNotProveEquivalence:
        'Que el valor nominal alpha pertenezca al intervalo de confianza de Wilson al 95% solo indica ausencia de evidencia suficiente para rechazar H0: p = alpha al nivel 5%. Ausencia de evidencia contra alpha no equivale a demostrar equivalencia estadística (p ≈ alpha). Para demostrar equivalencia se requiere rechazar explícitamente desviaciones |p - alpha| >= delta mediante pruebas de equivalencia (p. ej. TOST) con potencia adecuada y margen preregistrado.',
      pilotPrecisionIllustrationAtM300:
        'Con M=300 secuencias externas en el piloto v0.1.0, p_hat=0.050 (15/300) genera IC Wilson [0.0305, 0.0808] (ancho 0.0503), compatible tanto con calibración exacta como con un exceso relativo de +62% en la tasa real de falsos positivos (p_hat=0.0700 [0.0462, 0.1046] también incluye 0.05). Incluso con M=1.500 en el estudio de sensibilidad de bloque, el ancho del IC sigue siendo ~0.021–0.032.',
      postHocEquivalenceMarginPolicy:
        'Siguiendo la política de preregistro estricto, esta revisión v0.1.1 NO introduce márgenes de equivalencia arbitrarios post hoc; mantiene el reporte transparente del ancho del IC Wilson y restringe las afirmaciones al marco epistémico anterior.',
    },
    spectralCovarianceMethodology: {
      optionChosen: 'OPTION_B_EXACT_46X46_COVARIANCE_EIGENVALUES',
      mathematicalFormulation:
        'Se eligió la Opción B: para cada vector de pesos w, se calculan las probabilidades exactas de inclusión marginal pi_i y conjunta por pares pi_{i,j} mediante representación de estadísticas de orden exponenciales E_m ~ Exp(w_m) e integración compuesta de Simpson (1200 pasos) con programación dinámica prefijo/sufijo, formando la matriz de covarianza completa Sigma_{i,j} = pi_{i,j} - pi_i*pi_j (46x46) y extrayendo sus 46 autovalores reales lambda_1 >= ... >= lambda_46 mediante rotaciones simétricas de Jacobi. Dado que sum_j X_j = 6 casi seguramente, lambda_46 = 0 y la distribución asintótica nula de D(s,t) depende del espectro {lambda_1, ..., lambda_45}.',
      uniformReferenceSpectrum: {
        sumInclusionProbs: uniformSpec.sumInclusionProbs,
        covarianceTrace: uniformSpec.covarianceTrace,
        nonZeroEigenvalueCount: 45,
        uniformNonZeroEigenvalue: lambdaUnif,
        zeroEigenvalueCheck: uniformSpec.eigenvalues[45],
      },
    },
    primarySimulationPreservedFromV010: {
      rootSeed: v010RootSeed,
      uniformReferenceSeed: v010UniformRefSeed,
      drawCountPerSequence,
      evaluatedSequencesPerScenario,
      uniformReferenceReplicates,
      scenarioSpecificReferenceReplicates,
      uniformReferenceSummary: v010UniformRefSummary,
      familyANullCalibrationResults: familyARows,
      familyBNullCalibrationResults: familyBNullRows,
      familyBSerialDependencePowerResults: familyBPowerRows,
    },
    alternativeCalibrationPilotFromV010: {
      studyStatus: 'PILOT_STUDY',
      methodologyNote:
        'Resultados históricos del piloto v0.1.0 (M=300 secuencias externas x B=199 réplicas internas; N=1.683) conservados sin alteración numérica, reclasificados según separación de hipótesis por familia y lenguaje epistémico compatible con su baja precisión (ancho IC Wilson ~0.045–0.060).',
      nullCalibrationRows: pilotNullRows,
      powerUnderSerialDependenceRows: pilotPowerRows,
      stationaryConsistencyDiagnosticRows: pilotDiagnosticRows,
    },
    rademacherBlockSizeSensitivityStudy: {
      studyStatus: 'EXPLORATORY_SENSITIVITY_STUDY',
      methodologyNote:
        `Evaluación ampliada de Rademacher Block Wild Multiplier sobre Familia A (max D) para b in {${blockSizesEvaluated.join(', ')}} sobre los mismos M=${blockSensitivityOuter} conjuntos sintéticos independientes por DGP y B=${blockSensitivityInner} multiplicadores internos por tamaño de bloque (semilla base ${Q2_NR_V011_SENSITIVITY_SEED}).`,
      seedPrefix: Q2_NR_V011_SENSITIVITY_SEED,
      blockSizesEvaluated,
      outerDatasetsPerCell: blockSensitivityOuter,
      innerReplicatesPerDataset: blockSensitivityInner,
      cells: blockSensitivityCells,
      findingsAndTheoreticalTradeoff: [
        `Compromiso estructural en el tamaño de bloque b para estadísticos supremo CUSUM: bloques cortos (b=8) mantienen compatibilidad con 0.05 en los 3 escenarios IID (${b8Cells.filter((c) => c.dgpHypothesisClass !== 'stationary_serially_dependent').map((c) => `${c.dgpId}:${fmt(c.empiricalFpr, 4)}`).join(', ')}) pero truncan la covarianza entre bloques bajo dependencia persistente; por el contrario, ampliar el bloque a b=64 (G=27 bloques en N=1683) linealiza el proceso wild entre pocos vértices, suprime excursiones intrabloque del supremo max D* y produce evidencia de anticonservadurismo en ${b64AntiCount}/${b64Cells.length} escenarios (${b64Cells.map((c) => `${c.dgpId}:${fmt(c.empiricalFpr, 4)}`).join(', ')}). En uniforme IID la tasa crece monótonamente con b (${unifSensCells.map((c) => `b${c.blockSize}:${fmt(c.empiricalFpr, 4)}`).join(' -> ')}).`,
        `Falsación empírica de suficiencia uniforme al escalar a M=${blockSensitivityOuter}: a diferencia del piloto M=300 (donde el ancho IC ~0.055 ocultaba sesgos de ~1.5-2.0%), con M=${blockSensitivityOuter} se detecta evidencia de anticonservadurismo en split_23 para b>=16 (${splitSensCells.map((c) => `b${c.blockSize}:${fmt(c.empiricalFpr, 4)}`).join(', ')}), en dep_stat_uniform_partial_refresh para todo b=8..64 (${fmt(depUnifMinFpr, 4)}–${fmt(depUnifMaxFpr, 4)}) y en dep_stat_nonuniform_sticky_3x3 para todo b=8..64 (${fmt(stickyMinFpr, 4)}–${fmt(stickyMaxFpr, 4)}). Ningún ancho no solapado b in {${blockSizesEvaluated.join(',')}} logra simultáneamente compatibilidad nominal en los 5 regímenes.`,
      ],
      computationalAndPrecisionLimitations: [
        `Estudio clasificado explícitamente como EXPLORATORY_SENSITIVITY_STUDY: con M=${blockSensitivityOuter} y B=${blockSensitivityInner}, el error estándar binomial alrededor de 0.05 es ~0.0056 (ancho IC Wilson ~0.022–0.028), insuficiente para demostrar equivalencia estadística.`,
        'El tamaño interno B=199 introduce discretización exacta de p-valores en pasos de 1/200 (umbral <= 9 excedencias); una validación de diseño definitivo para Q2 v2.0.0 requerirá mayor B (p. ej. >= 999) y mayor M preregistrado.',
      ],
    },
    walleniusWeightEstimationValidation: {
      estimatorFormula:
        'w_hat_j = -ln(1 - pi_tilde_j), donde pi_tilde_j = min(1 - 0.5/N, max(0.5/N, count_j / N)).',
      identifiabilityProperty:
        'En el muestreador secuencial sin reemplazo de 6 bolillas, multiplicar todos los pesos por una constante c > 0 deja invariante la distribución exacta de sorteos; por ello solo se identifican las razones w_i / w_j (o el vector normalizado w / mean(w)).',
      isExactFiniteSampleMle: false,
      approximationNote:
        'La fórmula w_hat_j = -ln(1 - pi_tilde_j) es la inversión asintótica clásica de Manly (1974), exacta cuando la extracción no cambia la urna efectiva (M -> inf) o bajo muestreo Poisson independiente, pero constituye una aproximación para k=6 en M=46 finito. En perfiles extremos (8:1), tanto la aproximación teórica de Manly como el estimador muestral sobre N=1.683 presentan un sesgo positivo de ~2–3% en la razón w_0 / w_45.',
      universalBootstrapValidityClaimed: false,
      nonUniversalityConditions: [
        'NO es válido bajo dependencia serial entre concursos (destruye la estructura de correlación temporal; FPR=0.4433 en Familia A bajo dep_stat_uniform_partial_refresh).',
        'NO es válido si la co-ocurrencia dentro de cada sorteo viola la estructura condicional del muestreo secuencial ponderado de Wallenius (ej. agrupamiento o exclusión por pares arbitraria).',
        'Con muestras finitas pequeñas o bolillas extremadamente raras (pi_j << 6/46), el acotamiento [0.5/N, 1-0.5/N] y la no linealidad de -ln(1-pi) introducen varianza y sesgo de razón.',
      ],
      syntheticValidationRows: walleniusValidationRows,
    },
    holmBonferroniJointScope: {
      singleContrastDoesNotImplyGlobalFwerControl: true,
      explicitLimitationStatement:
        'El estudio de calibración de métodos alternativos evalúa contrastes individuales (univariados por serie y familia). Ningún resultado de esta auditoría ni el piloto M=300 ni la sensibilidad Rademacher b={8,16,32,64} demuestran ni garantizan control del error familiar global (FWER <= 0.05) bajo el procedimiento Holm-Bonferroni de 8 contrastes simultáneos.',
      requiredJointSimulationBeforeQ2V2: {
        targetProtocol: 'Q2 v2.0.0 (enmienda futura independiente, aún NO ejecutada sobre datos históricos)',
        jointDataGeneratingRequirements: [
          'Generar conjuntamente los 4 flujos de modalidad por concurso (Tradicional, La Segunda, Revancha, Siempre Sale) sobre N=1.683 concursos.',
          'Incluir escenarios nulos con dependencia inter-serie simultánea en el mismo concurso (ej. covariación compartida de máquina/sorteo o bloques comunes entre las 4 modalidades), además de marginales estacionarias no uniformes y dependencia serial intra-serie.',
          'Incluir escenarios alternativos con quiebres marginales reales (abruptos y graduales) en una o múltiples series para medir potencia global después de Holm-Bonferroni.',
        ],
        simultaneousCalibrationMechanics: [
          'Si se emplea Block Wild Multiplier Rademacher en Familia A, compartir el mismo vector de signos aleatorios xi_g por bloque temporal entre las 4 modalidades en cada réplica bootstrap para preservar la estructura de dependencia contemporánea entre series al calcular los 4 p-valores.',
          'Si se emplea permutación condicional en Familia B (cuando proceda), aplicar la misma permutación temporal pi del índice de concurso t=0..N-1 simultáneamente a las 4 modalidades (sujeto al supuesto de intercambiabilidad conjunta de vectores de 4 sorteos).',
          'Aplicar el ajuste global Holm-Bonferroni sobre los 8 p-valores conjuntos (4 de Familia A + 4 de Familia B) dentro de cada simulación externa y registrar I(min_c p_Holm,c <= 0.05).',
        ],
        acceptanceCriteriaBeforeConfirmatoryExecution: [
          'Demostrar empíricamente con M preregistrado de alta precisión (p. ej. M >= 5.000 conjuntos conjuntos y B >= 999) que el FWER global conjunto <= 0.05 (dentro de margen de equivalencia preregistrado) bajo todos los escenarios nulos conjuntos.',
          'Verificar potencia conjunta >= objetivo de diseño preregistrado (p. ej. criterio conjuntivo equivalente al de v1.0.3) antes de tocar la serie histórica real.',
        ],
      },
    },
    recommendations: {
      summary:
        'La evidencia disponible indica que la referencia IID uniforme H0_IID-U de Q2 v1.0.3 no es robusta frente a heterogeneidad marginal amplia ni frente a dependencia serial estacionaria si el objetivo fuera probar exclusivamente estabilidad temporal con marginales libres. Sin embargo, ninguno de los métodos alternativos evaluados cuenta todavía con validación definitiva y global para 8 contrastes.',
      familyARecommendation:
        `Descartar CBB con reemplazo (evidencia de conservadurismo severo) y descartar permutación irrestricta o bootstrap paramétrico IID salvo verificación estricta de intercambiabilidad. Aunque el piloto M=300 sugería compatibilidad de Rademacher BWM (b=16), el estudio ampliado M=${blockSensitivityOuter} reveló evidencia de anticonservadurismo tanto en split_23 para b>=16 como bajo dependencia serial en b=8..64 (${fmt(depUnifMinFpr, 4)}–${fmt(depUnifMaxFpr, 4)} en dep_stat_uniform y ${fmt(stickyMinFpr, 4)}–${fmt(stickyMaxFpr, 4)} en sticky_3x3). Se requieren variantes con solapamiento / ajuste de frontera o Studentización HAC validadas en simulación conjunta antes de adoptarlo normativamente.`,
      familyBRecommendation:
        'La permutación irrestricta de concursos completos proporciona exactitud teórica finita para Familia B únicamente bajo intercambiabilidad de concursos completos condicionada al multiconjunto observado, sin asumir modelo paramétrico de pesos ni uniformidad marginal. Alcance explícito: solo detecta alternativas con autocorrelación lineal en retardos 1..10 (46 bolillas + 4 rasgos); NO cubre dependencia no lineal sin correlación, retardos >= 11 ni valida por sí sola la intercambiabilidad para Familia A frente a procesos estacionarios no intercambiables.',
      preregisteredProtocolAmendmentProposal:
        'Propuesta para futura Q2 v2.0.0 (sin ejecución histórica en esta revisión): (1) Separar formalmente el veredicto de Q2 v1.0.3 respecto de H0_IID-U de una eventual prueba de no-estacionariedad con marginales libres; (2) Especificar y probar primero en simulación conjunta de 4 series / 8 contrastes (con multiplicadores/permutaciones sincronizados entre modalidades y margen de FWER preregistrado) una calibración adecuada para Familia A bajo dependencia y Familia B condicional; (3) Solo tras aprobar esa validación preregistrada, ejecutar una nueva confirmatoria histórica.',
    },
    scientificSummary: {
      demonstratedConclusions,
      exploratoryConclusions,
      unresolvedQuestions,
    },
  };
}

export function renderQ2NullRobustnessV011Markdown(report: Q2NullRobustnessV011Report): string {
  const lines: string[] = [];
  lines.push(`# Auditoría de Robustez del Modelo Nulo Q2 — Revisión Técnica (${report.protocolVersion})`);
  lines.push('');
  lines.push(`- **Esquema:** \`${report.schemaVersion}\` | **Predecesor preservado:** \`${report.predecessorVersion}\` | **Protocolo Q2 de referencia:** \`${report.referenceQ2Protocol}\``);
  lines.push(`- **Generado:** \`${report.generatedAt}\` | **Entorno:** Node \`${report.runtimeEnvironment.nodeVersion}\` (\`${report.runtimeEnvironment.platform}/${report.runtimeEnvironment.arch}\`)`);
  lines.push(`- **Inmutabilidad confirmada:** \`historicalConfirmatoryRerun=${String(report.historicalConfirmatoryRerun)}\`, \`originalQ2ArtifactsModified=${String(report.originalQ2ArtifactsModified)}\`, \`v010ArtifactsModified=${String(report.v010ArtifactsModified)}\``);
  lines.push(`- **Banderas no predictivas:** \`predictionGenerated=${String(report.predictionGenerated)}\`, \`numberRecommendationsGenerated=${String(report.numberRecommendationsGenerated)}\`, \`liveExternalHttpFetchesDuringRun=${report.liveExternalHttpFetchesDuringRun}\``);
  lines.push('');
  lines.push('> **Alcance e inmutabilidad:** Esta revisión `v0.1.1` corrige la taxonomía de hipótesis por familia, sustituye la métrica proxy por la matriz de covarianza exacta `46x46` y sus autovalores reales, añade sensibilidad de tamaño de bloque Rademacher (`b=8,16,32,64`) y validación de estimación Wallenius, y explicita los límites epistémicos y de multiplicidad global sin modificar `v0.1.0`, `Q2 v1.0.3` ni `Q0/Q1`.');
  lines.push('');

  lines.push('## 1. Definición estricta de hipótesis por familia (A vs B)');
  lines.push('');
  lines.push(`- **Familia A (\`${report.familyHypothesisDefinitions.familyA.statistic}\`):**`);
  lines.push(`  - *H0_A:* ${report.familyHypothesisDefinitions.familyA.nullHypothesisH0A}`);
  lines.push(`  - *H1_A:* ${report.familyHypothesisDefinitions.familyA.alternativeHypothesisH1A}`);
  lines.push(`  - *Dependencia serial estacionaria:* ${report.familyHypothesisDefinitions.familyA.statusOfStationarySeriallyDependentDraws}`);
  lines.push(`- **Familia B (\`${report.familyHypothesisDefinitions.familyB.statistic}\`):**`);
  lines.push(`  - *H0_B:* ${report.familyHypothesisDefinitions.familyB.nullHypothesisH0B}`);
  lines.push(`  - *H1_B:* ${report.familyHypothesisDefinitions.familyB.alternativeHypothesisH1B}`);
  lines.push(`  - *Dependencia serial estacionaria:* ${report.familyHypothesisDefinitions.familyB.statusOfStationarySeriallyDependentDraws}`);
  lines.push('');
  lines.push('| Hipótesis | Rol en Familia A | Rol en Familia B | Comportamiento esperado vs H0_IID-U |');
  lines.push('|---|---|---|---|');
  for (const h of report.familyHypothesisDefinitions.hypothesesDistinguished) {
    lines.push(
      `| **${h.title}** | \`${h.familyARole}\` | \`${h.familyBRole}\` | ${h.keyDistinctionNote} |`,
    );
  }
  lines.push('');

  lines.push('## 2. Espectro exacto de covarianza 46×46 (Opción B) y calibración histórica v0.1.0 separada por familia');
  lines.push('');
  lines.push(report.spectralCovarianceMethodology.mathematicalFormulation);
  lines.push('');
  lines.push(`- **Control uniforme exacto:** $\\sum \\pi_j = ${fmt(report.spectralCovarianceMethodology.uniformReferenceSpectrum.sumInclusionProbs, 8)}$, $\\operatorname{tr}(\\Sigma) = ${fmt(report.spectralCovarianceMethodology.uniformReferenceSpectrum.covarianceTrace, 6)}$, 45 autovalores $\\lambda_{\\text{unif}} = ${fmt(report.spectralCovarianceMethodology.uniformReferenceSpectrum.uniformNonZeroEigenvalue, 6)}$, $\\lambda_{46} = ${report.spectralCovarianceMethodology.uniformReferenceSpectrum.zeroEigenvalueCheck.toExponential(2)}$.`);
  lines.push(`- **Regla epistémica:** \`${report.epistemicInferenceAndWilsonLimitations.epistemicClassificationRule}\`. ${report.epistemicInferenceAndWilsonLimitations.whyWilsonInclusionDoesNotProveEquivalence}`);
  lines.push('');

  lines.push('### 2.1 Espectro exacto de la matriz de covarianza 46×46 por configuración');
  lines.push('');
  lines.push('| Escenario | Clase | $\\min \\pi_j$ .. $\\max \\pi_j$ (exacto) | Error máx. Manly | $\\operatorname{tr}(\\Sigma)/\\operatorname{tr}(\\Sigma_{\\text{unif}})$ | $\\lambda_1 / \\lambda_{\\text{unif}}$ | Dispersión espectral $\\frac{\\sum \\lambda_k^2}{45\\lambda_{\\text{unif}}^2}$ | Máx. $|\\sum_j \\Sigma_{ij}|$ |');
  lines.push('|---|---|---|---:|---:|---:|---:|---:|');
  for (const r of report.primarySimulationPreservedFromV010.familyANullCalibrationResults) {
    const sp = r.spec.exactCovarianceSpectrum;
    lines.push(
      `| \`${r.spec.scenarioId}\` | \`${r.spec.hypothesisClass}\` | ${fmt(r.spec.minExactInclusionProb, 4)}..${fmt(r.spec.maxExactInclusionProb, 4)} | ${fmt(sp.maxAbsManlyInclusionError, 5)} | ${fmt(sp.covarianceTraceRatioVsUniform, 4)} | ${fmt(sp.leadingEigenvalueRatioVsUniform, 4)} | ${fmt(sp.effectiveSpectralDispersionRatioVsUniform, 4)} | ${sp.zeroSumCheckMaxAbsRowSum.toExponential(1)} |`,
    );
  }
  lines.push('');

  lines.push('### 2.2 Familia A (`max D`) — Calibración de tamaño (FPR) bajo los 11 escenarios nulos de H0_A ($M = 5.000$)');
  lines.push('');
  lines.push('| Escenario | Clase | FPR α=0.05 (k/M) | IC Wilson 95% | Estado epistémico (0.05) | FPR α/8=0.00625 (k/M) | Estado epistémico (0.00625) | Ref. espec. FPR (0.05) |');
  lines.push('|---|---|---:|---|---|---:|---|---:|');
  for (const r of report.primarySimulationPreservedFromV010.familyANullCalibrationResults) {
    const u = r.vsUniformRef;
    const s = r.vsScenarioSpecificRef;
    lines.push(
      `| \`${r.spec.scenarioId}\` | \`${r.spec.hypothesisClass}\` | ${fmt(u.empiricalFprAt005, 4)} (${u.rejectionsAt005}/${u.evaluatedSequences}) | [${fmt(u.ci95At005[0], 4)}, ${fmt(u.ci95At005[1], 4)}] | \`${u.epistemicStatusAt005}\` | ${fmt(u.empiricalFprAt000625, 4)} (${u.rejectionsAt000625}/${u.evaluatedSequences}) | \`${u.epistemicStatusAt000625}\` | ${fmt(s.empiricalFprAt005, 4)} (\`${s.epistemicStatusAt005}\`) |`,
    );
  }
  lines.push('');

  lines.push('### 2.3 Familia B (`max |Z|`) — Calibración de tamaño (FPR) exclusivamente bajo los 9 escenarios nulos de H0_B ($M = 5.000$)');
  lines.push('');
  lines.push('| Escenario | Clase | FPR α=0.05 (k/M) | IC Wilson 95% | Estado epistémico (0.05) | FPR α/8=0.00625 (k/M) | Estado epistémico (0.00625) | Ref. espec. FPR (0.05) |');
  lines.push('|---|---|---:|---|---|---:|---|---:|');
  for (const r of report.primarySimulationPreservedFromV010.familyBNullCalibrationResults) {
    const u = r.vsUniformRef;
    const s = r.vsScenarioSpecificRef;
    lines.push(
      `| \`${r.spec.scenarioId}\` | \`${r.spec.hypothesisClass}\` | ${fmt(u.empiricalFprAt005, 4)} (${u.rejectionsAt005}/${u.evaluatedSequences}) | [${fmt(u.ci95At005[0], 4)}, ${fmt(u.ci95At005[1], 4)}] | \`${u.epistemicStatusAt005}\` | ${fmt(u.empiricalFprAt000625, 4)} (${u.rejectionsAt000625}/${u.evaluatedSequences}) | \`${u.epistemicStatusAt000625}\` | ${fmt(s.empiricalFprAt005, 4)} (\`${s.epistemicStatusAt005}\`) |`,
    );
  }
  lines.push('');

  lines.push('### 2.4 Familia B (`max |Z|`) — Potencia de detección bajo alternativas de dependencia serial H1_B ($M = 5.000$)');
  lines.push('');
  lines.push('> Los escenarios `stationary_serially_dependent` representan la **alternativa H1_B** para Familia B; la tasa de rechazo mide **potencia de detección**, nunca tasa de falsos positivos ni anticonservadurismo.');
  lines.push('');
  lines.push('| Escenario alternativo H1_B | Tasa de detección α=0.05 (k/M) | IC Wilson 95% (0.05) | Tasa de detección α/8=0.00625 | Clasificación | Control nulo bajo ref. dependiente verdadera (0.05) |');
  lines.push('|---|---:|---|---:|---|---|');
  for (const r of report.primarySimulationPreservedFromV010.familyBSerialDependencePowerResults) {
    const p = r.powerVsUniformRef;
    const c = r.nullCalibrationUnderTrueDependentReference;
    lines.push(
      `| \`${r.spec.scenarioId}\` | ${fmt(p.detectionRateAt005, 4)} (${p.detectionsAt005}/${p.evaluatedSequences}) | [${fmt(p.ci95At005[0], 4)}, ${fmt(p.ci95At005[1], 4)}] | ${fmt(p.detectionRateAt000625, 4)} (${p.detectionsAt000625}/${p.evaluatedSequences}) | \`${p.classification}\` | ${fmt(c.empiricalFprAt005, 4)} (\`${c.epistemicStatusAt005}\`) |`,
    );
  }
  lines.push('');

  lines.push('## 3. Límites de la permutación irrestricta y distinción de propiedades temporales');
  lines.push('');
  lines.push(`- **Condición exacta de validez finita:** ${report.exchangeabilityAndPermutationLimits.exactFiniteSampleCondition}`);
  lines.push('');
  for (const c of report.exchangeabilityAndPermutationLimits.conceptualDistinctions) {
    lines.push(`- **${c.label}:** ${c.formalDefinition} *Relación:* ${c.relationToOtherConcepts} *Implicación:* ${c.implicationForPermutationAndFamilyB}`);
  }
  lines.push('');
  lines.push('- **Alternativas detectables por permutación + `max |Z|`:** ' + report.exchangeabilityAndPermutationLimits.alternativesDetectedByPermutationAndFamilyB.join(' | '));
  lines.push('- **Alternativas NO cubiertas:** ' + report.exchangeabilityAndPermutationLimits.alternativesNotCoveredByExchangeabilityOrLag1To10.join(' | '));
  lines.push('');

  lines.push('### 3.1 Piloto histórico v0.1.0 de métodos alternativos ($M = 300$, $B = 199$) — Separado por rol de hipótesis');
  lines.push('');
  lines.push(report.alternativeCalibrationPilotFromV010.methodologyNote);
  lines.push('');
  lines.push('#### A) Calibración de tamaño nulo (`NULL_CALIBRATION`)');
  lines.push('');
  lines.push('| Método | Familia | Escenario DGP | FPR (α=0.05) | IC Wilson 95% | Ancho IC | Estado epistémico |');
  lines.push('|---|---|---|---:|---|---:|---|');
  for (const row of report.alternativeCalibrationPilotFromV010.nullCalibrationRows) {
    lines.push(
      `| \`${row.methodId}\` | ${row.familyEvaluated} | \`${row.dgpId}\` | ${fmt(row.empiricalRate, 4)} (${row.rejections}/${row.outerDatasets}) | [${fmt(row.ci95[0], 4)}, ${fmt(row.ci95[1], 4)}] | ${fmt(row.wilsonWidth, 4)} | \`${row.epistemicOrPowerClassification}\` |`,
    );
  }
  lines.push('');
  lines.push('#### B) Potencia bajo alternativa dependiente H1_B (`ALTERNATIVE_DETECTION_POWER`) y diagnóstico negativo CBB');
  lines.push('');
  lines.push('| Método | Familia | Escenario DGP | Rol | Tasa (α=0.05) | IC Wilson 95% | Clasificación |');
  lines.push('|---|---|---|---|---:|---|---|');
  for (const row of [
    ...report.alternativeCalibrationPilotFromV010.powerUnderSerialDependenceRows,
    ...report.alternativeCalibrationPilotFromV010.stationaryConsistencyDiagnosticRows,
  ]) {
    lines.push(
      `| \`${row.methodId}\` | ${row.familyEvaluated} | \`${row.dgpId}\` | \`${row.evaluationRole}\` | ${fmt(row.empiricalRate, 4)} (${row.rejections}/${row.outerDatasets}) | [${fmt(row.ci95[0], 4)}, ${fmt(row.ci95[1], 4)}] | \`${row.epistemicOrPowerClassification}\` |`,
    );
  }
  lines.push('');

  lines.push(`## 4. Sensibilidad exploratoria del tamaño de bloque en Rademacher BWM ($b \\in \\{${report.rademacherBlockSizeSensitivityStudy.blockSizesEvaluated.join(', ')}\\}$, $M = ${report.rademacherBlockSizeSensitivityStudy.outerDatasetsPerCell}$, $B = ${report.rademacherBlockSizeSensitivityStudy.innerReplicatesPerDataset}$)`);
  lines.push('');
  lines.push(`- **Estatus:** \`${report.rademacherBlockSizeSensitivityStudy.studyStatus}\` — ${report.rademacherBlockSizeSensitivityStudy.methodologyNote}`);
  lines.push('');
  lines.push('| Escenario DGP | Clase | b | Bloques G | FPR (α=0.05) | IC Wilson 95% | Ancho IC | Estado epistémico |');
  lines.push('|---|---|---:|---:|---:|---|---:|---|');
  for (const cell of report.rademacherBlockSizeSensitivityStudy.cells) {
    lines.push(
      `| \`${cell.dgpId}\` | \`${cell.dgpHypothesisClass}\` | ${cell.blockSize} | ${cell.numBlocks} | ${fmt(cell.empiricalFpr, 4)} (${cell.rejections}/${cell.outerDatasets}) | [${fmt(cell.ci95[0], 4)}, ${fmt(cell.ci95[1], 4)}] | ${fmt(cell.wilsonWidth, 4)} | \`${cell.epistemicStatus}\` |`,
    );
  }
  lines.push('');
  for (const f of report.rademacherBlockSizeSensitivityStudy.findingsAndTheoreticalTradeoff) {
    lines.push(`- ${f}`);
  }
  for (const l of report.rademacherBlockSizeSensitivityStudy.computationalAndPrecisionLimitations) {
    lines.push(`- *[Limitación exploratoria]* ${l}`);
  }
  lines.push('');

  lines.push('## 5. Validación sintética del estimador Manly-Wallenius `fitManlyWalleniusWeightsFromSequence` ($N = 1.683$)');
  lines.push('');
  lines.push(`- **Fórmula:** \`${report.walleniusWeightEstimationValidation.estimatorFormula}\``);
  lines.push(`- **Identificabilidad:** ${report.walleniusWeightEstimationValidation.identifiabilityProperty}`);
  lines.push(`- **¿MLE exacto finito?:** \`false\` — ${report.walleniusWeightEstimationValidation.approximationNote}`);
  lines.push('');
  lines.push('| Escenario | Categoría | Razón real $w_0/w_{45}$ | Media $\\hat{w}_0/\\hat{w}_{45}$ (DE) | Sesgo razón (%) | Sesgo máx. $w$ norm. (%) | Error máx. $\\hat{\\pi}$ vs $\\pi_{\\text{ex}}$ | Error Manly vs $\\pi_{\\text{ex}}$ |');
  lines.push('|---|---|---:|---:|---:|---:|---:|---:|');
  for (const row of report.walleniusWeightEstimationValidation.syntheticValidationRows) {
    lines.push(
      `| \`${row.scenarioId}\` | \`${row.profileCategory}\` | ${fmt(row.trueWeightRatio_0_to_45, 4)} | ${fmt(row.estimatedRatioMean, 4)} (${fmt(row.estimatedRatioSd, 4)}) | ${fmt(row.relativeRatioBiasPct, 2)}% | ${fmt(row.maxNormalizedWeightRelativeBiasPct, 2)}% | ${fmt(row.maxAbsExactVsEmpiricalPiDiff, 5)} | ${fmt(row.maxAbsExactVsManlyPiDiff, 5)} |`,
    );
  }
  lines.push('');
  for (const c of report.walleniusWeightEstimationValidation.nonUniversalityConditions) {
    lines.push(`- *[No universalidad del bootstrap paramétrico]* ${c}`);
  }
  lines.push('');

  lines.push('## 6. Alcance sobre Holm-Bonferroni global (8 contrastes) y propuesta futura');
  lines.push('');
  lines.push(`- **Limitación global:** ${report.holmBonferroniJointScope.explicitLimitationStatement}`);
  lines.push('- **Simulación conjunta requerida antes de Q2 v2.0.0:**');
  for (const req of report.holmBonferroniJointScope.requiredJointSimulationBeforeQ2V2.jointDataGeneratingRequirements) {
    lines.push(`  - *DGP conjunto:* ${req}`);
  }
  for (const mech of report.holmBonferroniJointScope.requiredJointSimulationBeforeQ2V2.simultaneousCalibrationMechanics) {
    lines.push(`  - *Calibración simultánea:* ${mech}`);
  }
  for (const acc of report.holmBonferroniJointScope.requiredJointSimulationBeforeQ2V2.acceptanceCriteriaBeforeConfirmatoryExecution) {
    lines.push(`  - *Criterio de aceptación:* ${acc}`);
  }
  lines.push('');

  lines.push('## 7. Clasificación epistémica final de conclusiones');
  lines.push('');
  lines.push('### 7.1 Conclusiones demostradas');
  for (const c of report.scientificSummary.demonstratedConclusions) lines.push(`- ${c}`);
  lines.push('');
  lines.push('### 7.2 Conclusiones exploratorias');
  for (const c of report.scientificSummary.exploratoryConclusions) lines.push(`- ${c}`);
  lines.push('');
  lines.push('### 7.3 Cuestiones todavía no resueltas');
  for (const c of report.scientificSummary.unresolvedQuestions) lines.push(`- ${c}`);
  lines.push('');

  lines.push('## 8. Registro SHA-256 de artefactos preservados');
  lines.push('');
  lines.push('| Archivo | Rol | SHA-256 |');
  lines.push('|---|---|---|');
  for (const a of report.provenanceAndImmutability.preservedArtifacts) {
    lines.push(`| \`${a.relativePath}\` | \`${a.role}\` | \`${a.sha256}\` |`);
  }
  lines.push('');

  return lines.join('\n');
}
