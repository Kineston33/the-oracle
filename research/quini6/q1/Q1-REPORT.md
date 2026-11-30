# Auditoría Estadística Quini 6 — Fase Q1 (Modelo Nulo y Monte Carlo)

- **Veredicto Q1:** `COMPATIBLE_CON_H0`
- **Esquema Q1:** `quini6-q1-v0.1.0` | **Dataset base Q0:** `quini6-q0-v1.1.0`
- **Generado:** `2026-11-30T18:53:10.643Z`
- **predictionGenerated:** `false`
- **numberRecommendationsGenerated:** `false`
- **Aviso científico:** Auditoría estadística bajo hipótesis nula uniforme sin reemplazo C(46,6)=9.366.819. No genera predicciones, rankings caliente/frío ni combinaciones recomendadas.

> **Interpretación del veredicto (`COMPATIBLE_CON_H0`):** Ninguna de las cinco familias primarias (F1 Pearson X², F1 máx|z|, F2 dispersión de pares, F2 máx|z| de pares, F4 intersección temporal) mostró desviación significativa tras calibración Monte Carlo (5000 réplicas por modalidad) y corrección de Holm-Bonferroni (alpha=0.05). Esto indica compatibilidad empírica con H0 y NO constituye prueba absoluta de aleatoriedad física.

---

## 1. Trazabilidad de Entradas y Garantía de Integridad

- **Dataset normalizado Q0:** `research/quini6/normalized/quini6-draws.json`
  - **SHA-256 dataset normalizado:** `87d7e2d2d34df8fed4acaa004971e544654d5796489f8ca5d202110aaf5359db`
- **Manifiesto Q0:** `research/quini6/manifest.json` (SHA-256: `cc2eeb7460f088c5df725525fd94554f1a7c981cde830c650fafb1d07e5ad676`)
- **CSV bruto original (referencia separada):** `research/quini6/raw/quini6.csv`
  - **SHA-256 CSV según manifiesto:** `d8fd4dd5cbb5a12f0f541f21f1e4a6a51d2a38e3d172bf28084ac0ed122034be`
  - **SHA-256 CSV observado en disco:** `d8fd4dd5cbb5a12f0f541f21f1e4a6a51d2a38e3d172bf28084ac0ed122034be` (verificado)
- **Cobertura histórica:** **1,683** concursos (`#1748` – `#3430`, `2010-07-11` a `2026-11-29`).
- **Modalidades analizadas por separado:** `tradicional`, `la_segunda`, `revancha`, `siempre_sale`.
- **Modalidades derivadas excluidas:** `pozo_extra`, `premio_extra`.
- **Conservación exacta de extremos `00` y `45`:** `00` = {tradicional:237, la_segunda:225, revancha:213, siempre_sale:226}; `45` = {tradicional:220, la_segunda:221, revancha:221, siempre_sale:231}.

---

## 2. Modelo Nulo Matemático Exacto ($H_0$)

Bajo $H_0$, cada extracción modal sortea **6 bolillas distintas sin reemplazo** uniformemente sobre $\{0, 1, \dots, 45\}$ ($M = 46$):

- **Espacio muestral:** $C(46, 6) = 9,366,819$ (probabilidad de 6 aciertos con apuesta simple: $1 / 9,366,819 \approx 1.0676e-7$).
- **Inclusión individual ($p_1 = 6/46 = 3/23$):** 0.130435 -> para $N=1683$, $E = 219.52$, $\text{DE} = 13.8162$.
- **Inclusión conjunta de un par ($p_{\text{par}} = 1/69$, 1,035 pares):** 0.014493 -> para $N=1683$, $E = 24.39$, $\text{DE} = 4.9028$.
- **Inclusión conjunta de un trío ($p_{\text{trío}} = 1/759$, 15,180 tríos):** 0.001318 -> para $N=1683$, $E = 2.22$, $\text{DE} = 1.4881$.
- **Intersección esperada entre sorteos consecutivos:** $36/46 = 0.7826$ bolillas (suma esperada en 1682 transiciones: 1316.35 $\pm$ 31.90).
- **Suma esperada de las 6 bolillas:** 135 ($\text{Var} = 940$, $\text{DE} = 30.6594$).

---

## 3. Motor de Simulación Monte Carlo

