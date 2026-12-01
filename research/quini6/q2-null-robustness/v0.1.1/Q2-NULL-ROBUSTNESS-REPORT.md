# Auditoría de Robustez del Modelo Nulo Q2 — Revisión Técnica (v0.1.1)

- **Esquema:** `quini6-q2-null-robustness-v0.1.1` | **Predecesor preservado:** `v0.1.0` | **Protocolo Q2 de referencia:** `quini6-q2-v1.0.3`
- **Generado:** `2026-11-30T23:16:43.267Z` | **Entorno:** Node `v22.22.3` (`linux/x64`)
- **Inmutabilidad confirmada:** `historicalConfirmatoryRerun=false`, `originalQ2ArtifactsModified=false`, `v010ArtifactsModified=false`
- **Banderas no predictivas:** `predictionGenerated=false`, `numberRecommendationsGenerated=false`, `liveExternalHttpFetchesDuringRun=0`

> **Alcance e inmutabilidad:** Esta revisión `v0.1.1` corrige la taxonomía de hipótesis por familia, sustituye la métrica proxy por la matriz de covarianza exacta `46x46` y sus autovalores reales, añade sensibilidad de tamaño de bloque Rademacher (`b=8,16,32,64`) y validación de estimación Wallenius, y explicita los límites epistémicos y de multiplicidad global sin modificar `v0.1.0`, `Q2 v1.0.3` ni `Q0/Q1`.

## 1. Definición estricta de hipótesis por familia (A vs B)

- **Familia A (`max D(s,t) sobre cortes con n_L, n_R >= 250 (varianza fija de denominador p0(1-p0)=6/46*40/46)`):**
  - *H0_A:* Estabilidad temporal marginal: pi_j(t) == pi_j constante para toda bolilla j=0..45 y todo t=0..N-1 (incluye IID uniforme, IID fijo no uniforme y procesos estacionarios con dependencia serial).
  - *H1_A:* Cambio temporal en probabilidades marginales: existe al menos un subperíodo con pi_j(t) != pi_j.
  - *Dependencia serial estacionaria:* Pertenecen estrictamente a H0_A (ausencia de cambio marginal); todo rechazo bajo estos escenarios mide tasa de falsos positivos (FPR) y posible anticonservadurismo de Familia A.
- **Familia B (`max |Z_{f,k}| sobre 50 señales (46 indicadores + 4 rasgos agregados) y retardos k=1..10`):**
  - *H0_B:* Ausencia de autocorrelación serial en los retardos 1..10 para las 50 señales: rho_{f,k} == 0 (evaluado bajo escenarios IID uniformes e IID fijos no uniformes).
  - *H1_B:* Presencia de dependencia temporal detectable vía autocorrelación en retardos 1..10: existe (f,k) con rho_{f,k} != 0.
  - *Dependencia serial estacionaria:* Pertenecen estrictamente a H1_B (alternativa deliberada); se clasifican exclusivamente como potencia / tasa de detección (ALTERNATIVE_POWER), nunca como FPR ni anticonservadurismo.

| Hipótesis | Rol en Familia A | Rol en Familia B | Comportamiento esperado vs H0_IID-U |
|---|---|---|---|
| **1. Sorteos IID uniformes (H0_IID-U implementado en Q2 v1.0.3)** | `NULL_HYPOTHESIS` | `NULL_HYPOTHESIS` | Es la única hipótesis conjunta simulada por generateUniformNullSequenceInto en scripts/research/quini6/q2/simulation.ts. |
| **2. Sorteos IID desde una distribución fija no uniforme (H0_IID-stat(w))** | `NULL_HYPOTHESIS` | `NULL_HYPOTHESIS` | Todo rechazo bajo H0_IID-stat(w) en Familia A o Familia B es un falso positivo respecto de sus hipótesis nulas respectivas. |
| **3. Sorteos estacionarios con dependencia serial (H0_dep-stat)** | `NULL_HYPOTHESIS` | `ALTERNATIVE_HYPOTHESIS` | Separación crítica: el mismo proceso estacionario dependiente evalúa tamaño/FPR en Familia A y potencia/detección en Familia B. |
| **4. Distribuciones marginales temporalmente cambiantes (H1_non-stat)** | `ALTERNATIVE_HYPOTHESIS` | `ALTERNATIVE_HYPOTHESIS` | Para atribuir un rechazo únicamente a H1_non-stat y no a H0_IID-stat o H0_dep-stat, la calibración de Familia A debe tolerar tanto marginales fijas no uniformes como dependencia serial estacionaria. |

## 2. Espectro exacto de covarianza 46×46 (Opción B) y calibración histórica v0.1.0 separada por familia

Se eligió la Opción B: para cada vector de pesos w, se calculan las probabilidades exactas de inclusión marginal pi_i y conjunta por pares pi_{i,j} mediante representación de estadísticas de orden exponenciales E_m ~ Exp(w_m) e integración compuesta de Simpson (1200 pasos) con programación dinámica prefijo/sufijo, formando la matriz de covarianza completa Sigma_{i,j} = pi_{i,j} - pi_i*pi_j (46x46) y extrayendo sus 46 autovalores reales lambda_1 >= ... >= lambda_46 mediante rotaciones simétricas de Jacobi. Dado que sum_j X_j = 6 casi seguramente, lambda_46 = 0 y la distribución asintótica nula de D(s,t) depende del espectro {lambda_1, ..., lambda_45}.

- **Control uniforme exacto:** $\sum \pi_j = 6.00000000$, $\operatorname{tr}(\Sigma) = 5.217391$, 45 autovalores $\lambda_{\text{unif}} = 0.115942$, $\lambda_{46} = -1.08e-9$.
- **Regla epistémica:** `EVIDENCE_OF_ANTI_CONSERVATISM si Wilson_CI95_LB > alpha; EVIDENCE_OF_CONSERVATISM si Wilson_CI95_UB < alpha; COMPATIBLE_WITH_NOMINAL si alpha in [Wilson_CI95_LB, Wilson_CI95_UB].`. Que el valor nominal alpha pertenezca al intervalo de confianza de Wilson al 95% solo indica ausencia de evidencia suficiente para rechazar H0: p = alpha al nivel 5%. Ausencia de evidencia contra alpha no equivale a demostrar equivalencia estadística (p ≈ alpha). Para demostrar equivalencia se requiere rechazar explícitamente desviaciones |p - alpha| >= delta mediante pruebas de equivalencia (p. ej. TOST) con potencia adecuada y margen preregistrado.

### 2.1 Espectro exacto de la matriz de covarianza 46×46 por configuración

