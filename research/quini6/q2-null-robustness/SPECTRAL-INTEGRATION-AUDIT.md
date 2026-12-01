# Auditoría técnica: integración espectral Wallenius

Auditoría independiente de la corrección posterior a v0.1.1; no sustituye ni regenera sus entregables ni modifica Q0/Q1/Q2. Ejecución reproducible desde la raíz, Node.js 22: `node scripts/research/quini6/q2-null-robustness/run-spectral-audit.ts` y `npx vitest run scripts/research/quini6/q2-null-robustness/spectral-audit.test.ts`. El runner solo escribe este archivo. Los resultados son deterministas sujetos a redondeo de la plataforma.

## Derivación y límites de cola

Sean \(E_i\) exponenciales independientes con tasas positivas \(w_i\), \(T_6\) su sexta estadística de orden, \(q_i(t)=e^{-w_i t}\), \(p_i(t)=1-q_i(t)\). El orden de la carrera exponencial es el muestreo secuencial ponderado sin reemplazo. Sea \(N_{-i}(t)\) el número de tiempos anteriores a \(t\) excluyendo \(i\), y análogamente \(N_{-ij}\). Entonces

\[\pi_i=\int_0^\infty w_iq_i(t)P(N_{-i}(t)\le5)dt,\quad
\pi_{ij}=\int_0^\infty [w_iq_i(t)p_j(t)+w_jq_j(t)p_i(t)]P(N_{-ij}(t)\le4)dt.\]

La segunda expresión integra el máximo de los dos tiempos y exige como máximo cuatro otros anteriores. El truncamiento inferior en \(t_0\) es a lo sumo \(P(\min E_i\le t_0)\le t_0\sum_iw_i\) para cualquiera de estas integrales. La contribución omitida por encima de \(T\) está contenida en \(\{T_6>T\}\). Este evento implica al menos 41 tiempos superiores a \(T\); por unión sobre subconjuntos de 41, \(P(T_6>T)\le {46\choose41}e^{-T s_{41}}\), donde \(s_{41}\) suma las 41 tasas menores. Esta cota aplica a **cada** marginal y par, no solo a su suma. Con tasas normalizadas por el máximo, se usa \(t_0=10^{-13}/\sum w_i\) y \(T=(\log {46\choose41}+\log 10^{13})/s_{41}\). Cada cola queda acotada por \(10^{-13}\) en aritmética real. La antigua regla \(T=5/\bar w\) no ofrece esta garantía para tasas heterogéneas; aumentar T sin refinar también puede dejar sin resolver la región de escalas rápidas.

### Reproducción del defecto previo

Con la versión del código en el commit padre `463ac45`, 1.200 pasos y pesos `[1000000, 1, ..., 1]`, el cálculo anterior devuelve aproximadamente `pi[0]=1.0000074634512266`, `pi[1]=0.0002299632048735` y suma `1.010355807670532`, frente a `pi[0]≈1` y `pi[1]≈1/9` de la fórmula discreta. Para reproducirlo sin alterar el checkout: extraer con `git show 463ac45:scripts/research/quini6/q2-null-robustness/spectral.ts` a un archivo temporal en el mismo directorio del módulo (para resolver su importación relativa), importarlo con Node 22, ejecutar la función con esos pesos y eliminar el temporal. El perfil inverso no presenta ese fallo de magnitud, lo que ilustra que probar solo un tipo de heterogeneidad es insuficiente.

## Método, controles y límites

- Simpson compuesto en \(x=\log t\), con factor jacobiano \(t\), normalización por peso máximo y espaciamiento inicial \(\Delta x\le0.1\). DP de convoluciones positivas prefijo/centro/sufijo, sin división polinómica inestable. No hay interrupción anticipada por una única probabilidad de cola.
- Por defecto se comparan **todas** las marginales y todos los pares en tres mallas sucesivas; se exigen dos diferencias sucesivas máximas \(\le2\cdot10^{-10}\). Se dobla hasta un máximo de 38.400 pasos; sin ello se lanza error. Se exponen pasos, diferencias y cotas de cola. Un llamador puede solicitar tolerancia por componente entre \(10^{-13}\) y \(10^{-6}\), cola entre \(10^{-15}\) y una décima de la tolerancia, y límite de pasos; tasas normalizadas inferiores a \(10^{-200}\) se rechazan por rango numérico.
- Jacobi cíclico: residuo máximo fuera de la diagonal \(\le10^{-13}\), hasta 60 barridos; ante agotamiento se informa el residual y se lanza error. Residuo Frobenius \(\le\sqrt{46\cdot45}10^{-13}\approx4.55\cdot10^{-12}\), que también acota el error espectral atribuible al residual de diagonalización en aritmética exacta. Se verifica traza, semidefinición positiva aproximada y filas nulas además de la suma de inclusiones; la tolerancia de rechazo por defecto es \(4\cdot10^{-8}\).
- **Limitación importante:** Las cotas de cola son analíticas en aritmética real; las diferencias entre mallas son un estimador empírico, **no** una cota matemática certificada del error total de Simpson ni del redondeo IEEE-754. Dos refinamientos pueden coincidir accidentalmente. La comprobación independiente reduce ese riesgo en los perfiles evaluados, no lo elimina para todos los vectores aceptados. El identificador heredado `computeExactSequentialInclusionAndCovariance` y los campos históricos con `exact` designan el modelo objetivo, no exactitud numérica certificada. La salida añade `TWO_REFINEMENTS_EMPIRICAL_NOT_CERTIFIED`; no debe tratarse como intervalo garantizado. Una certificación universal requeriría cuadratura y diagonalización con aritmética de intervalos y cotas de redondeo.

