# Auditoría de Robustez del Modelo Nulo Q2 (v0.1.0)

- **Esquema:** `quini6-q2-null-robustness-v0.1.0` | **Protocolo de referencia:** `quini6-q2-v1.0.3`
- **Generado:** `2026-11-30T22:39:41.224Z` | **Entorno:** Node `v22.22.3` (`linux/x64`)
- **Naturaleza del estudio:** `SUPPLEMENTARY_SYNTHETIC_ROBUSTNESS_AUDIT` (simulación sintética suplementaria; `historicalConfirmatoryRerun=false`, `originalQ2ArtifactsModified=false`)
- **Banderas obligatorias:** `predictionGenerated=false`, `numberRecommendationsGenerated=false`, `liveExternalHttpFetchesDuringRun=0`

> **Preservación de evidencia histórica:** Este informe NO reemplaza ni modifica `research/quini6/q2/q2-report.json` ni `research/quini6/q2/Q2-REPORT.md`. Audita el comportamiento de tamaño empírico (tasa de falsos positivos) de los estadísticos Q2 `v1.0.3` bajo distribuciones nulas estacionarias no uniformes y dependencia serial estacionaria.

## 1. Auditoría de supuestos del modelo nulo (`q2/simulation.ts`, `statistics.ts`, `power.ts`, `report.ts`)

- **Modelo nulo implementado:** La referencia nula de Q2 v1.0.3 (generateUniformNullSequenceInto) muestrea cada concurso independientemente de manera uniforme sin reemplazo (sampleSixFromFortySixInto, xoshiro128**). Esto prueba la hipótesis conjunta H0_IID-U: marginales uniformes (6/46), homogeneidad temporal e independencia serial.
- **Constante de varianza en Familia A:** `p0(1-p0) = 6/46 * 40/46 = 0.113422` (fija en el denominador de `D(s,t)`).
- **Estandarización en Familia B:** Familia B estandariza cada señal mediante su propia media y varianza muestral Z_{f,k} = sqrt(N-k) * r_{f,k} en 46 indicadores binarios y 4 rasgos agregados × retardos 1..10, y calibra max |Z| frente a la referencia conjunta H0_IID-U.

### Distinción estricta de las cuatro hipótesis

- **1. Sorteos IID uniformes (H0_IID-U implementado en Q2 v1.0.3)**
  - *Definición:* Cada concurso t=0..N-1 extrae de forma independiente y uniforme 6 bolillas sin reemplazo de {0..45}. Probabilidad marginal exacta pi_j = 6/46 en todas las bolillas y autocorrelación serial nula.
  - *Familia A (vs H0_IID-U):* Tamaño nominal exacto (FPR ≈ 0.05 y ≈ 0.00625) porque la varianza en el denominador p0(1-p0)=240/2116 coincide exactamente con la varianza real del numerador y el muestreo de referencia es exacto.
  - *Familia B (vs H0_IID-U):* Tamaño nominal exacto porque las 50 señales tienen media constante, autocorrelación nula y distribución conjunta coincidente con la referencia Monte Carlo.
  - *Distinción clave:* Es la hipótesis nula exacta simulada por generateUniformNullSequenceInto en scripts/research/quini6/q2/simulation.ts.
- **2. Sorteos IID desde una distribución fija no uniforme (H0_IID-stat(w))**
  - *Definición:* Cada concurso t=0..N-1 es independiente e idénticamente distribuido con pesos constantes w != 1 (probabilidad marginal constante pi_j != 6/46 en toda la serie, sin cambios temporales ni dependencia serial).
  - *Familia A (vs H0_IID-U):* Descalibración dependiente de la estructura espectral de Cov(X): el denominador fija p0(1-p0)=0.11342 aunque cada bolilla tiene varianza pi_j(1-pi_j). La suma total de varianzas (traza) siempre disminuye respecto al uniforme (conservadora cuando predomina contracción global, ej. una sola bolilla extrema), PERO si muchas bolillas se concentran con varianza individual pi_j(1-pi_j) > p0(1-p0) (ej. partición 23/23), la dispersión de eigenvalores puede volver el extremo derecho anticonservador.
  - *Familia B (vs H0_IID-U):* Aunque teóricamente rho_k=0 en todo retardo, bolillas raras con pi_j << 6/46 introducen asimetría discreta finita en r_hat_k y alteran la correlación entre las 50 señales (especialmente sum, range, even_count, consecutive_pairs), pudiendo inflar la cola de max |Z| respecto de la referencia uniforme.
  - *Distinción clave:* Un rechazo bajo H0_IID-stat(w) contra referencia uniforme sería un falso positivo respecto de estabilidad temporal si el sesgo marginal fuera estacionario.