| Escenario | Clase | $\min \pi_j$ .. $\max \pi_j$ (exacto) | Error máx. Manly | $\operatorname{tr}(\Sigma)/\operatorname{tr}(\Sigma_{\text{unif}})$ | $\lambda_1 / \lambda_{\text{unif}}$ | Dispersión espectral $\frac{\sum \lambda_k^2}{45\lambda_{\text{unif}}^2}$ | Máx. $|\sum_j \Sigma_{ij}|$ |
|---|---|---|---:|---:|---:|---:|---:|
| `uniform_baseline` | `iid_uniform` | 0.1304..0.1304 | 0.00000 | 1.0000 | 1.0000 | 1.0000 | 1.1e-9 |
| `single_ball_w1.50` | `iid_stationary_nonuniform` | 0.1292..0.1881 | 0.00079 | 0.9993 | 1.3467 | 1.0014 | 2.4e-9 |
| `single_ball_w2.00` | `iid_stationary_nonuniform` | 0.1280..0.2414 | 0.00181 | 0.9976 | 1.6148 | 1.0038 | 4.6e-9 |
| `three_balls_w3.00` | `iid_stationary_nonuniform` | 0.1174..0.3166 | 0.00341 | 0.9787 | 1.9486 | 1.0194 | 1.1e-8 |
| `split_23_w2.00_23_w0.50` | `iid_stationary_nonuniform` | 0.0552..0.2057 | 0.00055 | 0.9501 | 1.4573 | 1.1499 | 3.9e-9 |
| `six_balls_w4.00` | `iid_stationary_nonuniform` | 0.0983..0.3444 | 0.00376 | 0.9394 | 2.0417 | 1.0527 | 1.5e-8 |
| `single_extreme_w8.00` | `iid_stationary_nonuniform` | 0.1190..0.6452 | 0.00759 | 0.9481 | 2.0183 | 0.9249 | 1.3e-7 |
| `linear_gradient_w0.25_to_4.00` | `iid_stationary_nonuniform` | 0.0164..0.2366 | 0.00129 | 0.9628 | 1.6108 | 1.1147 | 5.1e-9 |
| `parity_bias_even_w2.50_odd_w1.00` | `iid_stationary_nonuniform` | 0.0773..0.1836 | 0.00047 | 0.9751 | 1.3323 | 1.0739 | 2.7e-9 |
| `dep_stat_uniform_partial_refresh` | `stationary_serially_dependent` | 0.1304..0.1304 | 0.00000 | 1.0000 | 1.0000 | 1.0000 | 1.1e-9 |
| `dep_stat_nonuniform_sticky_3x3` | `stationary_serially_dependent` | 0.1174..0.3166 | 0.00341 | 0.9787 | 1.9486 | 1.0194 | 1.1e-8 |

### 2.2 Familia A (`max D`) — Calibración de tamaño (FPR) bajo los 11 escenarios nulos de H0_A ($M = 5.000$)

| Escenario | Clase | FPR α=0.05 (k/M) | IC Wilson 95% | Estado epistémico (0.05) | FPR α/8=0.00625 (k/M) | Estado epistémico (0.00625) | Ref. espec. FPR (0.05) |
|---|---|---:|---|---|---:|---|---:|
| `uniform_baseline` | `iid_uniform` | 0.0454 (227/5000) | [0.0400, 0.0515] | `COMPATIBLE_WITH_NOMINAL` | 0.0052 (26/5000) | `COMPATIBLE_WITH_NOMINAL` | 0.0434 (`EVIDENCE_OF_CONSERVATISM`) |
| `single_ball_w1.50` | `iid_stationary_nonuniform` | 0.0504 (252/5000) | [0.0447, 0.0568] | `COMPATIBLE_WITH_NOMINAL` | 0.0066 (33/5000) | `COMPATIBLE_WITH_NOMINAL` | 0.0464 (`COMPATIBLE_WITH_NOMINAL`) |
| `single_ball_w2.00` | `iid_stationary_nonuniform` | 0.0500 (250/5000) | [0.0443, 0.0564] | `COMPATIBLE_WITH_NOMINAL` | 0.0062 (31/5000) | `COMPATIBLE_WITH_NOMINAL` | 0.0482 (`COMPATIBLE_WITH_NOMINAL`) |
| `three_balls_w3.00` | `iid_stationary_nonuniform` | 0.0498 (249/5000) | [0.0441, 0.0562] | `COMPATIBLE_WITH_NOMINAL` | 0.0068 (34/5000) | `COMPATIBLE_WITH_NOMINAL` | 0.0494 (`COMPATIBLE_WITH_NOMINAL`) |
| `split_23_w2.00_23_w0.50` | `iid_stationary_nonuniform` | 0.0616 (308/5000) | [0.0553, 0.0686] | `EVIDENCE_OF_ANTI_CONSERVATISM` | 0.0108 (54/5000) | `EVIDENCE_OF_ANTI_CONSERVATISM` | 0.0496 (`COMPATIBLE_WITH_NOMINAL`) |
| `six_balls_w4.00` | `iid_stationary_nonuniform` | 0.0542 (271/5000) | [0.0483, 0.0608] | `COMPATIBLE_WITH_NOMINAL` | 0.0100 (50/5000) | `EVIDENCE_OF_ANTI_CONSERVATISM` | 0.0574 (`EVIDENCE_OF_ANTI_CONSERVATISM`) |
| `single_extreme_w8.00` | `iid_stationary_nonuniform` | 0.0202 (101/5000) | [0.0167, 0.0245] | `EVIDENCE_OF_CONSERVATISM` | 0.0026 (13/5000) | `EVIDENCE_OF_CONSERVATISM` | 0.0436 (`EVIDENCE_OF_CONSERVATISM`) |
| `linear_gradient_w0.25_to_4.00` | `iid_stationary_nonuniform` | 0.0590 (295/5000) | [0.0528, 0.0659] | `EVIDENCE_OF_ANTI_CONSERVATISM` | 0.0088 (44/5000) | `EVIDENCE_OF_ANTI_CONSERVATISM` | 0.0506 (`COMPATIBLE_WITH_NOMINAL`) |
| `parity_bias_even_w2.50_odd_w1.00` | `iid_stationary_nonuniform` | 0.0554 (277/5000) | [0.0494, 0.0621] | `COMPATIBLE_WITH_NOMINAL` | 0.0096 (48/5000) | `EVIDENCE_OF_ANTI_CONSERVATISM` | 0.0482 (`COMPATIBLE_WITH_NOMINAL`) |
| `dep_stat_uniform_partial_refresh` | `stationary_serially_dependent` | 0.4376 (2188/5000) | [0.4239, 0.4514] | `EVIDENCE_OF_ANTI_CONSERVATISM` | 0.1544 (772/5000) | `EVIDENCE_OF_ANTI_CONSERVATISM` | 0.0490 (`COMPATIBLE_WITH_NOMINAL`) |
| `dep_stat_nonuniform_sticky_3x3` | `stationary_serially_dependent` | 0.9694 (4847/5000) | [0.9643, 0.9738] | `EVIDENCE_OF_ANTI_CONSERVATISM` | 0.8490 (4245/5000) | `EVIDENCE_OF_ANTI_CONSERVATISM` | 0.0556 (`COMPATIBLE_WITH_NOMINAL`) |