- **PRNG:** `xoshiro128**` (`xoshiro128**-splitmix32-sha256-v1`)
- **Semilla raíz:** `quini6-q1-v0.1.0` (derivación independiente por modalidad `${seed}:${modalidad}` vía SHA-256 + SplitMix32)
- **Algoritmo de muestreo:** `partial-fisher-yates-without-replacement-lemire-rejection-v1` (Fisher-Yates parcial sin reemplazo + rechazo sin sesgo de módulo, sin `Math.random()`)
- **Réplicas por modalidad:** **5,000** (fórmula plus-one $p_{\text{MC}} = (1 + B)/(R + 1)$, error estándar binomial e IC 95% de Wilson)
- **Peticiones HTTP externas durante ejecución:** `0`

---

## 4. Pruebas Primarias y Corrección de Holm-Bonferroni ($\alpha = 0.05$)

Cada familia primaria aplica calibración Monte Carlo sin reemplazo (incluyendo calibración max-stat sobre 46 bolillas y 1.035 pares) y ajuste **Holm-Bonferroni** entre las **4 modalidades** ($m = 4$):

| Familia primaria | Modalidad | Estadístico obs. | Excedencias ($B$) | $p_{\text{MC}}$ | $\text{EE}_{\text{MC}}$ | IC 95% (Wilson) | $p_{\text{Holm}}$ | Signif. |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| F1_pearson_x2 | `tradicional` | 45.2323 | 1266/5000 | 0.2533 | 0.0062 | [0.2415, 0.2656] | 0.7600 | NO |
| F1_pearson_x2 | `la_segunda` | 47.0180 | 944/5000 | 0.1890 | 0.0055 | [0.1784, 0.2000] | 0.7558 | NO |
| F1_pearson_x2 | `revancha` | 44.0024 | 1525/5000 | 0.3051 | 0.0065 | [0.2925, 0.3180] | 0.7600 | NO |
| F1_pearson_x2 | `siempre_sale` | 39.2830 | 2563/5000 | 0.5127 | 0.0071 | [0.4988, 0.5265] | 0.7600 | NO |
| F1_max_abs_z | `tradicional` | 3.1500 | 362/5000 | 0.0726 | 0.0037 | [0.0657, 0.0801] | 0.2903 | NO |
| F1_max_abs_z | `la_segunda` | 2.5710 | 1858/5000 | 0.3717 | 0.0068 | [0.3584, 0.3852] | 1.0000 | NO |
| F1_max_abs_z | `revancha` | 2.4263 | 2524/5000 | 0.5049 | 0.0071 | [0.4910, 0.5187] | 1.0000 | NO |
| F1_max_abs_z | `siempre_sale` | 2.4231 | 2714/5000 | 0.5429 | 0.0070 | [0.5291, 0.5567] | 1.0000 | NO |
| F2_pair_dispersion | `tradicional` | 1093.4439 | 465/5000 | 0.0932 | 0.0041 | [0.0854, 0.1016] | 0.3727 | NO |
| F2_pair_dispersion | `la_segunda` | 1031.7825 | 1978/5000 | 0.3957 | 0.0069 | [0.3823, 0.4093] | 1.0000 | NO |
| F2_pair_dispersion | `revancha` | 1009.3975 | 2844/5000 | 0.5689 | 0.0070 | [0.5551, 0.5826] | 1.0000 | NO |
| F2_pair_dispersion | `siempre_sale` | 991.1943 | 3467/5000 | 0.6935 | 0.0065 | [0.6805, 0.7061] | 1.0000 | NO |
| F2_max_abs_z | `tradicional` | 4.2034 | 488/5000 | 0.0978 | 0.0042 | [0.0899, 0.1063] | 0.2933 | NO |
| F2_max_abs_z | `la_segunda` | 3.1836 | 4484/5000 | 0.8968 | 0.0043 | [0.8881, 0.9049] | 1.0000 | NO |
| F2_max_abs_z | `revancha` | 4.4074 | 255/5000 | 0.0512 | 0.0031 | [0.0454, 0.0576] | 0.2048 | NO |
| F2_max_abs_z | `siempre_sale` | 3.5915 | 2606/5000 | 0.5213 | 0.0071 | [0.5074, 0.5351] | 1.0000 | NO |
| F4_temporal_intersection_sum | `tradicional` | 1282.0000 | 1430/5000 | 0.2861 | 0.0064 | [0.2738, 0.2988] | 1.0000 | NO |
| F4_temporal_intersection_sum | `la_segunda` | 1316.0000 | 5000/5000 | 1.0000 | 0.000e+0 | [0.9992, 1.0000] | 1.0000 | NO |
| F4_temporal_intersection_sum | `revancha` | 1336.0000 | 2685/5000 | 0.5371 | 0.0071 | [0.5232, 0.5509] | 1.0000 | NO |
| F4_temporal_intersection_sum | `siempre_sale` | 1299.0000 | 3021/5000 | 0.6043 | 0.0069 | [0.5907, 0.6177] | 1.0000 | NO |