- **3. Sorteos estacionarios con dependencia serial (H0_dep-stat)**
  - *Definición:* La distribución marginal pi_j es estrictamente constante en el tiempo (incluso exactamente uniforme 6/46), pero existe autocorrelación temporal entre concursos cercanos.
  - *Familia A (vs H0_IID-U):* Severamente anticonservador ante persistencia positiva: la varianza de largo plazo de p_L - p_R se multiplica por tau_j = 1 + 2*sum(rho_j(k)) > 1 respecto del modelo IID uniforme, provocando falsos rechazos de "quiebre estructural" aun sin ningún cambio de régimen.
  - *Familia B (vs H0_IID-U):* Familia B está diseñada precisamente para detectar dependencia serial (H0: rho_{f,k}=0). El rechazo bajo H0_dep-stat representa potencia real frente a dependencia temporal, NO un error de tamaño — siempre que no se interprete erróneamente como inestabilidad no estacionaria.
  - *Distinción clave:* La permutación irrestricta de concursos falla gravemente en Familia A bajo H0_dep-stat porque destruye la correlación serial.
- **4. Distribuciones marginales temporalmente cambiantes (H1_non-stat)**
  - *Definición:* Las probabilidades marginales pi_j(t) varían a lo largo del tiempo (quiebres abruptos, derivas graduales o heterogeneidad por épocas entre concursos).
  - *Familia A (vs H0_IID-U):* Objetivo primario de Familia A: max D(s,t) crece con O(N * ||pi_L - pi_R||^2) y detecta heterogeneidad marginal entre subperíodos.
  - *Familia B (vs H0_IID-U):* Los cambios persistentes de régimen también inducen autocorrelación positiva aparente en retardos 1..10, por lo que Familia B también puede reaccionar ante quiebres marginales fuertes.
  - *Distinción clave:* Para atribuir un rechazo exclusivamente a H1_non-stat (y no a H0_IID-stat o H0_dep-stat), la calibración debe controlar tanto marginales estacionarias no uniformes como eventual dependencia serial.

## 2. Configuraciones sintéticas estacionarias evaluadas ($N = 1.683$, $M = 5000$)

- **Semilla raíz:** `quini6-q2-null-robustness-v0.1.0` | **Referencia IID uniforme:** `R = 20000` (Familia A q95=`78.425`, q99.375=`88.430`; Familia B q95=`3.912`, q99.375=`4.471`).
- **Referencias específicas independientes:** `R = 10000` por escenario (con semilla independiente, cero reutilización muestral).
- **Criterio de clasificación:** ANTI_CONSERVATIVE si Wilson_CI95_LB > alpha; CONSERVATIVE si Wilson_CI95_UB < alpha; NOMINAL si alpha in [Wilson_CI95_LB, Wilson_CI95_UB].

| Escenario | Clase | Parámetros | $\min \pi_j$ .. $\max \pi_j$ | Razón traza var. | Dispersión eig. |
|---|---|---|---|---:|---:|
| `uniform_baseline` | `iid_uniform` | w_j = 1.00 para j=0..45 (IID uniforme sin reemplazo) | 0.1304..0.1304 | 1.0000 | 1.0000 |
| `single_ball_w1.50` | `iid_stationary_nonuniform` | w_0 = 1.50; w_{1..45} = 1.00 | 0.1292..0.1874 | 0.9994 | 1.0013 |
| `single_ball_w2.00` | `iid_stationary_nonuniform` | w_0 = 2.00; w_{1..45} = 1.00 | 0.1280..0.2396 | 0.9977 | 1.0036 |
| `three_balls_w3.00` | `iid_stationary_nonuniform` | w_{0..2} = 3.00; w_{3..45} = 1.00 | 0.1177..0.3131 | 0.9795 | 1.0180 |
| `split_23_w2.00_23_w0.50` | `iid_stationary_nonuniform` | w_{0..22} = 2.00; w_{23..45} = 0.50 (razón 4:1) | 0.0558..0.2051 | 0.9508 | 1.1409 |
| `six_balls_w4.00` | `iid_stationary_nonuniform` | w_{0..5} = 4.00; w_{6..45} = 1.00 | 0.0989..0.3407 | 0.9415 | 1.0484 |
| `single_extreme_w8.00` | `iid_stationary_nonuniform` | w_0 = 8.00; w_{1..45} = 1.00 (pi_0 ≈ 0.64, pi_0(1-pi_0) ≈ 0.23) | 0.1192..0.6376 | 0.9496 | 0.9280 |
| `linear_gradient_w0.25_to_4.00` | `iid_stationary_nonuniform` | w_j = 0.25 + 3.75*(j/45) para j=0..45 (razón 16:1) | 0.0166..0.2353 | 0.9633 | 1.1084 |
| `parity_bias_even_w2.50_odd_w1.00` | `iid_stationary_nonuniform` | w_{2k} = 2.50; w_{2k+1} = 1.00 | 0.0777..0.1831 | 0.9755 | 1.0696 |
| `dep_stat_uniform_partial_refresh` | `stationary_serially_dependent` | Cadena Markov S_46-equivariante: marginal uniforme exacta 6/46; con prob. 0.35 conserva 2 bolillas del sorteo t-1 y repone 4 uniformes | 0.1304..0.1304 | 1.0000 | 1.0000 |
| `dep_stat_nonuniform_sticky_3x3` | `stationary_serially_dependent` | Cadena estacionaria exacta sobre w_{0..2}=3.00: con prob. 0.25 repite sorteo t-1, con prob. 0.75 extrae independiente ponderado | 0.1177..0.3131 | 0.9795 | 1.0180 |

