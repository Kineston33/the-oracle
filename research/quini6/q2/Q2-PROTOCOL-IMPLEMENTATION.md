# Implementación del Protocolo Científico Quini 6 — Fase Q2 (v1.0.3)

- **Esquema de salida:** `quini6-q2-v1.0.3`
- **Semilla raíz confirmatoria bloqueada:** `quini6-q2-v1.0.0` (sobrescritura CLI prohibida en modo confirmatorio)
- **Nivel de significación global (FWER):** `alpha = 0.05` (referencia conservadora individual `alpha/8 = 0.00625`)
- **Compuerta de potencia confirmatoria (objetivo convencional de diseño adoptado):** Límite inferior IC Wilson 95% $\ge 0.80$ (objetivo convencional de diseño $1-\beta = 0.80$, $\beta \le 0.20$; adoptado por convención operativa y no como umbral estadístico universalmente obligatorio) a $\alpha/8 = 0.00625$ en **todas** las 5 configuraciones de peso `1.50`.
- **PRNG y muestreo:** `xoshiro128**` (`scripts/research/quini6/q1/prng.ts`) y muestreo parcial Fisher-Yates sin reemplazo sin sesgo de módulo (`sampleSixFromFortySixInto`).

## Historial de enmiendas protocolarias

- **`v1.0.1` → `v1.0.2` (previa a cualquier corrida confirmatoria):**
  1. **Regla de veredicto basada en potencia (`report.ts`):** Se sustituye el uso de `max(power) >= 0.25` sobre estimaciones puntuales por una **compuerta conjuntiva sobre los 5 escenarios de peso `w = 1.50`** (`abrupt_cp421_w1.50`, `abrupt_cp842_w1.50`, `abrupt_cp1262_w1.50`, `gradual_717_966_w1.50`, `temporal_lag1_prev6_w1.50`), evaluando el **límite inferior del intervalo de confianza de Wilson al 95%** en el umbral conservador $\alpha/8 = 0.00625$ frente al objetivo convencional de diseño adoptado $1 - \beta = 0.80$ ($\beta \le 0.20$; no umbral estadístico universalmente obligatorio). Si cualquiera de los 5 escenarios cae por debajo de `0.80` (o falta), queda prohibido emitir `SIN_EVIDENCIA_DE_CAMBIO_DETECTABLE` y debe emitirse `INDETERMINADO_POR_POTENCIA` (salvo que exista rechazo confirmado bajo Holm-Bonferroni global, en cuyo caso corresponde `EVIDENCIA_DE_CAMBIO_ESTADISTICO`).
  2. **Bloqueo de semilla confirmatoria (`run-q2.ts`, `report.ts`):** Se elimina la capacidad de sobrescribir `--seed` en ejecución confirmatoria (`runFullRegisteredQ2Audit` utiliza exclusivamente `Q2_DEFAULT_SEED = quini6-q2-v1.0.0`). Las semillas personalizadas quedan restringidas estrictamente al piloto técnico sintético mediante `--pilot --pilot-seed=<semilla>`.
- **`v1.0.2` → `v1.0.3` (previa a cualquier corrida confirmatoria):**
  1. **Indexación exacta de puntos de cambio abruptos 1-based (`power.ts`):** Se define explícitamente `changePointContest1Based` como el **primer concurso 1-based perteneciente al nuevo régimen ponderado** y se convierte al índice de arreglo 0-based (`changePointIndex0Based = changePointContest1Based - 1`) antes de generar cada secuencia alternativa. En `v1.0.1`/`v1.0.2`, la comparación 0-based `t === cp` desplazaba el inicio en `+1` (el primer concurso afectado era `cp + 1` en lugar de `cp`). La auditoría cubre los tres escenarios abruptos predefinidos: `421` (índice `420`: concursos `1..420` uniformes, `421..1683` ponderados), `842` (índice `841`: `1..841` uniformes, `842..1683` ponderados) y `1262` (índice `1261`: `1..1261` uniformes, `1262..1683` ponderados).
  2. **Clarificación terminológica sobre potencia `0.80` (`report.ts`):** Se reformula explícitamente `0.80` como el **objetivo convencional de diseño adoptado** por este protocolo, evitando presentarlo como un umbral estadístico universalmente obligatorio.

## 1. Principios e invariantes

1. **Reutilización directa de Q0/Q1:** Carga validada vía `loadAndValidateQ0Dataset` (`scripts/research/quini6/q1/input-loader.ts`) con verificación SHA-256 de manifiesto, dataset normalizado y CSV bruto; cualquier divergencia aborta sin escribir informes.
2. **Representación de datos:** Dominio `[0, 45]` con `00` preservado como entero `0`. Las cuatro series por concurso (`tradicional`, `la_segunda`, `revancha`, `siempre_sale`) se denominan series de extracción por concurso (nunca modalidades de apuesta independientes). El orden ascendente es normalización canónica y nunca se estudia orden físico de caída.
3. **Sin predicción ni HTTP en vivo:** `predictionGenerated: false`, `numberRecommendationsGenerated: false`, `liveExternalHttpFetchesDuringRun: 0`.

## 2. Subsemillas determinísticas por contraste

Cada uno de los 8 contrastes primarios usa una subsemilla derivada independientemente:

- `quini6-q2-v1.0.0:tradicional:A_marginal_break`
- `quini6-q2-v1.0.0:la_segunda:A_marginal_break`
- `quini6-q2-v1.0.0:revancha:A_marginal_break`
- `quini6-q2-v1.0.0:siempre_sale:A_marginal_break`
- `quini6-q2-v1.0.0:tradicional:B_temporal_dependence`
- `quini6-q2-v1.0.0:la_segunda:B_temporal_dependence`
- `quini6-q2-v1.0.0:revancha:B_temporal_dependence`
- `quini6-q2-v1.0.0:siempre_sale:B_temporal_dependence`

## 3. Familias primarias, corrección de multiplicidad y criterio de potencia

### Familia A — Cambio/quiebre de distribución marginal (`max D(s,t)`)
- Puntos de corte admisibles: todos los cortes con al menos 250 concursos a izquierda y derecha ($n_L \in [250, N - 250]$).
- Con $p = 6/46$, para cada bolilla $j \in \{0,\dots,45\}$ y corte $t$:
  $$D(s, t) = \sum_{j=0}^{45} \frac{(p_{\text{izq}, j} - p_{\text{der}, j})^2}{p(1-p)(1/n_{\text{izq}} + 1/n_{\text{der}})}$$
- Estadístico por serie: $T_A(s) = \max_t D(s, t)$. Cada réplica Monte Carlo repite la búsqueda completa sobre todos los cortes admisibles y las 46 bolillas.

### Familia B — Dependencia temporal (`max |Z|`)
- Retardos $k = 1, \dots, 10$ por **índice consecutivo de concurso** (nunca por días calendario).
- 50 señales por serie: 46 indicadores binarios de aparición $I(j \in \text{concurso}_t)$ + 4 rasgos agregados (`sum`, `even_count`, `range`, `consecutive_pairs`), totalizando 500 pares `(señal, retardo)`.
- Autocorrelación de Pearson retardada sobre $m = N - k$ pares $(x_0\dots x_{N-k-1}, x_k\dots x_{N-1})$ con $Z = \sqrt{N - k}\, r$.
- Cualquier señal con varianza cero o pares insuficientes ($m \le 1$) se maneja explícitamente sin `NaN`/`Infinity` registrando $r=0, Z=0$ y contando el caso en `undefinedOrZeroVarianceCount`.
- Estadístico por serie: $T_B(s) = \max |Z|$. Cada réplica Monte Carlo repite la búsqueda completa sobre los 500 pares.

### Multiplicidad global y compuerta conjuntiva de potencia
- Se reúnen los 8 valores $p$ Monte Carlo crudos (`applyHolmBonferroni` de `q1/multiplicity.ts`) mediante Holm-Bonferroni global a $\alpha = 0.05$, sin asumir independencia entre series ni entre A y B.
- Para emitir `SIN_EVIDENCIA_DE_CAMBIO_DETECTABLE`, además de 0 rechazos globales y calidad Q0 íntegra, cada una de las 5 configuraciones de peso `1.50` (`abrupt_cp421_w1.50`, `abrupt_cp842_w1.50`, `abrupt_cp1262_w1.50`, `gradual_717_966_w1.50`, `temporal_lag1_prev6_w1.50`) debe exhibir un límite inferior del IC de Wilson al 95% $\ge 0.80$ al umbral $\alpha/8 = 0.00625$.

## 4. Bloques secundarios, sensibilidad Q0 y calibración/potencia

- **Bloque C (inter-serie descriptivo):** Distribución, media, DE e histograma (0..6) de coincidencias en el mismo concurso para las 6 parejas de series. **Cero p-valores** y **cero afirmaciones de independencia/dependencia** (solo referencia matemática $36/46 \approx 0.7826$).
- **Familia D (evolución temporal por años calendario naturales):** Descriptivos anuales y tamaños de efecto ($\eta^2$ y rango estandarizado) para `sum`, `even_count`, `range` y `consecutive_pairs`, sin cortes post-hoc confirmatorios.
- **Sensibilidad Q0 (Sección 6):** Inspección automática de `research/quini6/audit/q0-audit-report.json`. En Q0 v1.1.0 existen 0 errores y 0 advertencias; los 43 hallazgos son notas informativas de calendario (`info`) y las observaciones globales de cobertura documental no están mapeadas como registros sospechosos en `findings`, por lo que se informa `NO_EJECUTABLE` preservando íntegro el corpus primario.
- **Calibración y potencia (Sección 7):** 2000 datasets nulos por contraste y 1000 réplicas por cada uno de los 15 escenarios alternativos (9 abruptos con `changePointContest1Based` en `421` [idx `420`], `842` [idx `841`] y `1262` [idx `1261`] definiendo el primer concurso 1-based del nuevo régimen ponderado, 3 graduales [717..966], 3 persistencia lag-1) muestreados secuencialmente sin reemplazo proporcional a los pesos restantes usando `xoshiro128**`, evaluados frente a distribuciones nulas independientes de 20000 réplicas por contraste (evitando 620M simulaciones anidadas).

## 5. Ejecución manual y modo piloto técnico

- **Corrida científica completa (manual, fuera de CI):** `npm run research:quini6:q2` (semilla confirmatoria fija `quini6-q2-v1.0.0`; genera `research/quini6/q2/q2-report.json` y `research/quini6/q2/Q2-REPORT.md`).
- **Ayuda:** `npm run research:quini6:q2 -- --help`
- **Piloto técnico de rendimiento (sin confirmación histórica):** `npm run research:quini6:q2 -- --pilot [--pilot-seed=<semilla>]` (emite únicamente `ANALISIS_NO_CONFIRMATORIO` y escribe en `research/quini6/q2/pilot/`).