---

## 5. Pruebas Secundarias Exploratorias F3 (Control FDR Benjamini-Hochberg, $q = 0.05$)

Total de pruebas exploratorias sobre forma de las extracciones: **32** (4 modalidades × 4 métricas × 2 aspectos). Significativas tras BH-FDR ($q \le 0.05$): **0**. **Etiqueta obligatoria:** análisis estrictamente **exploratorios**, no confirmatorios.

| Test exploratorio | Modalidad | Aspecto | Valor obs. | $p_{\text{MC}}$ | $\text{EE}_{\text{MC}}$ | IC 95% | $q_{\text{BH}}$ | FDR $\le 0.05$ |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `tradicional.sum.mean` | `tradicional` | mean_two_sided | 133.7077 | 0.0776 | 0.0038 | [0.0705, 0.0853] | 0.4879 | NO |
| `tradicional.sum.distribution_chi2` | `tradicional` | distribution_chi2 | 5.5434 | 0.6029 | 0.0069 | [0.5892, 0.6164] | 0.8953 | NO |
| `tradicional.even_count.mean` | `tradicional` | mean_two_sided | 2.9958 | 0.8894 | 0.0044 | [0.8804, 0.8978] | 0.9487 | NO |
| `tradicional.even_count.distribution_chi2` | `tradicional` | distribution_chi2 | 4.8470 | 0.3029 | 0.0065 | [0.2904, 0.3158] | 0.8078 | NO |
| `tradicional.range.mean` | `tradicional` | mean_two_sided | 34.0469 | 0.0064 | 0.0011 | [0.0045, 0.0090] | 0.1472 | NO |
| `tradicional.range.distribution_chi2` | `tradicional` | distribution_chi2 | 10.4252 | 0.1134 | 0.0045 | [0.1049, 0.1225] | 0.4879 | NO |
| `tradicional.consecutive_pairs.mean` | `tradicional` | mean_two_sided | 0.6162 | 0.0422 | 0.0028 | [0.0370, 0.0481] | 0.4500 | NO |
| `tradicional.consecutive_pairs.distribution_chi2` | `tradicional` | distribution_chi2 | 4.8787 | 0.1824 | 0.0055 | [0.1719, 0.1933] | 0.6296 | NO |
| `la_segunda.sum.mean` | `la_segunda` | mean_two_sided | 135.2888 | 0.6995 | 0.0065 | [0.6866, 0.7120] | 0.8953 | NO |
| `la_segunda.sum.distribution_chi2` | `la_segunda` | distribution_chi2 | 11.3701 | 0.1220 | 0.0046 | [0.1132, 0.1313] | 0.4879 | NO |
| `la_segunda.even_count.mean` | `la_segunda` | mean_two_sided | 3.0214 | 0.4513 | 0.0070 | [0.4376, 0.4651] | 0.8953 | NO |
| `la_segunda.even_count.distribution_chi2` | `la_segunda` | distribution_chi2 | 2.7371 | 0.6019 | 0.0069 | [0.5882, 0.6154] | 0.8953 | NO |
| `la_segunda.range.mean` | `la_segunda` | mean_two_sided | 33.4421 | 0.4429 | 0.0070 | [0.4292, 0.4567] | 0.8953 | NO |
| `la_segunda.range.distribution_chi2` | `la_segunda` | distribution_chi2 | 3.9662 | 0.6789 | 0.0066 | [0.6658, 0.6917] | 0.8953 | NO |
| `la_segunda.consecutive_pairs.mean` | `la_segunda` | mean_two_sided | 0.6976 | 0.0092 | 0.0013 | [0.0069, 0.0122] | 0.1472 | NO |
| `la_segunda.consecutive_pairs.distribution_chi2` | `la_segunda` | distribution_chi2 | 7.4028 | 0.0592 | 0.0033 | [0.0530, 0.0661] | 0.4735 | NO |
| `revancha.sum.mean` | `revancha` | mean_two_sided | 134.8176 | 0.8052 | 0.0056 | [0.7940, 0.8160] | 0.9487 | NO |
| `revancha.sum.distribution_chi2` | `revancha` | distribution_chi2 | 9.9073 | 0.1968 | 0.0056 | [0.1860, 0.2080] | 0.6296 | NO |
| `revancha.even_count.mean` | `revancha` | mean_two_sided | 2.9947 | 0.8532 | 0.0050 | [0.8432, 0.8628] | 0.9487 | NO |
| `revancha.even_count.distribution_chi2` | `revancha` | distribution_chi2 | 3.5763 | 0.4561 | 0.0070 | [0.4423, 0.4699] | 0.8953 | NO |
| `revancha.range.mean` | `revancha` | mean_two_sided | 33.6774 | 0.5275 | 0.0071 | [0.5136, 0.5413] | 0.8953 | NO |
| `revancha.range.distribution_chi2` | `revancha` | distribution_chi2 | 4.3332 | 0.6363 | 0.0068 | [0.6228, 0.6495] | 0.8953 | NO |
| `revancha.consecutive_pairs.mean` | `revancha` | mean_two_sided | 0.6601 | 0.6573 | 0.0067 | [0.6440, 0.6703] | 0.8953 | NO |
| `revancha.consecutive_pairs.distribution_chi2` | `revancha` | distribution_chi2 | 0.5095 | 0.9236 | 0.0038 | [0.9159, 0.9307] | 0.9504 | NO |
| `siempre_sale.sum.mean` | `siempre_sale` | mean_two_sided | 134.2864 | 0.3375 | 0.0067 | [0.3246, 0.3508] | 0.8308 | NO |
| `siempre_sale.sum.distribution_chi2` | `siempre_sale` | distribution_chi2 | 3.6632 | 0.8060 | 0.0056 | [0.7948, 0.8168] | 0.9487 | NO |
| `siempre_sale.even_count.mean` | `siempre_sale` | mean_two_sided | 3.0303 | 0.2791 | 0.0063 | [0.2669, 0.2917] | 0.8078 | NO |
| `siempre_sale.even_count.distribution_chi2` | `siempre_sale` | distribution_chi2 | 7.5710 | 0.1080 | 0.0044 | [0.0997, 0.1169] | 0.4879 | NO |
| `siempre_sale.range.mean` | `siempre_sale` | mean_two_sided | 33.5419 | 0.8634 | 0.0049 | [0.8536, 0.8727] | 0.9487 | NO |
| `siempre_sale.range.distribution_chi2` | `siempre_sale` | distribution_chi2 | 4.9162 | 0.5663 | 0.0070 | [0.5525, 0.5800] | 0.8953 | NO |
| `siempre_sale.consecutive_pairs.mean` | `siempre_sale` | mean_two_sided | 0.6536 | 0.9504 | 0.0031 | [0.9440, 0.9561] | 0.9504 | NO |
| `siempre_sale.consecutive_pairs.distribution_chi2` | `siempre_sale` | distribution_chi2 | 1.8795 | 0.6095 | 0.0069 | [0.5959, 0.6229] | 0.8953 | NO |