### 2.3 Familia B (`max |Z|`) — Calibración de tamaño (FPR) exclusivamente bajo los 9 escenarios nulos de H0_B ($M = 5.000$)

| Escenario | Clase | FPR α=0.05 (k/M) | IC Wilson 95% | Estado epistémico (0.05) | FPR α/8=0.00625 (k/M) | Estado epistémico (0.00625) | Ref. espec. FPR (0.05) |
|---|---|---:|---|---|---:|---|---:|
| `uniform_baseline` | `iid_uniform` | 0.0548 (274/5000) | [0.0488, 0.0615] | `COMPATIBLE_WITH_NOMINAL` | 0.0050 (25/5000) | `COMPATIBLE_WITH_NOMINAL` | 0.0532 (`COMPATIBLE_WITH_NOMINAL`) |
| `single_ball_w1.50` | `iid_stationary_nonuniform` | 0.0486 (243/5000) | [0.0430, 0.0549] | `COMPATIBLE_WITH_NOMINAL` | 0.0052 (26/5000) | `COMPATIBLE_WITH_NOMINAL` | 0.0454 (`COMPATIBLE_WITH_NOMINAL`) |
| `single_ball_w2.00` | `iid_stationary_nonuniform` | 0.0496 (248/5000) | [0.0439, 0.0560] | `COMPATIBLE_WITH_NOMINAL` | 0.0070 (35/5000) | `COMPATIBLE_WITH_NOMINAL` | 0.0482 (`COMPATIBLE_WITH_NOMINAL`) |
| `three_balls_w3.00` | `iid_stationary_nonuniform` | 0.0546 (273/5000) | [0.0486, 0.0612] | `COMPATIBLE_WITH_NOMINAL` | 0.0054 (27/5000) | `COMPATIBLE_WITH_NOMINAL` | 0.0490 (`COMPATIBLE_WITH_NOMINAL`) |
| `split_23_w2.00_23_w0.50` | `iid_stationary_nonuniform` | 0.1106 (553/5000) | [0.1022, 0.1196] | `EVIDENCE_OF_ANTI_CONSERVATISM` | 0.0232 (116/5000) | `EVIDENCE_OF_ANTI_CONSERVATISM` | 0.0594 (`EVIDENCE_OF_ANTI_CONSERVATISM`) |
| `six_balls_w4.00` | `iid_stationary_nonuniform` | 0.0578 (289/5000) | [0.0517, 0.0646] | `EVIDENCE_OF_ANTI_CONSERVATISM` | 0.0094 (47/5000) | `EVIDENCE_OF_ANTI_CONSERVATISM` | 0.0440 (`COMPATIBLE_WITH_NOMINAL`) |
| `single_extreme_w8.00` | `iid_stationary_nonuniform` | 0.0584 (292/5000) | [0.0522, 0.0652] | `EVIDENCE_OF_ANTI_CONSERVATISM` | 0.0050 (25/5000) | `COMPATIBLE_WITH_NOMINAL` | 0.0496 (`COMPATIBLE_WITH_NOMINAL`) |
| `linear_gradient_w0.25_to_4.00` | `iid_stationary_nonuniform` | 0.1316 (658/5000) | [0.1225, 0.1413] | `EVIDENCE_OF_ANTI_CONSERVATISM` | 0.0344 (172/5000) | `EVIDENCE_OF_ANTI_CONSERVATISM` | 0.0486 (`COMPATIBLE_WITH_NOMINAL`) |
| `parity_bias_even_w2.50_odd_w1.00` | `iid_stationary_nonuniform` | 0.0732 (366/5000) | [0.0663, 0.0808] | `EVIDENCE_OF_ANTI_CONSERVATISM` | 0.0118 (59/5000) | `EVIDENCE_OF_ANTI_CONSERVATISM` | 0.0554 (`COMPATIBLE_WITH_NOMINAL`) |

### 2.4 Familia B (`max |Z|`) — Potencia de detección bajo alternativas de dependencia serial H1_B ($M = 5.000$)

> Los escenarios `stationary_serially_dependent` representan la **alternativa H1_B** para Familia B; la tasa de rechazo mide **potencia de detección**, nunca tasa de falsos positivos ni anticonservadurismo.

| Escenario alternativo H1_B | Tasa de detección α=0.05 (k/M) | IC Wilson 95% (0.05) | Tasa de detección α/8=0.00625 | Clasificación | Control nulo bajo ref. dependiente verdadera (0.05) |
|---|---:|---|---:|---|---|
| `dep_stat_uniform_partial_refresh` | 1.0000 (5000/5000) | [0.9992, 1.0000] | 1.0000 (5000/5000) | `ALTERNATIVE_POWER` | 0.0426 (`EVIDENCE_OF_CONSERVATISM`) |
| `dep_stat_nonuniform_sticky_3x3` | 1.0000 (5000/5000) | [0.9992, 1.0000] | 1.0000 (5000/5000) | `ALTERNATIVE_POWER` | 0.0460 (`COMPATIBLE_WITH_NOMINAL`) |

## 3. Límites de la permutación irrestricta y distinción de propiedades temporales

- **Condición exacta de validez finita:** Condicionada al multiconjunto empírico de combinaciones completas de 6 bolillas {S_0, ..., S_{N-1}}, la permutación irrestricta de concursos posee tamaño finito exacto P(rechazo | multiconjunto) <= alpha si y solo si los vectores completos (S_0, ..., S_{N-1}) son intercambiables bajo H0. No es exacta bajo procesos estacionarios arbitrarios ni bajo mera ausencia de autocorrelación en retardos específicos.