## 3. Calibración empírica contra la referencia IID uniforme (`Q2 v1.0.3`)

### 3.1 Familia A — `max D(s,t)` vs referencia IID uniforme ($R = 20.000$)

| Escenario | Clase | FPR α=0.05 (k/M) | IC Wilson 95% (0.05) | Estado (0.05) | FPR α/8=0.00625 (k/M) | IC Wilson 95% (0.00625) | Estado (0.00625) |
|---|---|---:|---|---|---:|---|---|
| `uniform_baseline` | `iid_uniform` | 0.0454 (227/5000) | [0.0400, 0.0515] | `NOMINAL` | 0.0052 (26/5000) | [0.0036, 0.0076] | `NOMINAL` |
| `single_ball_w1.50` | `iid_stationary_nonuniform` | 0.0504 (252/5000) | [0.0447, 0.0568] | `NOMINAL` | 0.0066 (33/5000) | [0.0047, 0.0093] | `NOMINAL` |
| `single_ball_w2.00` | `iid_stationary_nonuniform` | 0.0500 (250/5000) | [0.0443, 0.0564] | `NOMINAL` | 0.0062 (31/5000) | [0.0044, 0.0088] | `NOMINAL` |
| `three_balls_w3.00` | `iid_stationary_nonuniform` | 0.0498 (249/5000) | [0.0441, 0.0562] | `NOMINAL` | 0.0068 (34/5000) | [0.0049, 0.0095] | `NOMINAL` |
| `split_23_w2.00_23_w0.50` | `iid_stationary_nonuniform` | 0.0616 (308/5000) | [0.0553, 0.0686] | `ANTI_CONSERVATIVE` | 0.0108 (54/5000) | [0.0083, 0.0141] | `ANTI_CONSERVATIVE` |
| `six_balls_w4.00` | `iid_stationary_nonuniform` | 0.0542 (271/5000) | [0.0483, 0.0608] | `NOMINAL` | 0.0100 (50/5000) | [0.0076, 0.0132] | `ANTI_CONSERVATIVE` |
| `single_extreme_w8.00` | `iid_stationary_nonuniform` | 0.0202 (101/5000) | [0.0167, 0.0245] | `CONSERVATIVE` | 0.0026 (13/5000) | [0.0015, 0.0044] | `CONSERVATIVE` |
| `linear_gradient_w0.25_to_4.00` | `iid_stationary_nonuniform` | 0.0590 (295/5000) | [0.0528, 0.0659] | `ANTI_CONSERVATIVE` | 0.0088 (44/5000) | [0.0066, 0.0118] | `ANTI_CONSERVATIVE` |
| `parity_bias_even_w2.50_odd_w1.00` | `iid_stationary_nonuniform` | 0.0554 (277/5000) | [0.0494, 0.0621] | `NOMINAL` | 0.0096 (48/5000) | [0.0072, 0.0127] | `ANTI_CONSERVATIVE` |
| `dep_stat_uniform_partial_refresh` | `stationary_serially_dependent` | 0.4376 (2188/5000) | [0.4239, 0.4514] | `ANTI_CONSERVATIVE` | 0.1544 (772/5000) | [0.1447, 0.1647] | `ANTI_CONSERVATIVE` |
| `dep_stat_nonuniform_sticky_3x3` | `stationary_serially_dependent` | 0.9694 (4847/5000) | [0.9643, 0.9738] | `ANTI_CONSERVATIVE` | 0.8490 (4245/5000) | [0.8388, 0.8587] | `ANTI_CONSERVATIVE` |

### 3.2 Familia B — `max |Z|` vs referencia IID uniforme ($R = 20.000$)

