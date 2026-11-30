# Informe de Auditoría de Datos — Quini 6 (Fase Q0)

**Veredicto Q0:** `APTO CON OBSERVACIONES METODOLÓGICAS DOCUMENTADAS`  
**Estado de integridad estructural y contraste:** `ÍNTEGRO (0 errores fatales, 0 discrepancias)`  
**Fecha de generación:** `2026-11-30T17:19:18.384Z`  
**Esquema:** `quini6-q0-v1.0.0`  
**Fuente base:** `research/quini6/raw/quini6.csv` (licencia `CC BY 4.0`)  
**SHA-256 CSV bruto:** `d8fd4dd5cbb5a12f0f541f21f1e4a6a51d2a38e3d172bf28084ac0ed122034be` (416,888 bytes, 6,733 líneas)

---

## 1. Resumen Ejecutivo

El dataset histórico bruto del **Quini 6** contiene **1,683 concursos completos** consecutivos (#1748–#3430) desde el **2010-07-11 al 2026-11-29** (6,732 filas de modalidades base, 40,392 extracciones individuales).

Supera **todas** las pruebas de integridad estructural, completitud de modalidades, dominio numérico (`[0, 45]`), unicidad intra-modalidad, consistencia de fechas, monotonicidad temporal y paridad exacta frente a las estadísticas oficiales publicadas por el proveedor del CSV y frente al corpus estratificado de contraste externo (`loteriasantafe.gov.ar` y archivo secundario independiente para años sin captura oficial en Wayback Machine).

El veredicto es **`APTO CON OBSERVACIONES METODOLÓGICAS DOCUMENTADAS`** (y no un «APTO» irrestricto) por cuatro hechos reales del registro histórico que **no constituyen corrupción de datos**, pero **condicionan el diseño de Q1+**:

1. **Inicio truncado de la serie digital en `#1748` (`2010-07-11`)**: el juego oficial comenzó en agosto de 1988, pero el archivo consolidado inicia en el concurso `#1748`. No debe asumirse cobertura pre-julio de 2010.
2. **Ausencia de orden físico de extracción**: el CSV almacena los 6 números por modalidad en orden estrictamente ascendente. Cualquier hipótesis sobre orden temporal de caída de bolillas queda fuera del alcance observable del dataset.
3. **Reprogramaciones calendario válidas y suspensión COVID-19**: existen **38 sorteos** realizados fuera de miércoles/domingo (lunes, martes, jueves, viernes o sábados por feriados o medidas sanitarias) y **5 intervalos >5 días**, incluido el receso obligatorio de **81 días** entre `#2759` (`2020-03-18`) y `#2760` (`2020-06-07`) por la pandemia de COVID-19, todos con numeración consecutiva intacta (**0 saltos de `concurso_id`**).
4. **Exclusión de `Pozo Extra` / `Premio Extra`**: la modalidad derivada de 18 bolillas queda excluida explícitamente del espacio de inferencia para no contaminar conteos ni duplicar información de Tradicional, La Segunda y Revancha.

---

## 2. Reglas Oficiales y Esquema Canónico de Normalización

| Regla | Especificación Canónica | Verificación en Dataset |
| :--- | :--- | :--- |
| Dominio de bolillas | Enteros `[0, 45]` (46 bolillas; `0` = `"00"` oficial) | Mín. observado `0` (901 apariciones), Máx. observado `45` (893 apariciones) |
| Representación de cero | Se conserva entero `0` + string formateado `"00"` en JSON | 0 descartes ni conversiones a `null` / vacío |
| Modalidades sorteadas base | Exactamente 4: `tradicional`, `la_segunda`, `revancha`, `siempre_sale` | 1,683 × 4 = 6,732 filas |
| Bolillas por modalidad | 6 enteros únicos sin reposición | 100% conformes (0 errores de conteo o duplicados) |
| Modalidad derivada | `Pozo Extra` / `Premio Extra` excluida del archivo normalizado | 0 filas ignoradas en CSV base; usada sólo como checksum de contraste |
| Orden de bolillas | Ascendente estricto (representación canónica de conjunto) | 0 filas desordenadas en CSV bruto |

---

## 3. Resultados de Auditoría Estructural y Temporal

| Verificación | Severidad | Hallazgos | Estado |
| :--- | :---: | :---: | :---: |
| Filas CSV malformadas o columnas inválidas | Error | 0 | PASS |
| Identificador de concurso inválido (`<= 0` o no entero) | Error | 0 | PASS |
| Fechas calendario inválidas o malformadas | Error | 0 | PASS |
| Modalidades desconocidas | Error | 0 | PASS |
| Sorteos incompletos (`modalidades != 4`) | Error | 0 | PASS |
| Modalidad duplicada con valores distintos | Error | 0 | PASS |
| Registros duplicados exactos | Error | 0 | PASS |
| Conteo de bolillas distinto de 6 | Error | 0 | PASS |
| Bolillas fuera de rango `[0, 45]` o no enteras | Error | 0 | PASS |
| Bolillas duplicadas dentro de una modalidad | Error | 0 | PASS |
| Fechas inconsistentes entre modalidades del mismo sorteo | Error | 0 | PASS |
| Inversiones temporales (`fecha` no monótona respecto de `sorteo`) | Error | 0 | PASS |
| Saltos en numeración consecutiva de `sorteo` | Diagnóstico | 0 (0 faltantes) | PASS (serie continua) |
| Bolillas desordenadas en CSV bruto | Aviso | 0 | PASS |
| Sorteos fuera de miércoles / domingo (feriados / contingencia) | Info | 38 | DOCUMENTADO |
| Intervalos calendario > 5 días entre sorteos consecutivos | Info | 5 | DOCUMENTADO |

### Distribución por día de la semana (UTC / calendario argentino)

- **domingo**: 832 sorteos
- **miércoles**: 813 sorteos
- **jueves**: 20 sorteos
- **lunes**: 8 sorteos
- **martes**: 6 sorteos
- **viernes**: 2 sorteos
- **sábado**: 2 sorteos

### Intervalos calendario extendidos (>5 días sin salto de `sorteo`)

| Desde | Hasta | Días | Causa histórica verificada |
| :--- | :--- | :---: | :--- |
| #2759 (2020-03-18) | #2760 (2020-06-07) | 81 | Suspensión nacional de sorteos por aislamiento obligatorio COVID-19 (ASPO) |
| #2859 (2021-05-20) | #2860 (2021-05-31) | 11 | Restricción estricta de circulación COVID-19 (mayo 2021) |
| #2919 (2021-12-24) | #2920 (2021-12-31) | 7 | Reprogramación de fiestas de fin de año |
| #3010 (2022-11-13) | #3011 (2022-11-20) | 7 | Reprogramación / omisión de fecha por feriado o agenda oficial |
| #3019 (2022-12-18) | #3020 (2022-12-26) | 8 | Reprogramación de fiestas de fin de año |

---

## 4. Inventario Anual y Paridad Upstream

| Año | Sorteos | Rango `concurso_id` | Primera fecha | Última fecha |
| :---: | :---: | :---: | :---: | :---: |
| 2010 | 50 | #1748–#1797 | 2010-07-11 | 2010-12-29 |
| 2011 | 104 | #1798–#1901 | 2011-01-02 | 2011-12-28 |
| 2012 | 105 | #1902–#2006 | 2012-01-01 | 2012-12-30 |
| 2013 | 104 | #2007–#2110 | 2013-01-03 | 2013-12-29 |
| 2014 | 105 | #2111–#2215 | 2014-01-02 | 2014-12-30 |
| 2015 | 104 | #2216–#2319 | 2015-01-04 | 2015-12-30 |
| 2016 | 104 | #2320–#2423 | 2016-01-03 | 2016-12-28 |
| 2017 | 105 | #2424–#2528 | 2017-01-02 | 2017-12-30 |
| 2018 | 104 | #2529–#2632 | 2018-01-03 | 2018-12-30 |
| 2019 | 104 | #2633–#2736 | 2019-01-03 | 2019-12-29 |
| 2020 | 83 | #2737–#2819 | 2020-01-02 | 2020-12-30 |
| 2021 | 101 | #2820–#2920 | 2021-01-03 | 2021-12-31 |
| 2022 | 101 | #2921–#3021 | 2022-01-05 | 2022-12-28 |
| 2023 | 105 | #3022–#3126 | 2023-01-02 | 2023-12-31 |
| 2024 | 105 | #3127–#3231 | 2024-01-03 | 2024-12-31 |
| 2025 | 104 | #3232–#3335 | 2025-01-05 | 2025-12-31 |
| 2026 | 95 | #3336–#3430 | 2026-01-04 | 2026-11-29 |

- **Paridad con archivo anual (`/quini6/archivo/`)**: **17/17 años exactos (0 diferencias)**
- **Paridad con rankings Top-10 históricos (`/quini6/`)**: **4/4 modalidades × 10 posiciones = 40/40 exactos (0 diferencias)**

### Top-10 de frecuencias históricas verificadas (sólo auditoría descriptiva)

- **Tradicional**: `31` (247), `10` (242), `06` (241), `02` (238), `09` (238), `00` (237), `04` (237), `39` (237), `44` (234), `05` (233)
- **La Segunda**: `42` (250), `20` (241), `24` (239), `33` (239), `06` (237), `37` (237), `08` (236), `35` (236), `38` (236), `02` (233)
- **Revancha**: `37` (251), `01` (245), `02` (244), `43` (243), `36` (241), `07` (235), `08` (234), `09` (234), `23` (234), `22` (233)
- **Siempre Sale**: `10` (253), `09` (251), `22` (246), `01` (241), `36` (239), `02` (238), `17` (237), `14` (233), `45` (231), `32` (230)

---

## 5. Contraste Estratificado contra Fuentes Oficiales y Secundarias

Se contrastaron **91 registros** correspondientes a **89 concursos únicos** cubriendo **17/17 años calendario** (2010–2026), totalizando **348 comparaciones de modalidad (× 6 bolillas)** y **42 verificaciones matemáticas del multiconjunto de 18 bolillas de Premio Extra**:

| Nivel de fuente | Registros | Comparaciones de modalidad | Checksums Premio Extra | Discrepancias |
| :--- | :---: | :---: | :---: | :---: |
| **`official_primary`** (extractos oficiales y PDFs firmados de `loteriasantafe.gov.ar`) | 49 | 194 | 42 | **0** |
| **`official_partial`** (comunicados oficiales parciales PAC / Comerciales `loteriasantafe.gov.ar`) | 5 | 6 | 0 | **0** |
| **`secondary_archive`** (`resultados-de-loteria.com` para huecos sin captura oficial en Wayback Machine) | 37 | 148 | 0 | **0** |

### Cobertura anual del corpus de contraste

| Año | Oficial completo (`loteriasantafe.gov.ar`) | Oficial parcial (`pac`/`comerciales`) | Archivo secundario (`resultados-de-loteria.com`) |
| :---: | :---: | :---: | :---: |
| 2010 | 0 | 0 | 11 |
| 2011 | 2 | 0 | 0 |
| 2012 | 2 | 0 | 0 |
| 2013 | 2 | 0 | 0 |
| 2014 | 0 | 0 | 6 |
| 2015 | 0 | 1 | 4 |
| 2016 | 0 | 0 | 4 |
| 2017 | 0 | 0 | 4 |
| 2018 | 0 | 0 | 4 |
| 2019 | 4 | 0 | 0 |
| 2020 | 2 | 0 | 0 |
| 2021 | 6 | 0 | 0 |
| 2022 | 9 | 0 | 0 |
| 2023 | 0 | 2 | 4 |
| 2024 | 1 | 1 | 0 |
| 2025 | 3 | 1 | 0 |
| 2026 | 18 | 0 | 0 |

### Hallazgo editorial relevante en fuente oficial (`#3399`, 2026-08-12)

- **Sorteo #3399 (2026-08-12)**: El extracto oficial firmado (Extracto_Sorteo_Q6_3399.pdf) y su multiconjunto de Premio Extra confirman Revancha [03, 07, 22, 24, 25, 42], en coincidencia exacta con quini6.csv; la gacetilla de prensa en loteriasantafe.gov.ar publicó erróneamente "33" por "42" (error editorial ya corregido en el documento oficial firmado).
  - Extracto oficial firmado: https://www.loteriasantafe.gov.ar/uploads/extractosdigitales/Extracto_Sorteo_Q6_3399.pdf
  - Gacetilla con errata editorial: https://www.loteriasantafe.gov.ar/quini-6-sigue-haciendo-millonarios-dos-apostadores-se-llevaron-mas-de-1-481-millones/

- **Nota técnica sobre extracción automática de PDFs 2026**: la conversión tabular de PDF a Markdown ocasionalmente intercala encabezados o fusiona tokens de bolillas sueltos (observado en `#3398`, `#3416`, `#3422`, `#3424`, `#3426`, `#3428`, `#3429`). Cada uno de esos casos fue conciliado usando el multiconjunto de 18 bolillas de `Premio Extra` del mismo PDF oficial, las notas oficiales en `loteriasantafe.gov.ar` y coberturas periodísticas argentinas independientes; en el **100%** de los casos, `quini6.csv` coincide exactamente con el extracto oficial real.

- **Nota sobre disponibilidad de capturas Wayback (`2010` y `2014–2018`)**: `resultado_quini6.asp` carece de capturas para el segundo semestre de 2010 (`#1748–#1797`) y los portales `2014–2018` incrustaban PDFs dinámicos (`demos.loteriasantafe.gov.ar/extractos/EXTRACTO_PDF/` y `servicios.loteriasantafe.gov.ar`) no preservados por Wayback Machine. Esos períodos quedaron validados mediante archivo secundario independiente (`resultados-de-loteria.com`) y los comunicados oficiales parciales rescatados (`2015 #2256`), manteniendo separación estricta entre evidencia oficial primaria y secundaria.

---

## 6. Restricciones Epistemológicas y Límites para Fase Q1+

1. **Prohibición de ilusión predictiva**: las frecuencias históricas por modalidad aquí reportadas describen exclusivamente la realización pasada `#1748–#3430`. En sorteos físicos auditados con reposición entre concursos y bolilleros calibrados, la frecuencia acumulada no confiere ventaja predictiva.
2. **Integridad de dominio en modelado**: todo modelo o estadístico en Q1+ debe trabajar sobre el dominio completo de 46 enteros `0..45` (verificando explícitamente el tratamiento de `0` = `"00"`) y restringirse a las 4 modalidades base (`tradicional`, `la_segunda`, `revancha`, `siempre_sale`).
3. **Ventana temporal efectiva**: toda conclusión sobre estabilidad temporal o homogeneidad física aplica únicamente al intervalo observable `2010-07-11`–`2026-11-29` (`#1748–#3430`), considerando explícitamente la discontinuidad calendario de marzo–junio de 2020.

