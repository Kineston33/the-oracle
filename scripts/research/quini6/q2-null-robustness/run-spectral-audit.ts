import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { auditProfiles, independentReference, oneSpecialClosedForm } from './spectral-audit-reference.ts';
import { computeExactSequentialInclusionAndCovariance as calculate } from './spectral.ts';

type Historical = { primarySimulationPreservedFromV010: { familyANullCalibrationResults: Array<{ spec: { scenarioId: string; exactCovarianceSpectrum: { exactInclusionProbs: number[]; eigenvalues: number[] } } }> } };
const old = JSON.parse(await readFile('research/quini6/q2-null-robustness/v0.1.1/q2-null-robustness-report.json', 'utf8')) as Historical;
const diff = (a: readonly number[], b: readonly number[]): number => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
const e = (value: number): string => value.toExponential(3);
const lines: string[] = [];
for (const profile of auditProfiles) {
  const a = calculate(profile.weights, 600);
  const b = calculate(profile.weights, 1200);
  const small = calculate(profile.weights.map((v) => v * 1e-100), 600);
  const large = calculate(profile.weights.map((v) => v * 1e100), 600);
  const rowResidual = Math.max(...b.covarianceMatrix.map((r) => Math.abs(r.reduce((x, y) => x + y, 0))));
  let pairDelta = 0, scaleDelta = 0;
  for (let i = 0; i < 46; i += 1) {
    pairDelta = Math.max(pairDelta, diff(a.pairwiseProbs[i], b.pairwiseProbs[i]));
    scaleDelta = Math.max(scaleDelta, diff(small.pairwiseProbs[i], b.pairwiseProbs[i]), diff(large.pairwiseProbs[i], b.pairwiseProbs[i]));
  }
  scaleDelta = Math.max(scaleDelta, diff(small.inclusionProbs, b.inclusionProbs), diff(large.inclusionProbs, b.inclusionProbs));
  let refDelta = 0;
  if (['uniform_baseline', 'one_million', 'one_millionth'].includes(profile.name)) {
    const ref = oneSpecialClosedForm(profile.weights[0]);
    refDelta = Math.max(Math.abs(ref.special - b.inclusionProbs[0]), Math.abs(ref.ordinary - b.inclusionProbs[1]), Math.abs(ref.specialPair - b.pairwiseProbs[0][1]), Math.abs(ref.ordinaryPair - b.pairwiseProbs[1][2]));
  } else {
    for (const i of [0, 17, 45]) refDelta = Math.max(refDelta, Math.abs(independentReference(profile.weights, i) - b.inclusionProbs[i]));
    for (const [i, j] of [[0, 1], [0, 45], [17, 45]]) refDelta = Math.max(refDelta, Math.abs(independentReference(profile.weights, i, j) - b.pairwiseProbs[i][j]));
  }
  const eigDelta = diff(a.eigenvalues, b.eigenvalues);
  const historical = old.primarySimulationPreservedFromV010.familyANullCalibrationResults.find((v) => v.spec.scenarioId === profile.name)?.spec.exactCovarianceSpectrum;
  const legacy = historical ? `${e(diff(historical.exactInclusionProbs, b.inclusionProbs))} / ${e(diff(historical.eigenvalues, b.eigenvalues))}` : '—';
  if (refDelta > 2e-10 || pairDelta > 2e-9 || scaleDelta > 2e-9 || eigDelta > 2e-8 || rowResidual > 2e-8) throw new Error(`Auditoría falló: ${profile.name}`);
  lines.push(`| ${profile.name} | ${a.diagnostics.steps}/${b.diagnostics.steps} | ${e(diff(a.inclusionProbs, b.inclusionProbs))} | ${e(pairDelta)} | ${e(eigDelta)} | ${e(scaleDelta)} | ${e(refDelta)} | ${e(rowResidual)} | ${e(b.eigenvalues[45])} | ${legacy} |`);
  console.log(`${profile.name}: OK (${a.diagnostics.steps}/${b.diagnostics.steps})`);
}
const md = `# Auditoría técnica: integración espectral Wallenius

Auditoría independiente de la corrección posterior a v0.1.1; no sustituye ni regenera sus entregables ni modifica Q0/Q1/Q2. Ejecución reproducible desde la raíz, Node.js 22.18 o posterior de la serie 22: \`npm run research:quini6:q2:spectral-audit\` y \`npx vitest run scripts/research/quini6/q2-null-robustness/spectral-audit.test.ts\`. El runner escribe un reporte nuevo en un directorio único bajo \`.arena-audit/\`. Los resultados son deterministas sujetos a redondeo de la plataforma.

## Derivación y límites de cola

Sean \\(E_i\\) exponenciales independientes con tasas positivas \\(w_i\\), \\(T_6\\) su sexta estadística de orden, \\(q_i(t)=e^{-w_i t}\\), \\(p_i(t)=1-q_i(t)\\). El orden de la carrera exponencial es el muestreo secuencial ponderado sin reemplazo. Sea \\(N_{-i}(t)\\) el número de tiempos anteriores a \\(t\\) excluyendo \\(i\\), y análogamente \\(N_{-ij}\\). Entonces

\\[\\pi_i=\\int_0^\\infty w_iq_i(t)P(N_{-i}(t)\\le5)dt,\\quad
\\pi_{ij}=\\int_0^\\infty [w_iq_i(t)p_j(t)+w_jq_j(t)p_i(t)]P(N_{-ij}(t)\\le4)dt.\\]

La segunda expresión integra el máximo de los dos tiempos y exige como máximo cuatro otros anteriores. El truncamiento inferior en \\(t_0\\) es a lo sumo \\(P(\\min E_i\\le t_0)\\le t_0\\sum_iw_i\\) para cualquiera de estas integrales. La contribución omitida por encima de \\(T\\) está contenida en \\(\\{T_6>T\\}\\). Este evento implica al menos 41 tiempos superiores a \\(T\\); por unión sobre subconjuntos de 41, \\(P(T_6>T)\\le {46\\choose41}e^{-T s_{41}}\\), donde \\(s_{41}\\) suma las 41 tasas menores. Esta cota aplica a **cada** marginal y par, no solo a su suma. Con tasas normalizadas por el máximo, se usa \\(t_0=10^{-13}/\\sum w_i\\) y \\(T=(\\log {46\\choose41}+\\log 10^{13})/s_{41}\\). Cada cola queda acotada por \\(10^{-13}\\) en aritmética real. La antigua regla \\(T=5/\\bar w\\) no ofrece esta garantía para tasas heterogéneas; aumentar T sin refinar también puede dejar sin resolver la región de escalas rápidas.

### Reproducción del defecto previo

Con la versión del código en el commit padre \`463ac45\`, 1.200 pasos y pesos \`[1000000, 1, ..., 1]\`, el cálculo anterior devuelve aproximadamente \`pi[0]=1.0000074634512266\`, \`pi[1]=0.0002299632048735\` y suma \`1.010355807670532\`, frente a \`pi[0]≈1\` y \`pi[1]≈1/9\` de la fórmula discreta. Para reproducirlo sin alterar el checkout: extraer con \`git show 463ac45:scripts/research/quini6/q2-null-robustness/spectral.ts\` a un archivo temporal en el mismo directorio del módulo (para resolver su importación relativa), importarlo con Node 22, ejecutar la función con esos pesos y eliminar el temporal. El perfil inverso no presenta ese fallo de magnitud, lo que ilustra que probar solo un tipo de heterogeneidad es insuficiente.

## Método, controles y límites

- Simpson compuesto en \\(x=\\log t\\), con factor jacobiano \\(t\\), normalización por peso máximo y espaciamiento inicial \\(\\Delta x\\le0.1\\). DP de convoluciones positivas prefijo/centro/sufijo, sin división polinómica inestable. No hay interrupción anticipada por una única probabilidad de cola.
- Por defecto se comparan **todas** las marginales y todos los pares en tres mallas sucesivas; se exigen dos diferencias sucesivas máximas \\(\\le2\\cdot10^{-10}\\). Se dobla hasta un máximo de 38.400 pasos; sin ello se lanza error. Se exponen pasos, diferencias y cotas de cola. Un llamador puede solicitar tolerancia por componente entre \\(10^{-13}\\) y \\(10^{-6}\\), cola entre \\(10^{-15}\\) y una décima de la tolerancia, y límite de pasos; tasas normalizadas inferiores a \\(10^{-200}\\) se rechazan por rango numérico.
- Jacobi cíclico: residuo máximo fuera de la diagonal \\(\\le10^{-13}\\), hasta 60 barridos; ante agotamiento se informa el residual y se lanza error. Residuo Frobenius \\(\\le\\sqrt{46\\cdot45}10^{-13}\\approx4.55\\cdot10^{-12}\\), que también acota el error espectral atribuible al residual de diagonalización en aritmética exacta. Se verifica traza, semidefinición positiva aproximada y filas nulas además de la suma de inclusiones; la tolerancia de rechazo por defecto es \\(4\\cdot10^{-8}\\).
- **Limitación importante:** Las cotas de cola son analíticas en aritmética real; las diferencias entre mallas son un estimador empírico, **no** una cota matemática certificada del error total de Simpson ni del redondeo IEEE-754. Dos refinamientos pueden coincidir accidentalmente. La comprobación independiente reduce ese riesgo en los perfiles evaluados, no lo elimina para todos los vectores aceptados. El identificador heredado \`computeExactSequentialInclusionAndCovariance\` y los campos históricos con \`exact\` designan el modelo objetivo, no exactitud numérica certificada. La salida añade \`TWO_REFINEMENTS_EMPIRICAL_NOT_CERTIFIED\`; no debe tratarse como intervalo garantizado. Una certificación universal requeriría cuadratura y diagonalización con aritmética de intervalos y cotas de redondeo.

## Verificación independiente

La referencia para el uniforme y los dos perfiles extremos es una solución discreta cerrada: para una bolilla especial de peso \\(w\\), \\(P(0\\notin S)=\\prod_{k=0}^{5}(45-k)/(45-k+w)\\). Las marginales y pares restantes se derivan por simetría y tamaño fijo. Los tests comparan además todo el espectro con la fórmula cerrada del caso especial. Para los perfiles moderados restantes se usa otra implementación: Simpson **adaptativo** en \\(u=t/(1+t)\\) y DP de exclusión directa, en tres marginales y tres pares; esta referencia no se usa para extremos por las posibles capas estrechas en los extremos del intervalo. Además, una DP discreta independiente sobre recuentos de dos grupos verifica pares y marginales con seis pesos de un millón, con 40 pesos 1 frente a seis de una millonésima y con el perfil 23/23. El test Monte Carlo previo de 100.000 sorteos sigue vigente. Los dos escenarios dependientes comparten pesos con perfiles IID; la matriz evaluada describe la distribución de un sorteo, no la covarianza temporal.

En la tabla: diferencias máximas absolutas entre mallas iniciales 600 y 1200 (que se refinan automáticamente), escalas comunes \\(10^{-100},10^{100}\\), referencia independiente y suma de filas. La columna histórica compara marginales y autovalores contra el JSON v0.1.1 conservado, sin sobrescribirlo. PSD y traza se comprueban en los tests para cada ejecución y escala.

| Perfil | Pasos finales 600/1200 | Δ marginal | Δ par | Δ autovalor | Δ escala | Δ referencia | Máx. fila | λ mínimo | Δ histórico marginal / autovalor |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
${lines.join('\n')}

## Interpretación

Los resultados muestran estabilidad bajo refinamiento, invariancia de escala y concordancia con referencias independientes para los casos probados; la mera suma igual a seis no es la evidencia decisiva. Los dos perfiles extremos no eran parte de los entregables históricos: no se extrapolan sus errores a los resultados anteriores. La comparación histórica cuantifica directamente el cambio de las cantidades espectrales, no revalida ni altera las simulaciones o conclusiones inferenciales de v0.1.1. Para diagnósticos reproducibles y casos de rechazo, ejecutar los tests indicados arriba.
`;
// Each run gets a fresh ignored directory, never the historical report's path.
const outputRoot = resolve('.arena-audit');
await mkdir(outputRoot, { recursive: true });
const outputDir = await mkdtemp(join(outputRoot, 'q2-spectral-audit-'));
const outputPath = join(outputDir, 'SPECTRAL-INTEGRATION-AUDIT.md');
await writeFile(outputPath, md, { flag: 'wx' });
console.log(`Auditoría completada. Reporte nuevo: ${outputPath}`);