- **1. Secuencia IID (Independiente e Idénticamente Distribuida):** Los vectores de sorteo S_0, ..., S_{N-1} son mutuamente independientes y tienen exactamente la misma distribución marginal F sobre subconjuntos de tamaño 6 de {0..45}. *Relación:* Implica estrictamente intercambiabilidad, estacionariedad estricta, ausencia de autocorrelación en todos los retardos e independencia serial general. *Implicación:* Suficiente (pero no necesaria) para que la permutación irrestricta de concursos sea exacta en muestra finita y para que H0_B se cumpla exactamente.
- **2. Intercambiabilidad de concursos completos:** Para toda permutación pi del conjunto {0, ..., N-1}, la distribución conjunta satisface (S_0, ..., S_{N-1}) =^d (S_{pi(0)}, ..., S_{pi(N-1)}). *Relación:* Implica estacionariedad idéntica de todas las marginales de orden finito, pero es más débil que IID (ej. mezclas de procesos IID o esquemas de urna de Pólya). Por contraste, la estacionariedad NO implica intercambiabilidad. *Implicación:* Es la condición exacta bajo la cual `unrestricted_contest_permutation`, condicionada al multiconjunto empírico observado {S_0, ..., S_{N-1}}, garantiza nivel finito P(rechazo | multiconjunto) <= alpha tanto en Familia A como en Familia B.
- **3. Estacionariedad (estricta o débil):** La distribución conjunta (o sus momentos hasta orden 2) es invariante bajo traslaciones temporales: (S_t, ..., S_{t+h}) =^d (S_0, ..., S_h) para todo t, h. *Relación:* Mucho más débil que intercambiabilidad e independencia. Cadenas de Markov ergódicas en equilibrio (como dep_stat_uniform_partial_refresh y dep_stat_nonuniform_sticky_3x3) son estacionarias pero NO intercambiables. *Implicación:* La permutación irrestricta NO es válida bajo procesos estacionarios generales: al permutar concursos destruye la dependencia temporal y colapsa en Familia A (FPR piloto = 0.4367 bajo dep_stat_uniform_partial_refresh).
- **4. Ausencia de autocorrelación en retardos específicos (rho_{f,k} = 0 para k=1..10):** Corr(f(S_t), f(S_{t-k})) = 0 para las 50 señales f evaluadas por Familia B y los retardos k = 1, ..., 10. *Relación:* Estrictamente más débil que independencia serial general e incluso más débil que ausencia de dependencia temporal: un proceso puede tener rho_{f,k} = 0 en retardos 1..10 y aun así poseer dependencia no lineal, agrupación de volatilidad o dependencia en retardos k >= 11. *Implicación:* La prueba de permutación con max |Z| solo aporta potencia frente a alternativas que generan correlación lineal no nula en esos 50×10 pares. No garantiza validez de permutación en Familia A bajo procesos no correlacionados pero no intercambiables.
- **5. Independencia serial general:** Para toda partición en bloques temporales disjuntos, las sigma-álgebras generadas por S_t en bloques distintos son estadísticamente independientes (la distribución conjunta factoriza como producto de distribuciones marginales de cada t). *Relación:* Equivalente a independencia entre concursos (y junto con marginales constantes, equivalente a IID). Estrictamente más fuerte que rho_{f,k}=0 para k=1..10 y que estacionariedad. *Implicación:* Rechazar H0 mediante max |Z| refuta independencia serial e intercambiabilidad; NO rechazarlo no demuestra independencia serial general ni valida automáticamente la intercambiabilidad de la serie.

- **Alternativas detectables por permutación + `max |Z|`:** Autocorrelación lineal no nula en retardos k = 1..10 para cualquiera de las 46 bolillas individuales. | Autocorrelación lineal en retardos k = 1..10 de los 4 rasgos agregados del sorteo: suma, rango, cantidad de pares y pares consecutivos. | Dependencia serial estacionaria tipo Markov de corto alcance con persistencia de bolillas o repetición parcial de sorteos (como dep_stat_uniform_partial_refresh y dep_stat_nonuniform_sticky_3x3).
- **Alternativas NO cubiertas:** Dependencia serial estrictamente en retardos k >= 11 o ciclos periódicos de largo alcance (fuera de la ventana k=1..10 de max |Z|). | Dependencia temporal no lineal con correlación lineal nula en retardos 1..10 (p. ej. agrupamiento condicional de varianza tipo ARCH sobre suma/rango o transiciones de orden superior centradas). | Distinción sutil bajo no-intercambiabilidad sin correlación lineal: la permutación muestrea bajo H0 de intercambiabilidad completa, no bajo un proceso estacionario no intercambiable con rho_k = 0; por ello, una prueba válida de Familia B no basta por sí sola para autorizar la permutación irrestricta en Familia A frente a tales alternativas.

### 3.1 Piloto histórico v0.1.0 de métodos alternativos ($M = 300$, $B = 199$) — Separado por rol de hipótesis

Resultados históricos del piloto v0.1.0 (M=300 secuencias externas x B=199 réplicas internas; N=1.683) conservados sin alteración numérica, reclasificados según separación de hipótesis por familia y lenguaje epistémico compatible con su baja precisión (ancho IC Wilson ~0.045–0.060).

#### A) Calibración de tamaño nulo (`NULL_CALIBRATION`)