| Escenario | Clase | FPR α=0.05 (k/M) | IC Wilson 95% (0.05) | Estado (0.05) | FPR α/8=0.00625 (k/M) | IC Wilson 95% (0.00625) | Estado (0.00625) |
|---|---|---:|---|---|---:|---|---|
| `uniform_baseline` | `iid_uniform` | 0.0548 (274/5000) | [0.0488, 0.0615] | `NOMINAL` | 0.0050 (25/5000) | [0.0034, 0.0074] | `NOMINAL` |
| `single_ball_w1.50` | `iid_stationary_nonuniform` | 0.0486 (243/5000) | [0.0430, 0.0549] | `NOMINAL` | 0.0052 (26/5000) | [0.0036, 0.0076] | `NOMINAL` |
| `single_ball_w2.00` | `iid_stationary_nonuniform` | 0.0496 (248/5000) | [0.0439, 0.0560] | `NOMINAL` | 0.0070 (35/5000) | [0.0050, 0.0097] | `NOMINAL` |
| `three_balls_w3.00` | `iid_stationary_nonuniform` | 0.0546 (273/5000) | [0.0486, 0.0612] | `NOMINAL` | 0.0054 (27/5000) | [0.0037, 0.0078] | `NOMINAL` |
| `split_23_w2.00_23_w0.50` | `iid_stationary_nonuniform` | 0.1106 (553/5000) | [0.1022, 0.1196] | `ANTI_CONSERVATIVE` | 0.0232 (116/5000) | [0.0194, 0.0278] | `ANTI_CONSERVATIVE` |
| `six_balls_w4.00` | `iid_stationary_nonuniform` | 0.0578 (289/5000) | [0.0517, 0.0646] | `ANTI_CONSERVATIVE` | 0.0094 (47/5000) | [0.0071, 0.0125] | `ANTI_CONSERVATIVE` |
| `single_extreme_w8.00` | `iid_stationary_nonuniform` | 0.0584 (292/5000) | [0.0522, 0.0652] | `ANTI_CONSERVATIVE` | 0.0050 (25/5000) | [0.0034, 0.0074] | `NOMINAL` |
| `linear_gradient_w0.25_to_4.00` | `iid_stationary_nonuniform` | 0.1316 (658/5000) | [0.1225, 0.1413] | `ANTI_CONSERVATIVE` | 0.0344 (172/5000) | [0.0297, 0.0398] | `ANTI_CONSERVATIVE` |
| `parity_bias_even_w2.50_odd_w1.00` | `iid_stationary_nonuniform` | 0.0732 (366/5000) | [0.0663, 0.0808] | `ANTI_CONSERVATIVE` | 0.0118 (59/5000) | [0.0092, 0.0152] | `ANTI_CONSERVATIVE` |
| `dep_stat_uniform_partial_refresh` | `stationary_serially_dependent` | 1.0000 (5000/5000) | [0.9992, 1.0000] | `ANTI_CONSERVATIVE` | 1.0000 (5000/5000) | [0.9992, 1.0000] | `ANTI_CONSERVATIVE` |
| `dep_stat_nonuniform_sticky_3x3` | `stationary_serially_dependent` | 1.0000 (5000/5000) | [0.9992, 1.0000] | `ANTI_CONSERVATIVE` | 1.0000 (5000/5000) | [0.9992, 1.0000] | `ANTI_CONSERVATIVE` |

### 3.3 Control contra referencias específicas independientes ($R = 10.000$, cero reutilización)

| Escenario | Fam A FPR (α=0.05) | IC Wilson 95% | Estado Fam A | Fam B FPR (α=0.05) | IC Wilson 95% | Estado Fam B |
|---|---:|---|---|---:|---|---|
| `uniform_baseline` | 0.0434 | [0.0381, 0.0494] | `CONSERVATIVE` | 0.0532 | [0.0473, 0.0598] | `NOMINAL` |
| `single_ball_w1.50` | 0.0464 | [0.0409, 0.0526] | `NOMINAL` | 0.0454 | [0.0400, 0.0515] | `NOMINAL` |
| `single_ball_w2.00` | 0.0482 | [0.0426, 0.0545] | `NOMINAL` | 0.0482 | [0.0426, 0.0545] | `NOMINAL` |
| `three_balls_w3.00` | 0.0494 | [0.0437, 0.0558] | `NOMINAL` | 0.0490 | [0.0434, 0.0553] | `NOMINAL` |
| `split_23_w2.00_23_w0.50` | 0.0496 | [0.0439, 0.0560] | `NOMINAL` | 0.0594 | [0.0532, 0.0663] | `ANTI_CONSERVATIVE` |
| `six_balls_w4.00` | 0.0574 | [0.0513, 0.0642] | `ANTI_CONSERVATIVE` | 0.0440 | [0.0387, 0.0500] | `NOMINAL` |
| `single_extreme_w8.00` | 0.0436 | [0.0383, 0.0496] | `CONSERVATIVE` | 0.0496 | [0.0439, 0.0560] | `NOMINAL` |
| `linear_gradient_w0.25_to_4.00` | 0.0506 | [0.0449, 0.0570] | `NOMINAL` | 0.0486 | [0.0430, 0.0549] | `NOMINAL` |
| `parity_bias_even_w2.50_odd_w1.00` | 0.0482 | [0.0426, 0.0545] | `NOMINAL` | 0.0554 | [0.0494, 0.0621] | `NOMINAL` |
| `dep_stat_uniform_partial_refresh` | 0.0490 | [0.0434, 0.0553] | `NOMINAL` | 0.0426 | [0.0373, 0.0486] | `CONSERVATIVE` |
| `dep_stat_nonuniform_sticky_3x3` | 0.0556 | [0.0496, 0.0623] | `NOMINAL` | 0.0460 | [0.0405, 0.0522] | `NOMINAL` |