---

## 6. Detalle por Modalidad (F1–F5)

### 6.1 Tradicional (`tradicional`, $N=1683$)

- **PRNG:** semilla `quini6-q1-v0.1.0:tradicional` | uint32 generados: `50,490,000` | reintentos anti-sesgo de módulo: `0`
- **F1 Frecuencia marginal:** Pearson $X^2 = 45.232$ ($E_{H_0}[X^2] = 40$, $p_{\text{MC}} = 0.2533$) | $\max|z| = 3.1500$ (bolilla `30`, $p_{\text{MC}} = 0.0726$).
  - Mayor $|z|$ observado (meramente descriptivo): `30`: 176 (z=-3.15); `35`: 191 (z=-2.06); `31`: 247 (z=1.99); `11`: 194 (z=-1.85); `34`: 196 (z=-1.70); `10`: 242 (z=1.63).
- **F2 Coocurrencia de 1.035 pares:** dispersión global $= 1093.44$ ($p_{\text{MC}} = 0.0932$) | $\max|z| = 4.2034$ (par `08-21`, $p_{\text{MC}} = 0.0978$).
  - Top 5 pares más frecuentes (descriptivo, NO predictivo; $E=24.39$): `08-21` (45), `17-43` (44), `07-25` (39), `16-31` (39), `00-41` (38).