| Método | Familia | Escenario DGP | FPR (α=0.05) | IC Wilson 95% | Ancho IC | Estado epistémico |
|---|---|---|---:|---|---:|---|
| `parametric_stationary_bootstrap` | A_marginal_break | `uniform_baseline` | 0.0633 (19/300) | [0.0409, 0.0968] | 0.0559 | `COMPATIBLE_WITH_NOMINAL` |
| `parametric_stationary_bootstrap` | B_temporal_dependence | `uniform_baseline` | 0.0600 (18/300) | [0.0383, 0.0928] | 0.0546 | `COMPATIBLE_WITH_NOMINAL` |
| `unrestricted_contest_permutation` | A_marginal_break | `uniform_baseline` | 0.0467 (14/300) | [0.0280, 0.0768] | 0.0488 | `COMPATIBLE_WITH_NOMINAL` |
| `unrestricted_contest_permutation` | B_temporal_dependence | `uniform_baseline` | 0.0433 (13/300) | [0.0255, 0.0727] | 0.0472 | `COMPATIBLE_WITH_NOMINAL` |
| `circular_block_bootstrap_famA` | A_marginal_break | `uniform_baseline` | 0.0167 (5/300) | [0.0071, 0.0384] | 0.0313 | `EVIDENCE_OF_CONSERVATISM` |
| `rademacher_block_wild_multiplier_famA` | A_marginal_break | `uniform_baseline` | 0.0700 (21/300) | [0.0462, 0.1046] | 0.0584 | `COMPATIBLE_WITH_NOMINAL` |
| `parametric_stationary_bootstrap` | A_marginal_break | `split_23_w2.00_23_w0.50` | 0.0633 (19/300) | [0.0409, 0.0968] | 0.0559 | `COMPATIBLE_WITH_NOMINAL` |
| `parametric_stationary_bootstrap` | B_temporal_dependence | `split_23_w2.00_23_w0.50` | 0.0600 (18/300) | [0.0383, 0.0928] | 0.0546 | `COMPATIBLE_WITH_NOMINAL` |
| `unrestricted_contest_permutation` | A_marginal_break | `split_23_w2.00_23_w0.50` | 0.0433 (13/300) | [0.0255, 0.0727] | 0.0472 | `COMPATIBLE_WITH_NOMINAL` |
| `unrestricted_contest_permutation` | B_temporal_dependence | `split_23_w2.00_23_w0.50` | 0.0567 (17/300) | [0.0357, 0.0889] | 0.0532 | `COMPATIBLE_WITH_NOMINAL` |
| `circular_block_bootstrap_famA` | A_marginal_break | `split_23_w2.00_23_w0.50` | 0.0300 (9/300) | [0.0159, 0.0560] | 0.0402 | `COMPATIBLE_WITH_NOMINAL` |
| `rademacher_block_wild_multiplier_famA` | A_marginal_break | `split_23_w2.00_23_w0.50` | 0.0500 (15/300) | [0.0305, 0.0808] | 0.0503 | `COMPATIBLE_WITH_NOMINAL` |
| `parametric_stationary_bootstrap` | A_marginal_break | `single_extreme_w8.00` | 0.0600 (18/300) | [0.0383, 0.0928] | 0.0546 | `COMPATIBLE_WITH_NOMINAL` |
| `parametric_stationary_bootstrap` | B_temporal_dependence | `single_extreme_w8.00` | 0.0600 (18/300) | [0.0383, 0.0928] | 0.0546 | `COMPATIBLE_WITH_NOMINAL` |
| `unrestricted_contest_permutation` | A_marginal_break | `single_extreme_w8.00` | 0.0400 (12/300) | [0.0230, 0.0686] | 0.0456 | `COMPATIBLE_WITH_NOMINAL` |
| `unrestricted_contest_permutation` | B_temporal_dependence | `single_extreme_w8.00` | 0.0733 (22/300) | [0.0489, 0.1085] | 0.0596 | `COMPATIBLE_WITH_NOMINAL` |
| `circular_block_bootstrap_famA` | A_marginal_break | `single_extreme_w8.00` | 0.0167 (5/300) | [0.0071, 0.0384] | 0.0313 | `EVIDENCE_OF_CONSERVATISM` |
| `rademacher_block_wild_multiplier_famA` | A_marginal_break | `single_extreme_w8.00` | 0.0533 (16/300) | [0.0331, 0.0849] | 0.0518 | `COMPATIBLE_WITH_NOMINAL` |
| `parametric_stationary_bootstrap` | A_marginal_break | `dep_stat_uniform_partial_refresh` | 0.4433 (133/300) | [0.3882, 0.4999] | 0.1117 | `EVIDENCE_OF_ANTI_CONSERVATISM` |
| `unrestricted_contest_permutation` | A_marginal_break | `dep_stat_uniform_partial_refresh` | 0.4367 (131/300) | [0.3817, 0.4932] | 0.1115 | `EVIDENCE_OF_ANTI_CONSERVATISM` |
| `circular_block_bootstrap_famA` | A_marginal_break | `dep_stat_uniform_partial_refresh` | 0.0133 (4/300) | [0.0052, 0.0338] | 0.0286 | `EVIDENCE_OF_CONSERVATISM` |
| `rademacher_block_wild_multiplier_famA` | A_marginal_break | `dep_stat_uniform_partial_refresh` | 0.0667 (20/300) | [0.0436, 0.1007] | 0.0572 | `COMPATIBLE_WITH_NOMINAL` |

#### B) Potencia bajo alternativa dependiente H1_B (`ALTERNATIVE_DETECTION_POWER`) y diagnóstico negativo CBB

| Método | Familia | Escenario DGP | Rol | Tasa (α=0.05) | IC Wilson 95% | Clasificación |
|---|---|---|---|---:|---|---|
| `parametric_stationary_bootstrap` | B_temporal_dependence | `dep_stat_uniform_partial_refresh` | `ALTERNATIVE_DETECTION_POWER` | 1.0000 (300/300) | [0.9874, 1.0000] | `ALTERNATIVE_POWER` |
| `unrestricted_contest_permutation` | B_temporal_dependence | `dep_stat_uniform_partial_refresh` | `ALTERNATIVE_DETECTION_POWER` | 1.0000 (300/300) | [0.9874, 1.0000] | `ALTERNATIVE_POWER` |
| `circular_block_bootstrap_uncentered_famB` | B_temporal_dependence | `uniform_baseline` | `STATIONARY_CONSISTENCY_DIAGNOSTIC` | 0.0000 (0/300) | [0.0000, 0.0126] | `DIAGNOSTIC_ONLY` |
| `circular_block_bootstrap_uncentered_famB` | B_temporal_dependence | `dep_stat_uniform_partial_refresh` | `STATIONARY_CONSISTENCY_DIAGNOSTIC` | 0.0000 (0/300) | [0.0000, 0.0126] | `DIAGNOSTIC_ONLY` |

## 4. Sensibilidad exploratoria del tamaño de bloque en Rademacher BWM ($b \in \{8, 16, 32, 64\}$, $M = 1500$, $B = 199$)

- **Estatus:** `EXPLORATORY_SENSITIVITY_STUDY` — Evaluación ampliada de Rademacher Block Wild Multiplier sobre Familia A (max D) para b in {8, 16, 32, 64} sobre los mismos M=1500 conjuntos sintéticos independientes por DGP y B=199 multiplicadores internos por tamaño de bloque (semilla base quini6-q2-null-robustness-v0.1.1).