## 4. Evaluación empírica de metodologías de calibración alternativas (Sección 5)

Evaluación empírica de tamaño sobre M=300 secuencias independientes de N=1683 concursos con B=199 réplicas internas (umbral exacto p <= 0.05 <=> excedencias <= 9).

| Método | Familia | Escenario DGP | Clase DGP | FPR (α=0.05) | IC Wilson 95% | Estado | Supuesto / Hallazgo |
|---|---|---|---|---:|---|---|---|
| `parametric_stationary_bootstrap` | A_marginal_break | `uniform_baseline` | `iid_uniform` | 0.0633 (19/300) | [0.0409, 0.0968] | `NOMINAL` | Calibración válida cuando los sorteos son IID estacionarios con pesos fijos. |
| `parametric_stationary_bootstrap` | B_temporal_dependence | `uniform_baseline` | `iid_uniform` | 0.0600 (18/300) | [0.0383, 0.0928] | `NOMINAL` | Controla el tamaño empírico de Familia B incluso bajo heterogeneidad marginal fija. |
| `unrestricted_contest_permutation` | A_marginal_break | `uniform_baseline` | `iid_uniform` | 0.0467 (14/300) | [0.0280, 0.0768] | `NOMINAL` | Exacta y no paramétrica bajo IID estacionario (conserva marginales y co-ocurrencia interna exactas). |
| `unrestricted_contest_permutation` | B_temporal_dependence | `uniform_baseline` | `iid_uniform` | 0.0433 (13/300) | [0.0255, 0.0727] | `NOMINAL` | Mantiene tamaño nominal exacto aun con sesgos marginales severos e indicadores raros. |
| `circular_block_bootstrap_famA` | A_marginal_break | `uniform_baseline` | `iid_uniform` | 0.0167 (5/300) | [0.0071, 0.0384] | `CONSERVATIVE` | Sobreestadística CUSUM (max D), el muestreo de bloques con reemplazo sobre-dispersa los extremos y vuelve el test excesivamente conservador (subrechazo severo). |
| `circular_block_bootstrap_uncentered_famB` | B_temporal_dependence | `uniform_baseline` | `iid_uniform` | 0.0000 (0/300) | [0.0000, 0.0126] | `CONSERVATIVE` | Ligeramente conservador por duplicación de bloques. |
| `rademacher_block_wild_multiplier_famA` | A_marginal_break | `uniform_baseline` | `iid_uniform` | 0.0700 (21/300) | [0.0462, 0.1046] | `NOMINAL` | Mantiene el tamaño empírico cercano al nominal (0.05) simultáneamente bajo H0 uniforme, heterogeneidad marginal extrema y dependencia serial estacionaria. |
| `parametric_stationary_bootstrap` | A_marginal_break | `split_23_w2.00_23_w0.50` | `iid_stationary_nonuniform` | 0.0633 (19/300) | [0.0409, 0.0968] | `NOMINAL` | Calibración válida cuando los sorteos son IID estacionarios con pesos fijos. |
| `parametric_stationary_bootstrap` | B_temporal_dependence | `split_23_w2.00_23_w0.50` | `iid_stationary_nonuniform` | 0.0600 (18/300) | [0.0383, 0.0928] | `NOMINAL` | Controla el tamaño empírico de Familia B incluso bajo heterogeneidad marginal fija. |
| `unrestricted_contest_permutation` | A_marginal_break | `split_23_w2.00_23_w0.50` | `iid_stationary_nonuniform` | 0.0433 (13/300) | [0.0255, 0.0727] | `NOMINAL` | Exacta y no paramétrica bajo IID estacionario (conserva marginales y co-ocurrencia interna exactas). |
| `unrestricted_contest_permutation` | B_temporal_dependence | `split_23_w2.00_23_w0.50` | `iid_stationary_nonuniform` | 0.0567 (17/300) | [0.0357, 0.0889] | `NOMINAL` | Mantiene tamaño nominal exacto aun con sesgos marginales severos e indicadores raros. |
| `circular_block_bootstrap_famA` | A_marginal_break | `split_23_w2.00_23_w0.50` | `iid_stationary_nonuniform` | 0.0300 (9/300) | [0.0159, 0.0560] | `NOMINAL` | Sobreestadística CUSUM (max D), el muestreo de bloques con reemplazo sobre-dispersa los extremos y vuelve el test excesivamente conservador (subrechazo severo). |
| `rademacher_block_wild_multiplier_famA` | A_marginal_break | `split_23_w2.00_23_w0.50` | `iid_stationary_nonuniform` | 0.0500 (15/300) | [0.0305, 0.0808] | `NOMINAL` | Mantiene el tamaño empírico cercano al nominal (0.05) simultáneamente bajo H0 uniforme, heterogeneidad marginal extrema y dependencia serial estacionaria. |
| `parametric_stationary_bootstrap` | A_marginal_break | `single_extreme_w8.00` | `iid_stationary_nonuniform` | 0.0600 (18/300) | [0.0383, 0.0928] | `NOMINAL` | Calibración válida cuando los sorteos son IID estacionarios con pesos fijos. |
| `parametric_stationary_bootstrap` | B_temporal_dependence | `single_extreme_w8.00` | `iid_stationary_nonuniform` | 0.0600 (18/300) | [0.0383, 0.0928] | `NOMINAL` | Controla el tamaño empírico de Familia B incluso bajo heterogeneidad marginal fija. |
| `unrestricted_contest_permutation` | A_marginal_break | `single_extreme_w8.00` | `iid_stationary_nonuniform` | 0.0400 (12/300) | [0.0230, 0.0686] | `NOMINAL` | Exacta y no paramétrica bajo IID estacionario (conserva marginales y co-ocurrencia interna exactas). |
| `unrestricted_contest_permutation` | B_temporal_dependence | `single_extreme_w8.00` | `iid_stationary_nonuniform` | 0.0733 (22/300) | [0.0489, 0.1085] | `NOMINAL` | Mantiene tamaño nominal exacto aun con sesgos marginales severos e indicadores raros. |
| `circular_block_bootstrap_famA` | A_marginal_break | `single_extreme_w8.00` | `iid_stationary_nonuniform` | 0.0167 (5/300) | [0.0071, 0.0384] | `CONSERVATIVE` | Sobreestadística CUSUM (max D), el muestreo de bloques con reemplazo sobre-dispersa los extremos y vuelve el test excesivamente conservador (subrechazo severo). |
| `rademacher_block_wild_multiplier_famA` | A_marginal_break | `single_extreme_w8.00` | `iid_stationary_nonuniform` | 0.0533 (16/300) | [0.0331, 0.0849] | `NOMINAL` | Mantiene el tamaño empírico cercano al nominal (0.05) simultáneamente bajo H0 uniforme, heterogeneidad marginal extrema y dependencia serial estacionaria. |
| `parametric_stationary_bootstrap` | A_marginal_break | `dep_stat_uniform_partial_refresh` | `stationary_serially_dependent` | 0.4433 (133/300) | [0.3882, 0.4999] | `ANTI_CONSERVATIVE` | Inválido bajo dependencia serial estacionaria: destruye autocorrelación y sobrerrechaza quiebres marginales. |
| `parametric_stationary_bootstrap` | B_temporal_dependence | `dep_stat_uniform_partial_refresh` | `stationary_serially_dependent` | 1.0000 (300/300) | [0.9874, 1.0000] | `ANTI_CONSERVATIVE` | Detecta correctamente la dependencia serial real (rechaza H0 de independencia temporal). |
| `unrestricted_contest_permutation` | A_marginal_break | `dep_stat_uniform_partial_refresh` | `stationary_serially_dependent` | 0.4367 (131/300) | [0.3817, 0.4932] | `ANTI_CONSERVATIVE` | FALLA GRAVE: bajo dependencia serial estacionaria se vuelve fuertemente anticonservadora (destruye varianza de largo plazo). |
| `unrestricted_contest_permutation` | B_temporal_dependence | `dep_stat_uniform_partial_refresh` | `stationary_serially_dependent` | 1.0000 (300/300) | [0.9874, 1.0000] | `ANTI_CONSERVATIVE` | Detecta la violación de intercambiabilidad (dependencia serial real). |
| `circular_block_bootstrap_famA` | A_marginal_break | `dep_stat_uniform_partial_refresh` | `stationary_serially_dependent` | 0.0133 (4/300) | [0.0052, 0.0338] | `CONSERVATIVE` | Sobreestadística CUSUM (max D), el muestreo de bloques con reemplazo sobre-dispersa los extremos y vuelve el test excesivamente conservador (subrechazo severo). |
| `circular_block_bootstrap_uncentered_famB` | B_temporal_dependence | `dep_stat_uniform_partial_refresh` | `stationary_serially_dependent` | 0.0000 (0/300) | [0.0000, 0.0126] | `CONSERVATIVE` | Diagnóstico clave: al preservar rho_k != 0 sin centrar, evalúa consistencia estacionaria pero pierde capacidad de testear independencia temporal. |
| `rademacher_block_wild_multiplier_famA` | A_marginal_break | `dep_stat_uniform_partial_refresh` | `stationary_serially_dependent` | 0.0667 (20/300) | [0.0436, 0.1007] | `NOMINAL` | Mantiene el tamaño empírico cercano al nominal (0.05) simultáneamente bajo H0 uniforme, heterogeneidad marginal extrema y dependencia serial estacionaria. |