- **F3 Forma de las extracciones (exploratorio):**
  - Suma de las 6 bolillas: media obs. $= 133.7077$ (teórica $= 135.0000$, $p_{\text{MC,media}} = 0.0776$) | DE obs. $= 31.0564$ | $\chi^2_{\text{bins}} = 5.543$ ($p_{\text{MC,dist}} = 0.6029$).
  - Cantidad de números pares (00..44): media obs. $= 2.9958$ (teórica $= 3.0000$, $p_{\text{MC,media}} = 0.8894$) | DE obs. $= 1.1767$ | $\chi^2_{\text{bins}} = 4.847$ ($p_{\text{MC,dist}} = 0.3029$).
  - Rango (máximo - mínimo): media obs. $= 34.0469$ (teórica $= 33.5714$, $p_{\text{MC,media}} = 0.0064$) | DE obs. $= 6.8436$ | $\chi^2_{\text{bins}} = 10.425$ ($p_{\text{MC,dist}} = 0.1134$).
  - Pares de números consecutivos dentro del sorteo: media obs. $= 0.6162$ (teórica $= 0.6522$, $p_{\text{MC,media}} = 0.0422$) | DE obs. $= 0.7084$ | $\chi^2_{\text{bins}} = 4.879$ ($p_{\text{MC,dist}} = 0.1824$).
- **F4 Dependencia temporal:** intersecciones consecutivas observadas $= 1282$ en 1682 transiciones (esperada $= 1316.35 \pm 31.90$, media obs. $= 0.7622$ vs teórica $= 0.7826$, $p_{\text{MC,bilateral}} = 0.2861$).
- **F5 Tríos (15.180 tríos, puramente descriptivo — `individualHypothesisTestsRun = 0`):** media obs. $= 2.2174$ ($E=2.2174$), mín $= 0$, máx $= 9$. Histograma: 0×:1674, 1×:3679, 2×:3998, 3×:3040, 4×:1645, 5×:735, 6×:290, 7×:86, 8×:29, 9×:4.

### 6.2 La Segunda (`la_segunda`, $N=1683$)

- **PRNG:** semilla `quini6-q1-v0.1.0:la_segunda` | uint32 generados: `50,490,000` | reintentos anti-sesgo de módulo: `0`
- **F1 Frecuencia marginal:** Pearson $X^2 = 47.018$ ($E_{H_0}[X^2] = 40$, $p_{\text{MC}} = 0.1890$) | $\max|z| = 2.5710$ (bolilla `07`, $p_{\text{MC}} = 0.3717$).
  - Mayor $|z|$ observado (meramente descriptivo): `07`: 184 (z=-2.57); `14`: 185 (z=-2.50); `29`: 188 (z=-2.28); `42`: 250 (z=2.21); `32`: 195 (z=-1.77); `20`: 241 (z=1.55).
- **F2 Coocurrencia de 1.035 pares:** dispersión global $= 1031.78$ ($p_{\text{MC}} = 0.3957$) | $\max|z| = 3.1836$ (par `22-31`, $p_{\text{MC}} = 0.8968$).
  - Top 5 pares más frecuentes (descriptivo, NO predictivo; $E=24.39$): `22-31` (40), `27-28` (40), `04-06` (39), `02-20` (38), `05-22` (38).
- **F3 Forma de las extracciones (exploratorio):**
  - Suma de las 6 bolillas: media obs. $= 135.2888$ (teórica $= 135.0000$, $p_{\text{MC,media}} = 0.6995$) | DE obs. $= 32.0225$ | $\chi^2_{\text{bins}} = 11.370$ ($p_{\text{MC,dist}} = 0.1220$).
  - Cantidad de números pares (00..44): media obs. $= 3.0214$ (teórica $= 3.0000$, $p_{\text{MC,media}} = 0.4513$) | DE obs. $= 1.1661$ | $\chi^2_{\text{bins}} = 2.737$ ($p_{\text{MC,dist}} = 0.6019$).
  - Rango (máximo - mínimo): media obs. $= 33.4421$ (teórica $= 33.5714$, $p_{\text{MC,media}} = 0.4429$) | DE obs. $= 6.9743$ | $\chi^2_{\text{bins}} = 3.966$ ($p_{\text{MC,dist}} = 0.6789$).
  - Pares de números consecutivos dentro del sorteo: media obs. $= 0.6976$ (teórica $= 0.6522$, $p_{\text{MC,media}} = 0.0092$) | DE obs. $= 0.7424$ | $\chi^2_{\text{bins}} = 7.403$ ($p_{\text{MC,dist}} = 0.0592$).