| Escenario DGP | Clase | b | Bloques G | FPR (α=0.05) | IC Wilson 95% | Ancho IC | Estado epistémico |
|---|---|---:|---:|---:|---|---:|---|
| `uniform_baseline` | `iid_uniform` | 8 | 211 | 0.0447 (67/1500) | [0.0353, 0.0563] | 0.0210 | `COMPATIBLE_WITH_NOMINAL` |
| `uniform_baseline` | `iid_uniform` | 16 | 106 | 0.0520 (78/1500) | [0.0419, 0.0644] | 0.0226 | `COMPATIBLE_WITH_NOMINAL` |
| `uniform_baseline` | `iid_uniform` | 32 | 53 | 0.0600 (90/1500) | [0.0491, 0.0732] | 0.0241 | `COMPATIBLE_WITH_NOMINAL` |
| `uniform_baseline` | `iid_uniform` | 64 | 27 | 0.0780 (117/1500) | [0.0655, 0.0927] | 0.0272 | `EVIDENCE_OF_ANTI_CONSERVATISM` |
| `split_23_w2.00_23_w0.50` | `iid_stationary_nonuniform` | 8 | 211 | 0.0567 (85/1500) | [0.0461, 0.0695] | 0.0235 | `COMPATIBLE_WITH_NOMINAL` |
| `split_23_w2.00_23_w0.50` | `iid_stationary_nonuniform` | 16 | 106 | 0.0660 (99/1500) | [0.0545, 0.0797] | 0.0252 | `EVIDENCE_OF_ANTI_CONSERVATISM` |
| `split_23_w2.00_23_w0.50` | `iid_stationary_nonuniform` | 32 | 53 | 0.0767 (115/1500) | [0.0643, 0.0912] | 0.0270 | `EVIDENCE_OF_ANTI_CONSERVATISM` |
| `split_23_w2.00_23_w0.50` | `iid_stationary_nonuniform` | 64 | 27 | 0.0780 (117/1500) | [0.0655, 0.0927] | 0.0272 | `EVIDENCE_OF_ANTI_CONSERVATISM` |
| `single_extreme_w8.00` | `iid_stationary_nonuniform` | 8 | 211 | 0.0453 (68/1500) | [0.0359, 0.0571] | 0.0212 | `COMPATIBLE_WITH_NOMINAL` |
| `single_extreme_w8.00` | `iid_stationary_nonuniform` | 16 | 106 | 0.0527 (79/1500) | [0.0425, 0.0652] | 0.0227 | `COMPATIBLE_WITH_NOMINAL` |
| `single_extreme_w8.00` | `iid_stationary_nonuniform` | 32 | 53 | 0.0580 (87/1500) | [0.0473, 0.0710] | 0.0237 | `COMPATIBLE_WITH_NOMINAL` |
| `single_extreme_w8.00` | `iid_stationary_nonuniform` | 64 | 27 | 0.0793 (119/1500) | [0.0667, 0.0941] | 0.0274 | `EVIDENCE_OF_ANTI_CONSERVATISM` |
| `dep_stat_uniform_partial_refresh` | `stationary_serially_dependent` | 8 | 211 | 0.0733 (110/1500) | [0.0612, 0.0876] | 0.0264 | `EVIDENCE_OF_ANTI_CONSERVATISM` |
| `dep_stat_uniform_partial_refresh` | `stationary_serially_dependent` | 16 | 106 | 0.0640 (96/1500) | [0.0527, 0.0775] | 0.0248 | `EVIDENCE_OF_ANTI_CONSERVATISM` |
| `dep_stat_uniform_partial_refresh` | `stationary_serially_dependent` | 32 | 53 | 0.0633 (95/1500) | [0.0521, 0.0768] | 0.0247 | `EVIDENCE_OF_ANTI_CONSERVATISM` |
| `dep_stat_uniform_partial_refresh` | `stationary_serially_dependent` | 64 | 27 | 0.0773 (116/1500) | [0.0649, 0.0920] | 0.0271 | `EVIDENCE_OF_ANTI_CONSERVATISM` |
| `dep_stat_nonuniform_sticky_3x3` | `stationary_serially_dependent` | 8 | 211 | 0.1220 (183/1500) | [0.1064, 0.1395] | 0.0331 | `EVIDENCE_OF_ANTI_CONSERVATISM` |
| `dep_stat_nonuniform_sticky_3x3` | `stationary_serially_dependent` | 16 | 106 | 0.0940 (141/1500) | [0.0803, 0.1098] | 0.0296 | `EVIDENCE_OF_ANTI_CONSERVATISM` |
| `dep_stat_nonuniform_sticky_3x3` | `stationary_serially_dependent` | 32 | 53 | 0.0833 (125/1500) | [0.0704, 0.0984] | 0.0280 | `EVIDENCE_OF_ANTI_CONSERVATISM` |
| `dep_stat_nonuniform_sticky_3x3` | `stationary_serially_dependent` | 64 | 27 | 0.0820 (123/1500) | [0.0692, 0.0970] | 0.0278 | `EVIDENCE_OF_ANTI_CONSERVATISM` |

- Compromiso estructural en el tamaño de bloque b para estadísticos supremo CUSUM: bloques cortos (b=8) mantienen compatibilidad con 0.05 en los 3 escenarios IID (uniform_baseline:0.0447, split_23_w2.00_23_w0.50:0.0567, single_extreme_w8.00:0.0453) pero truncan la covarianza entre bloques bajo dependencia persistente; por el contrario, ampliar el bloque a b=64 (G=27 bloques en N=1683) linealiza el proceso wild entre pocos vértices, suprime excursiones intrabloque del supremo max D* y produce evidencia de anticonservadurismo en 5/5 escenarios (uniform_baseline:0.0780, split_23_w2.00_23_w0.50:0.0780, single_extreme_w8.00:0.0793, dep_stat_uniform_partial_refresh:0.0773, dep_stat_nonuniform_sticky_3x3:0.0820). En uniforme IID la tasa crece monótonamente con b (b8:0.0447 -> b16:0.0520 -> b32:0.0600 -> b64:0.0780).
- Falsación empírica de suficiencia uniforme al escalar a M=1500: a diferencia del piloto M=300 (donde el ancho IC ~0.055 ocultaba sesgos de ~1.5-2.0%), con M=1500 se detecta evidencia de anticonservadurismo en split_23 para b>=16 (b8:0.0567, b16:0.0660, b32:0.0767, b64:0.0780), en dep_stat_uniform_partial_refresh para todo b=8..64 (0.0633–0.0773) y en dep_stat_nonuniform_sticky_3x3 para todo b=8..64 (0.0820–0.1220). Ningún ancho no solapado b in {8,16,32,64} logra simultáneamente compatibilidad nominal en los 5 regímenes.
- *[Limitación exploratoria]* Estudio clasificado explícitamente como EXPLORATORY_SENSITIVITY_STUDY: con M=1500 y B=199, el error estándar binomial alrededor de 0.05 es ~0.0056 (ancho IC Wilson ~0.022–0.028), insuficiente para demostrar equivalencia estadística.
- *[Limitación exploratoria]* El tamaño interno B=199 introduce discretización exacta de p-valores en pasos de 1/200 (umbral <= 9 excedencias); una validación de diseño definitivo para Q2 v2.0.0 requerirá mayor B (p. ej. >= 999) y mayor M preregistrado.

## 5. Validación sintética del estimador Manly-Wallenius `fitManlyWalleniusWeightsFromSequence` ($N = 1.683$)

- **Fórmula:** `w_hat_j = -ln(1 - pi_tilde_j), donde pi_tilde_j = min(1 - 0.5/N, max(0.5/N, count_j / N)).`
- **Identificabilidad:** En el muestreador secuencial sin reemplazo de 6 bolillas, multiplicar todos los pesos por una constante c > 0 deja invariante la distribución exacta de sorteos; por ello solo se identifican las razones w_i / w_j (o el vector normalizado w / mean(w)).
- **¿MLE exacto finito?:** `false` — La fórmula w_hat_j = -ln(1 - pi_tilde_j) es la inversión asintótica clásica de Manly (1974), exacta cuando la extracción no cambia la urna efectiva (M -> inf) o bajo muestreo Poisson independiente, pero constituye una aproximación para k=6 en M=46 finito. En perfiles extremos (8:1), tanto la aproximación teórica de Manly como el estimador muestral sobre N=1.683 presentan un sesgo positivo de ~2–3% en la razón w_0 / w_45.