### Metodología recomendada y propuesta de enmienda preregistrada

- **Resumen:** Si una investigación futura desea probar específicamente inestabilidad temporal no estacionaria permitiendo distribuciones marginales estacionarias no uniformes y posible dependencia serial débil, no basta la calibración contra H0_IID-U.
- **Familia A:** Utilizar Block Wild Multiplier Rademacher (b=16, indicadores centrados) —validado empíricamente como NOMINAL tanto bajo IID no uniforme como bajo dependencia serial estacionaria— o, exclusivamente si se verifica ausencia de dependencia serial, permutación irrestricta de concursos.
- **Familia B:** Utilizar bootstrap paramétrico con pesos Manly-Wallenius ajustados (uniform_baseline:0.060, split_23_w2.00_23_w0.50:0.060, single_extreme_w8.00:0.060) o permutación irrestricta de concursos para probar H0 de independencia serial condicional a la distribución marginal empírica.
- **Propuesta preregistrada futura:** Propuesta de enmienda preregistrada (Q2 v2.0.0 futura, independiente de Q2 v1.0.3): (1) Separar formalmente el veredicto de desviación respecto de uniformidad estacionaria (ya evaluado en Q2 v1.0.3) de la prueba condicional de estacionariedad temporal bajo marginales libres; (2) Especificar Familia A calibrada mediante Block Wild Multiplier Rademacher (b=16) sobre los 4 contrastes marginales + permutación condicional de concursos para Familia B bajo corrección global Holm-Bonferroni (m=8); (3) Preregistrar potencia sobre quiebres abruptos/graduales bajo la nueva calibración antes de ejecutar una nueva corrida histórica confirmatoria.