- **F4 Dependencia temporal:** intersecciones consecutivas observadas $= 1316$ en 1682 transiciones (esperada $= 1316.35 \pm 31.90$, media obs. $= 0.7824$ vs teórica $= 0.7826$, $p_{\text{MC,bilateral}} = 1.0000$).
- **F5 Tríos (15.180 tríos, puramente descriptivo — `individualHypothesisTestsRun = 0`):** media obs. $= 2.2174$ ($E=2.2174$), mín $= 0$, máx $= 11$. Histograma: 0×:1700, 1×:3586, 2×:4091, 3×:3026, 4×:1623, 5×:769, 6×:274, 7×:70, 8×:30, 9×:8, 10×:2, 11×:1.

### 6.3 Revancha (`revancha`, $N=1683$)

- **PRNG:** semilla `quini6-q1-v0.1.0:revancha` | uint32 generados: `50,490,001` | reintentos anti-sesgo de módulo: `1`
- **F1 Frecuencia marginal:** Pearson $X^2 = 44.002$ ($E_{H_0}[X^2] = 40$, $p_{\text{MC}} = 0.3051$) | $\max|z| = 2.4263$ (bolilla `30`, $p_{\text{MC}} = 0.5049$).
  - Mayor $|z|$ observado (meramente descriptivo): `30`: 186 (z=-2.43); `37`: 251 (z=2.28); `01`: 245 (z=1.84); `05`: 195 (z=-1.77); `02`: 244 (z=1.77); `13`: 196 (z=-1.70).
- **F2 Coocurrencia de 1.035 pares:** dispersión global $= 1009.40$ ($p_{\text{MC}} = 0.5689$) | $\max|z| = 4.4074$ (par `08-43`, $p_{\text{MC}} = 0.0512$).
  - Top 5 pares más frecuentes (descriptivo, NO predictivo; $E=24.39$): `08-43` (46), `35-43` (43), `01-08` (39), `02-36` (38), `11-14` (38).
- **F3 Forma de las extracciones (exploratorio):**
  - Suma de las 6 bolillas: media obs. $= 134.8176$ (teórica $= 135.0000$, $p_{\text{MC,media}} = 0.8052$) | DE obs. $= 31.3614$ | $\chi^2_{\text{bins}} = 9.907$ ($p_{\text{MC,dist}} = 0.1968$).
  - Cantidad de números pares (00..44): media obs. $= 2.9947$ (teórica $= 3.0000$, $p_{\text{MC,media}} = 0.8532$) | DE obs. $= 1.1444$ | $\chi^2_{\text{bins}} = 3.576$ ($p_{\text{MC,dist}} = 0.4561$).
  - Rango (máximo - mínimo): media obs. $= 33.6774$ (teórica $= 33.5714$, $p_{\text{MC,media}} = 0.5275$) | DE obs. $= 6.9540$ | $\chi^2_{\text{bins}} = 4.333$ ($p_{\text{MC,dist}} = 0.6363$).
  - Pares de números consecutivos dentro del sorteo: media obs. $= 0.6601$ (teórica $= 0.6522$, $p_{\text{MC,media}} = 0.6573$) | DE obs. $= 0.7256$ | $\chi^2_{\text{bins}} = 0.509$ ($p_{\text{MC,dist}} = 0.9236$).
- **F4 Dependencia temporal:** intersecciones consecutivas observadas $= 1336$ en 1682 transiciones (esperada $= 1316.35 \pm 31.90$, media obs. $= 0.7943$ vs teórica $= 0.7826$, $p_{\text{MC,bilateral}} = 0.5371$).
- **F5 Tríos (15.180 tríos, puramente descriptivo — `individualHypothesisTestsRun = 0`):** media obs. $= 2.2174$ ($E=2.2174$), mín $= 0$, máx $= 10$. Histograma: 0×:1601, 1×:3718, 2×:4068, 3×:2972, 4×:1720, 5×:751, 6×:244, 7×:67, 8×:31, 9×:6, 10×:2.

### 6.4 Siempre Sale (`siempre_sale`, $N=1683$)