| Escenario | Categoría | Razón real $w_0/w_{45}$ | Media $\hat{w}_0/\hat{w}_{45}$ (DE) | Sesgo razón (%) | Sesgo máx. $w$ norm. (%) | Error máx. $\hat{\pi}$ vs $\pi_{\text{ex}}$ | Error Manly vs $\pi_{\text{ex}}$ |
|---|---|---:|---:|---:|---:|---:|---:|
| `uniform_baseline` | `uniform` | 1.0000 | 1.0104 (0.0979) | 1.04% | -0.58% | 0.00070 | 0.00000 |
| `single_ball_w2.00` | `moderate` | 2.0000 | 2.0292 (0.1757) | 1.46% | 0.98% | 0.00096 | 0.00181 |
| `three_balls_w3.00` | `moderate` | 3.0000 | 3.0390 (0.2444) | 1.30% | 1.14% | 0.00067 | 0.00341 |
| `split_23_w2.00_23_w0.50` | `broad_heterogeneity` | 4.0000 | 4.0660 (0.4390) | 1.65% | -2.40% | 0.00089 | 0.00055 |
| `single_extreme_w8.00` | `extreme` | 8.0000 | 8.2360 (0.6606) | 2.95% | 1.96% | 0.00069 | 0.00759 |
| `linear_gradient_w0.25_to_4.00` | `extreme` | 0.0625 | 0.0619 (0.0125) | -0.99% | -1.98% | 0.00099 | 0.00129 |

- *[No universalidad del bootstrap paramétrico]* NO es válido bajo dependencia serial entre concursos (destruye la estructura de correlación temporal; FPR=0.4433 en Familia A bajo dep_stat_uniform_partial_refresh).
- *[No universalidad del bootstrap paramétrico]* NO es válido si la co-ocurrencia dentro de cada sorteo viola la estructura condicional del muestreo secuencial ponderado de Wallenius (ej. agrupamiento o exclusión por pares arbitraria).
- *[No universalidad del bootstrap paramétrico]* Con muestras finitas pequeñas o bolillas extremadamente raras (pi_j << 6/46), el acotamiento [0.5/N, 1-0.5/N] y la no linealidad de -ln(1-pi) introducen varianza y sesgo de razón.

## 6. Alcance sobre Holm-Bonferroni global (8 contrastes) y propuesta futura

- **Limitación global:** El estudio de calibración de métodos alternativos evalúa contrastes individuales (univariados por serie y familia). Ningún resultado de esta auditoría ni el piloto M=300 ni la sensibilidad Rademacher b={8,16,32,64} demuestran ni garantizan control del error familiar global (FWER <= 0.05) bajo el procedimiento Holm-Bonferroni de 8 contrastes simultáneos.
- **Simulación conjunta requerida antes de Q2 v2.0.0:**
  - *DGP conjunto:* Generar conjuntamente los 4 flujos de modalidad por concurso (Tradicional, La Segunda, Revancha, Siempre Sale) sobre N=1.683 concursos.
  - *DGP conjunto:* Incluir escenarios nulos con dependencia inter-serie simultánea en el mismo concurso (ej. covariación compartida de máquina/sorteo o bloques comunes entre las 4 modalidades), además de marginales estacionarias no uniformes y dependencia serial intra-serie.
  - *DGP conjunto:* Incluir escenarios alternativos con quiebres marginales reales (abruptos y graduales) en una o múltiples series para medir potencia global después de Holm-Bonferroni.
  - *Calibración simultánea:* Si se emplea Block Wild Multiplier Rademacher en Familia A, compartir el mismo vector de signos aleatorios xi_g por bloque temporal entre las 4 modalidades en cada réplica bootstrap para preservar la estructura de dependencia contemporánea entre series al calcular los 4 p-valores.
  - *Calibración simultánea:* Si se emplea permutación condicional en Familia B (cuando proceda), aplicar la misma permutación temporal pi del índice de concurso t=0..N-1 simultáneamente a las 4 modalidades (sujeto al supuesto de intercambiabilidad conjunta de vectores de 4 sorteos).
  - *Calibración simultánea:* Aplicar el ajuste global Holm-Bonferroni sobre los 8 p-valores conjuntos (4 de Familia A + 4 de Familia B) dentro de cada simulación externa y registrar I(min_c p_Holm,c <= 0.05).
  - *Criterio de aceptación:* Demostrar empíricamente con M preregistrado de alta precisión (p. ej. M >= 5.000 conjuntos conjuntos y B >= 999) que el FWER global conjunto <= 0.05 (dentro de margen de equivalencia preregistrado) bajo todos los escenarios nulos conjuntos.
  - *Criterio de aceptación:* Verificar potencia conjunta >= objetivo de diseño preregistrado (p. ej. criterio conjuntivo equivalente al de v1.0.3) antes de tocar la serie histórica real.

## 7. Clasificación epistémica final de conclusiones

### 7.1 Conclusiones demostradas
- 1. Separación estricta de hipótesis entre Familia A y Familia B: Bajo dependencia serial estacionaria (marginales constantes pi_j(t) == pi_j), los rechazos de Familia A son falsos positivos frente a H0_A (FPR=0.4376 en dep_stat_uniform_partial_refresh y 0.9694 en dep_stat_nonuniform_sticky_3x3 contra referencia uniforme a alpha=0.05), mientras que en Familia B representan potencia de detección bajo H1_B (tasa de detección=1.0000 y 1.0000).
- 2. Descalibración de Familia A bajo H0_IID-stat(w) explicada por la matriz de covarianza exacta 46x46 (Opción B): Aunque tr(Sigma) siempre disminuye frente al uniforme bajo no uniformidad (razón de traza <= 1), en split_23_w2.00_23_w0.50 (traza=0.9501, razón espectral sum(lambda_k^2)/(45*lambda_unif^2)=1.1499, lambda_1/lambda_unif=1.4573) y linear_gradient (razón espectral=1.1147) existe evidencia estadística de anticonservadurismo (2/8 perfiles a alpha=0.05: FPR=0.0616 y 0.0590), mientras single_extreme_w8.00 (razón espectral=0.9249 < 1) muestra evidencia de conservadurismo (1/8: FPR=0.0202).
- 3. Descalibración de Familia B bajo H0_B con no uniformidad IID fija (9 escenarios nulos exclusivamente): Calculando FPR estrictamente sobre los 9 escenarios independientes (1 uniforme + 8 no uniformes IID), 5/8 perfiles no uniformes muestran evidencia de anticonservadurismo a alpha=0.05 frente a la referencia uniforme (hasta FPR=0.1316 en linear_gradient y 0.1106 en split_23), debido a asimetría discreta finita en bolillas raras y alteración de correlaciones cruzadas.
- 4. Falla demostrada de permutación irrestricta y bootstrap paramétrico bajo estacionariedad no intercambiable en Familia A: En el piloto M=300, ambos métodos alcanzan FPR=0.4367 y 0.4433 respectivamente bajo dep_stat_uniform_partial_refresh (evidencia contundente de anticonservadurismo), confirmando que la estacionariedad no implica intercambiabilidad.
- 5. Conservadurismo sistemático del Circular Block Bootstrap sobre max D: El CBB (b=16) muestra evidencia de conservadurismo en 3/4 escenarios piloto (FPR=0.0133–0.0167) porque el remuestreo de bloques con reemplazo sobredispersiona los extremos de CUSUM.
- 6. Propiedades de la aproximación Manly-Wallenius fitManlyWalleniusWeightsFromSequence (N=1.683, R=500): Las razones de peso se recuperan dentro de ~1.5% en perfiles moderados (1.30% en three_balls_w3.00), pero exhiben sesgo sistemático de +2.95% en single_extreme_w8.00 porque -ln(1-pi_j) es una aproximación asintótica de Manly (1974), no el MLE exacto para M=46, k=6.
- 7. Preservación intacta de Q2 v1.0.3 y v0.1.0: Todos los artefactos confirmatorios históricos Q2 v1.0.3 y el estudio v0.1.0 permanecen inalterados (verificados por SHA-256).

