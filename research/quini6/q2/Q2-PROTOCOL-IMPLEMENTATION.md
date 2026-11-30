# Implementación del Protocolo Científico Quini 6 — Fase Q2 (v1.0.1)

- **Esquema de salida:** `quini6-q2-v1.0.1`
- **Semilla raíz registrada:** `quini6-q2-v1.0.0`
- **Nivel de significación global (FWER):** `alpha = 0.05` (referencia conservadora individual `alpha/8 = 0.00625`)
- **PRNG y muestreo:** `xoshiro128**` (`scripts/research/quini6/q1/prng.ts`) y muestreo parcial Fisher-Yates sin reemplazo sin sesgo de módulo (`sampleSixFromFortySixInto`).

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

## 3. Familias primarias y corrección de multiplicidad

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

### Multiplicidad global
- Se reúnen los 8 valores $p$ Monte Carlo crudos (`applyHolmBonferroni` de `q1/multiplicity.ts`) mediante Holm-Bonferroni global a $\alpha = 0.05$, sin asumir independencia entre series ni entre A y B.

## 4. Bloques secundarios, sensibilidad Q0 y calibración/potencia

- **Bloque C (inter-serie descriptivo):** Distribución, media, DE e histograma (0..6) de coincidencias en el mismo concurso para las 6 parejas de series. **Cero p-valores** y **cero afirmaciones de independencia/dependencia** (solo referencia matemática $36/46 \approx 0.7826$).
- **Familia D (evolución temporal por años calendario naturales):** Descriptivos anuales y tamaños de efecto ($\eta^2$ y rango estandarizado) para `sum`, `even_count`, `range` y `consecutive_pairs`, sin cortes post-hoc confirmatorios.
- **Sensibilidad Q0 (Sección 6):** Inspección automática de `research/quini6/audit/q0-audit-report.json`. En Q0 v1.1.0 existen 0 errores y 0 advertencias; los 43 hallazgos son notas informativas de calendario (`info`) y las observaciones globales de cobertura documental no están mapeadas como registros sospechosos en `findings`, por lo que se informa `NO_EJECUTABLE` preservando íntegro el corpus primario.
- **Calibración y potencia (Sección 7):** 2000 datasets nulos por contraste y 1000 réplicas por cada uno de los 15 escenarios alternativos (9 abruptos, 3 graduales [717..966], 3 persistencia lag-1) muestreados secuencialmente sin reemplazo proporcional a los pesos restantes usando `xoshiro128**`, evaluados frente a distribuciones nulas independientes de 20000 réplicas por contraste (evitando 620M simulaciones anidadas).

## 5. Ejecución manual y modo piloto técnico

- **Corrida científica completa (manual, fuera de CI):** `npm run research:quini6:q2` (genera `research/quini6/q2/q2-report.json` y `research/quini6/q2/Q2-REPORT.md`).
- **Ayuda:** `npm run research:quini6:q2 -- --help`
- **Piloto técnico de rendimiento (sin confirmación histórica):** `npm run research:quini6:q2 -- --pilot` (emite únicamente `ANALISIS_NO_CONFIRMATORIO` y escribe en `research/quini6/q2/pilot/`).