## Verificación independiente

La referencia para el uniforme y los dos perfiles extremos es una solución discreta cerrada: para una bolilla especial de peso \(w\), \(P(0\notin S)=\prod_{k=0}^{5}(45-k)/(45-k+w)\). Las marginales y pares restantes se derivan por simetría y tamaño fijo. Los tests comparan además todo el espectro con la fórmula cerrada del caso especial. Para los perfiles moderados restantes se usa otra implementación: Simpson **adaptativo** en \(u=t/(1+t)\) y DP de exclusión directa, en tres marginales y tres pares; esta referencia no se usa para extremos por las posibles capas estrechas en los extremos del intervalo. Además, una DP discreta independiente sobre recuentos de dos grupos verifica pares y marginales con seis pesos de un millón, con 40 pesos 1 frente a seis de una millonésima y con el perfil 23/23. El test Monte Carlo previo de 100.000 sorteos sigue vigente. Los dos escenarios dependientes comparten pesos con perfiles IID; la matriz evaluada describe la distribución de un sorteo, no la covarianza temporal.

En la tabla: diferencias máximas absolutas entre mallas iniciales 600 y 1200 (que se refinan automáticamente), escalas comunes \(10^{-100},10^{100}\), referencia independiente y suma de filas. La columna histórica compara marginales y autovalores contra el JSON v0.1.1 conservado, sin sobrescribirlo. PSD y traza se comprueban en los tests para cada ejecución y escala.

| Perfil | Pasos finales 600/1200 | Δ marginal | Δ par | Δ autovalor | Δ escala | Δ referencia | Máx. fila | λ mínimo | Δ histórico marginal / autovalor |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| uniform_baseline | 2400/4800 | 4.718e-16 | 4.718e-16 | 4.806e-15 | 4.718e-16 | 2.220e-15 | 2.172e-14 | 2.159e-14 | 7.716e-12 / 1.080e-9 |
| single_ball_w1.50 | 2400/4800 | 1.110e-16 | 1.110e-16 | 1.256e-15 | 1.110e-16 | 2.884e-14 | 3.460e-14 | 2.226e-14 | 7.680e-12 / 1.096e-9 |
| single_ball_w2.00 | 2400/4800 | 1.110e-16 | 1.110e-16 | 3.313e-16 | 1.110e-16 | 6.165e-14 | 4.752e-14 | 2.544e-14 | 8.353e-12 / 1.147e-9 |
| three_balls_w3.00 | 2400/4800 | 4.441e-16 | 4.441e-16 | 1.201e-15 | 4.441e-16 | 6.556e-14 | 6.069e-14 | 2.345e-14 | 6.398e-11 / 1.792e-9 |
| split_23_w2.00_23_w0.50 | 2400/4800 | 3.886e-16 | 3.886e-16 | 2.924e-15 | 3.886e-16 | 1.227e-14 | 4.085e-14 | 2.546e-14 | 3.475e-12 / 2.126e-9 |
| six_balls_w4.00 | 2400/4800 | 2.776e-16 | 2.776e-16 | 1.468e-15 | 2.776e-16 | 4.179e-13 | 7.031e-14 | 2.531e-14 | 9.678e-11 / 5.475e-9 |
| single_extreme_w8.00 | 2400/4800 | 2.220e-16 | 2.220e-16 | 3.263e-16 | 2.220e-16 | 4.496e-14 | 1.418e-13 | 2.412e-14 | 3.863e-9 / 6.099e-9 |
| linear_gradient_w0.25_to_4.00 | 2400/4800 | 5.274e-16 | 5.274e-16 | 2.359e-16 | 5.551e-16 | 6.484e-14 | 4.516e-14 | 2.401e-14 | 6.869e-12 / 1.856e-9 |
| parity_bias_even_w2.50_odd_w1.00 | 2400/4800 | 3.608e-16 | 3.608e-16 | 2.595e-15 | 3.608e-16 | 4.592e-14 | 3.168e-14 | 2.220e-14 | 5.098e-12 / 1.599e-9 |
| dep_stat_uniform_partial_refresh | 2400/4800 | 4.718e-16 | 4.718e-16 | 4.806e-15 | 4.718e-16 | 3.036e-14 | 2.172e-14 | 2.159e-14 | 7.716e-12 / 1.080e-9 |
| dep_stat_nonuniform_sticky_3x3 | 2400/4800 | 4.441e-16 | 4.441e-16 | 1.201e-15 | 4.441e-16 | 6.556e-14 | 6.069e-14 | 2.345e-14 | 6.398e-11 / 1.792e-9 |
| one_million | 2400/4800 | 1.110e-15 | 1.110e-15 | 1.578e-15 | 1.110e-15 | 9.881e-14 | 5.928e-13 | 6.735e-16 | — |
| one_millionth | 2400/4800 | 1.943e-16 | 1.943e-16 | 3.305e-16 | 1.943e-16 | 2.498e-15 | 2.500e-14 | 2.435e-14 | — |

## Interpretación

Los resultados muestran estabilidad bajo refinamiento, invariancia de escala y concordancia con referencias independientes para los casos probados; la mera suma igual a seis no es la evidencia decisiva. Los dos perfiles extremos no eran parte de los entregables históricos: no se extrapolan sus errores a los resultados anteriores. La comparación histórica cuantifica directamente el cambio de las cantidades espectrales, no revalida ni altera las simulaciones o conclusiones inferenciales de v0.1.1. Para diagnósticos reproducibles y casos de rechazo, ejecutar los tests indicados arriba.