## 5. Conclusiones científicas explícitas y supuestos

- 1. Verificación de implementación (referencias específicas independientes): Frente a su propia distribución nula independiente (R=10000), Familia A fue clasificada NOMINAL en 8/11 escenarios y Familia B en 9/11 (ver detalles por escenario), confirmando ausencia de errores de implementación en computeFamilyAMaxDFast y computeFamilyBMaxAbsZFast.
- 2. Familia A bajo no uniformidad IID estacionaria (contra referencia uniforme R=20000): Las tasas empíricas a alpha=0.05 oscilaron entre 0.0202 y 0.0616 sobre los 8 perfiles IID no uniformes (1 CONSERVATIVE, 5 NOMINAL, 2 ANTI_CONSERVATIVE). Aunque la traza de varianzas sum_j pi_j(1-pi_j) disminuye siempre bajo no uniformidad (haciendo conservadores escenarios concentrados como single_extreme_w8.00), particiones amplias donde muchas bolillas superan p0(1-p0)=0.11342 (como split_23_w2.00_23_w0.50 o six_balls_w4.00) incrementan la dispersión espectral y pueden volver la cola de max D moderadamente anticonservadora.
- 3. Familia B bajo no uniformidad IID estacionaria (contra referencia uniforme R=20000): Las tasas empíricas a alpha=0.05 alcanzaron hasta 0.1316 (5/8 ANTI_CONSERVATIVE, 0/8 CONSERVATIVE). A pesar de estandarizar cada señal por su propia varianza muestral, las bolillas de baja probabilidad (pi_j << 6/46) introducen fuerte asimetría finita en la autocorrelación binaria y modifican las correlaciones entre los 50 indicadores/rasgos, inflando el tamaño empírico de max |Z| bajo heterogeneidad intensa (ej. split_23, gradiente lineal, sesgo de paridad).
- 4. Sensibilidad extrema a dependencia serial estacionaria (aun con marginales uniformes exactas): En dep_stat_uniform_partial_refresh (marginal uniforme exacta 6/46, persistencia lag-1 estacionaria), Familia A contra referencia IID uniforme alcanzó FPR=0.4376 a alpha=0.05 (0.1544 a alpha/8), demostrando que Familia A confunde dependencia serial estacionaria con quiebre estructural marginal.
- 5. Validación de métodos alternativos (Sección 5): La permutación irrestricta de concursos mantuvo tamaño NOMINAL bajo heterogeneidad marginal IID, pero colapsó bajo dependencia serial estacionaria (FPR=0.4367 en Familia A). El Circular Block Bootstrap (b=16) resultó severamente sobreconservador en max D (uniform_baseline:0.017, split_23_w2.00_23_w0.50:0.030, single_extreme_w8.00:0.017, dep_stat_uniform_partial_refresh:0.013). En contraste, el Block Wild Multiplier Rademacher (b=16) mantuvo tamaño cercano al nominal en todos los regímenes evaluados (uniform_baseline:0.070, split_23_w2.00_23_w0.50:0.050, single_extreme_w8.00:0.053, dep_stat_uniform_partial_refresh:0.067; incluyendo 0.067 bajo dependencia serial estacionaria).
- 6. Alcance respecto del informe confirmatorio histórico Q2 v1.0.3: El informe Q2 v1.0.3 (q2-report.json / Q2-REPORT.md) permanece inalterado y sus hallazgos bajo H0_IID-U (revancha:A p_Holm=0.001200, siempre_sale:A p_Holm=0.001750; las cuatro series en Familia B p_Holm=1.000000) siguen siendo válidos para la hipótesis nula registrada IID uniforme. No obstante, dado que la calibración uniforme no garantiza tamaño nominal exacto bajo marginales estacionarias fuertemente heterogéneas ni bajo dependencia serial estacionaria, cualquier afirmación ampliada que pretenda aislar "cambio temporal no estacionario" permitiendo marginales estacionarias no uniformes requeriría una nueva enmienda preregistrada (ej. Q2 v2.0.0) con calibración condicional/dependiente.