- **PRNG:** semilla `quini6-q1-v0.1.0:siempre_sale` | uint32 generados: `50,490,001` | reintentos anti-sesgo de módulo: `1`
- **F1 Frecuencia marginal:** Pearson $X^2 = 39.283$ ($E_{H_0}[X^2] = 40$, $p_{\text{MC}} = 0.5127$) | $\max|z| = 2.4231$ (bolilla `10`, $p_{\text{MC}} = 0.5429$).
  - Mayor $|z|$ observado (meramente descriptivo): `10`: 253 (z=2.42); `09`: 251 (z=2.28); `22`: 246 (z=1.92); `03`: 198 (z=-1.56); `01`: 241 (z=1.55); `36`: 239 (z=1.41).
- **F2 Coocurrencia de 1.035 pares:** dispersión global $= 991.19$ ($p_{\text{MC}} = 0.6935$) | $\max|z| = 3.5915$ (par `02-10`, $p_{\text{MC}} = 0.5213$).
  - Top 5 pares más frecuentes (descriptivo, NO predictivo; $E=24.39$): `02-10` (42), `14-36` (42), `01-17` (41), `01-36` (40), `09-22` (39).
- **F3 Forma de las extracciones (exploratorio):**
  - Suma de las 6 bolillas: media obs. $= 134.2864$ (teórica $= 135.0000$, $p_{\text{MC,media}} = 0.3375$) | DE obs. $= 31.1069$ | $\chi^2_{\text{bins}} = 3.663$ ($p_{\text{MC,dist}} = 0.8060$).
  - Cantidad de números pares (00..44): media obs. $= 3.0303$ (teórica $= 3.0000$, $p_{\text{MC,media}} = 0.2791$) | DE obs. $= 1.1225$ | $\chi^2_{\text{bins}} = 7.571$ ($p_{\text{MC,dist}} = 0.1080$).
  - Rango (máximo - mínimo): media obs. $= 33.5419$ (teórica $= 33.5714$, $p_{\text{MC,media}} = 0.8634$) | DE obs. $= 7.0824$ | $\chi^2_{\text{bins}} = 4.916$ ($p_{\text{MC,dist}} = 0.5663$).
  - Pares de números consecutivos dentro del sorteo: media obs. $= 0.6536$ (teórica $= 0.6522$, $p_{\text{MC,media}} = 0.9504$) | DE obs. $= 0.7046$ | $\chi^2_{\text{bins}} = 1.879$ ($p_{\text{MC,dist}} = 0.6095$).
- **F4 Dependencia temporal:** intersecciones consecutivas observadas $= 1299$ en 1682 transiciones (esperada $= 1316.35 \pm 31.90$, media obs. $= 0.7723$ vs teórica $= 0.7826$, $p_{\text{MC,bilateral}} = 0.6043$).
- **F5 Tríos (15.180 tríos, puramente descriptivo — `individualHypothesisTestsRun = 0`):** media obs. $= 2.2174$ ($E=2.2174$), mín $= 0$, máx $= 11$. Histograma: 0×:1638, 1×:3644, 2×:4131, 3×:2984, 4×:1656, 5×:746, 6×:271, 7×:72, 8×:27, 9×:9, 10×:1, 11×:1.

---

## 7. Limitaciones Metodológicas

- La compatibilidad estadística con H0 (COMPATIBLE_CON_H0) nunca prueba aleatoriedad física absoluta del bolillero ni garantiza estabilidad futura del proceso.
- La detección de una desviación estadística (DESVIACION_DETECTADA) tampoco implicaría capacidad predictiva ni ventaja esperada para apuestas.
- Las 4 modalidades por concurso se analizan estrictamente por separado; Q1 no asume ni prueba independencia conjunta inter-modalidad mediante agrupación de p-valores.
- Las pruebas de forma de extracción (F3) son secundarias/exploratorias bajo control FDR Benjamini-Hochberg (q=0.05) y no reemplazan a las familias primarias.
- Los 15.180 tríos (F5) se reportan exclusivamente de forma descriptiva (sin miles de pruebas de hipótesis individuales) para evitar inflación extrema de falsos positivos.
- En Q0 quedaron 2 comunicados PAC parciales no reproducibles (#3136 y #3267) y 18 PDFs 2026 sin SHA-256 binario en sandbox; Q1 hereda la cobertura muestral de Q0 v1.1.0.
- La resolución Monte Carlo plus-one tiene cota inferior p_min = 1 / (R + 1) (para R=5.000, p_min ≈ 0.0002).