### 7.2 Conclusiones exploratorias
- 1. Sensibilidad de tamaño de bloque en Rademacher Block Wild Multiplier (M=1500, B=199, b={8,16,32,64}): Ningún ancho de bloque demostró equivalencia estadística al nivel nominal, y la precisión de M=1500 genera intervalos Wilson de ancho ~0.020–0.032.
- 2. Degradación en bloques grandes (b=64, G=27 bloques): Con b=64 se observó evidencia de anticonservadurismo en 5/5 escenarios (uniform_baseline:0.078, split_23_w2.00_23_w0.50:0.078, single_extreme_w8.00:0.079, dep_stat_uniform_partial_refresh:0.077, dep_stat_nonuniform_sticky_3x3:0.082) porque discretizar los multiplicadores en solo 27 nodos linealiza el proceso puente y suprime excursiones intrabloque del supremo max D*, reduciendo los cuantiles de referencia.
- 3. Sensibilidad bajo persistencia fuerte homogénea por sorteo completo (dep_stat_nonuniform_sticky_3x3): En este mecanismo de renovación pegajosa (q=0.25 en bloque completo), Rademacher BWM mostró evidencia de anticonservadurismo en 4/4 tamaños de bloque (b8:0.122, b16:0.094, b32:0.083, b64:0.082) — en contraste con dep_stat_uniform_partial_refresh (b8:0.073, b16:0.064, b32:0.063, b64:0.077). A b=16 los resultados en los otros 4 escenarios fueron uniform_baseline:0.052 (COMPATIBLE_WITH_NOMINAL), split_23_w2.00_23_w0.50:0.066 (EVIDENCE_OF_ANTI_CONSERVATISM), single_extreme_w8.00:0.053 (COMPATIBLE_WITH_NOMINAL), dep_stat_uniform_partial_refresh:0.064 (EVIDENCE_OF_ANTI_CONSERVATISM).
- 4. Piloto multi-método v0.1.0 (M=300, B=199): Los resultados compatibles con alpha=0.05 bajo IID para permutación, bootstrap paramétrico y Rademacher b=16 tienen anchos de IC Wilson de ~0.045–0.060 y deben interpretarse únicamente como diagnóstico piloto exploratorio.

### 7.3 Cuestiones todavía no resueltas
- 1. Control global conjunto de 8 contrastes bajo Holm-Bonferroni: Ninguna calibración de contraste individual aquí evaluada ha sido probada en una simulación conjunta de las 4 series simultáneas (Tradicional, La Segunda, Revancha, Siempre Sale) preservando eventual dependencia inter-serie en el mismo concurso.
- 2. Equivalencia formal de tamaño bajo dependencia serial no uniforme fuerte: Como demostró dep_stat_nonuniform_sticky_3x3 en b=8..64, el ancho óptimo o posibles variantes (ej. multiplicadores dependientes suaves / moving block wild bootstrap con solapamiento o Studentización HAC) requieren investigación antes de adoptar un esquema definitivo en Q2 v2.0.0.
- 3. Preregistro de márgenes de equivalencia y tamaño muestral sintético: Evaluar formalmente equivalencia (p. ej. TOST dentro de un margen preregistrado delta alrededor de alpha=0.05) exige definir a priori dicho margen y aumentar M para alcanzar potencia de equivalencia adecuada.
- 4. Poder discriminatorio (potencia) bajo H1_A (quiebres abruptos y graduales) con calibración Rademacher BWM vs permutación condicional: Esta auditoría evaluó tamaño nulo (H0_A) y detección en Familia B (H1_B); falta preregistrar y cuantificar la pérdida o ganancia de potencia en Familia A frente a cambios estructurales reales.
- 5. Dependencia serial no lineal sin correlación en retardos 1..10 ni dependencia en retardos >= 11: Ni Familia B (max |Z| en retardos 1..10) ni la calibración basada en bloques cortos cubren dependencia de memoria larga o estructura puramente no lineal.

## 8. Registro SHA-256 de artefactos preservados

| Archivo | Rol | SHA-256 |
|---|---|---|
| `research/quini6/q2-null-robustness/q2-null-robustness-report.json` | `immutable_v010_audit` | `ab568f174b1162837957b4b35ea2eae474181f8463522c45dcf4511c8cec00be` |
| `research/quini6/q2-null-robustness/Q2-NULL-ROBUSTNESS-REPORT.md` | `immutable_v010_audit` | `f9d644608389591f94b27e756d13e3a2970e7dc94de3a20c4fe6562a53480a5b` |
| `research/quini6/manifest.json` | `immutable_q0_input` | `cc2eeb7460f088c5df725525fd94554f1a7c981cde830c650fafb1d07e5ad676` |
| `research/quini6/normalized/quini6-draws.json` | `immutable_q0_input` | `87d7e2d2d34df8fed4acaa004971e544654d5796489f8ca5d202110aaf5359db` |
| `research/quini6/audit/q0-audit-report.json` | `immutable_q0_input` | `04870c87ae4d9f0db0e14e3b7c60934cc398c517cda335c3b7d9735038804cd7` |
| `research/quini6/q2/q2-report.json` | `immutable_q2_confirmatory` | `e516ebf0eaeee82117afd90a4b8d4c81fadfccd974ed29822aa8ab03c03ca1a2` |
| `research/quini6/q2/Q2-REPORT.md` | `immutable_q2_confirmatory` | `8890ab73b8df603c13b61406950466dc4b0859f02f424d98205faf0a048ef232` |