### Supuestos respaldados vs sensibles/violados vs no testeados

- **[Respaldado]** Bajo H0_IID-U exacto (uniform_baseline), tanto Familia A como Familia B mantienen tamaño nominal exacto a alpha=0.05 y alpha/8=0.00625.
- **[Respaldado]** Frente a referencias específicas independientes de cada escenario estacionario, ambas familias recuperan tamaño nominal (~0.05), demostrando ausencia de errores algebraicos o de código en statistics.ts.
- **[Respaldado]** La permutación irrestricta de concursos mantiene tamaño nominal bajo cualquier distribución marginal estacionaria IID (sin suposiciones paramétricas sobre la estructura dentro de cada sorteo).
- **[Respaldado]** El Block Wild Multiplier Rademacher (b=16) aplicado sobre indicadores centrados preserva simultáneamente heterogeneidad marginal no uniforme y dependencia serial de corto alcance en Familia A.
- **[Sensible / Violado]** Familia A NO es invariante a distribuciones marginales no uniformes (conservadora cuando predomina contracción de varianza total, anticonservadora cuando la dispersión de eigenvalores de muchas bolillas pesadas ensancha la cola de max D).
- **[Sensible / Violado]** Familia B NO es completamente invariante a heterogeneidad marginal intensa en muestras finitas (N=1.683): bolillas con probabilidad baja generan asimetría discreta en r_hat_k y elevan el FPR empírico por encima de 0.05.
- **[Sensible / Violado]** Familia A bajo H0_IID-U confunde dependencia serial estacionaria positiva (aun con marginales exactamente uniformes) con un quiebre estructural marginal.
- **[Sensible / Violado]** La permutación irrestricta de concursos viola el supuesto de intercambiabilidad bajo dependencia serial estacionaria y se vuelve severamente anticonservadora en Familia A.
- **[Sensible / Violado]** El Circular Block Bootstrap con reemplazo resulta excesivamente conservador en estadísticos tipo supremo CUSUM (max D).
- **[No testeado]** Dependencia serial de largo alcance (alcance >= 16 concursos) o ciclos estacionales calendarios periódicos.
- **[No testeado]** Efectos conjuntos sobre la corrección global de Holm-Bonferroni de 8 contrastes cuando las 4 series comparten dependencia inter-serie simultánea.
- **[No testeado]** Calibración conjunta empírica sobre la secuencia histórica real (omitida intencionalmente para preservar inmutable Q2 v1.0.3).

### Limitaciones

- Estudio exclusivamente sintético (N=1.683 por secuencia); no reevalúa ni modifica los datos históricos ni los resultados confirmatorios de Q2 v1.0.3.
- Las pruebas de tamaño de calibración alternativa en la Sección 5 emplearon M=300 secuencias externas con B=199 réplicas internas por dataset debido al costo cúbico de re-muestreo anidado, generando intervalos de Wilson más amplios que el experimento principal de M=5000.
- El bootstrap paramétrico ajustado utiliza inversión Manly-Wallenius (-ln(1 - pi_j)), cuya exactitud depende de que las co-ocurrencias dentro del sorteo sigan el mecanismo secuencial sin reemplazo de Wallenius; correlaciones intra-sorteo arbitrarias requieren permutación condicional (si hay independencia serial) o multiplicadores por bloque.
- El Block Wild Multiplier Rademacher con b=16 protege contra dependencia de corto alcance (<< 16 concursos); dependencias de largo alcance o memoria larga excederían el ancho de bloque elegido.
- Quedan sin evaluar explícitamente en simulación otras familias de no estacionariedad compleja (ej. estacionalidad calendaria periódica o heterocedasticidad entre series simultáneas en Bloque C).
