# Informe de Auditoría de Datos — Quini 6 (Fase Q0)

**Veredicto Q0:** `APTO CON OBSERVACIONES METODOLÓGICAS DOCUMENTADAS`  
**Estado de integridad estructural y comparación local:** `ÍNTEGRO (0 errores fatales CSV, 0 errores de corpus, 0 corpus-vs-dataset mismatches)`  
**Fecha de generación:** `2026-11-30T18:00:07.690Z`  
**Esquema:** `quini6-q0-v1.1.0`  
**Fuente base:** `research/quini6/raw/quini6.csv` (licencia `CC BY 4.0`)  
**SHA-256 CSV bruto:** `d8fd4dd5cbb5a12f0f541f21f1e4a6a51d2a38e3d172bf28084ac0ed122034be` (416,888 bytes, 6,733 líneas)

---

## 1. Resumen Ejecutivo y Alcance Real

El dataset histórico bruto del **Quini 6** contiene **1,683 concursos completos** consecutivos (#1748–#3430) desde el **2010-07-11 al 2026-11-29** (6,732 filas de modalidades base, 40,392 extracciones individuales).

Este informe distingue explícitamente **cuatro niveles de verificación independientes** (sin sobredimensionar la cobertura externa ni atribuir consultas de red en vivo al script local):
- **Integridad estructural del CSV:** validación determinista completa del 100% de las 6,733 líneas locales (0 errores fatales).
- **Paridad con estadísticas del proveedor (`observatoriodesorteos.com.ar`):** consistencia exacta frente a la tabla anual y rankings Top-10 publicados por el mismo proveedor del CSV (mide coherencia interna con el proveedor, **no** auditoría oficial independiente).
- **Comparación local del corpus estático:** en cada ejecución, `run-q0-audit.ts` ejecuta **0 descargas HTTP externas** (`liveExternalHttpFetchesDuringRun = 0`), valida la estructura del corpus estático (`contrast-corpus.json`) y computa `corpus-vs-dataset mismatches` contra `quini6.csv` (0 discrepancias).
- **Verificación externa por muestra estratificada:** los registros de `contrast-corpus.json` representan una **muestra estratificada** de **89 concursos únicos (5.29% del histórico)** en 17 años (2010–2026), con trazabilidad diferenciada entre fuentes oficiales primarias, oficiales parciales y secundarias, además de limitaciones explícitas de reproducibilidad y hashes binarios.

El veredicto es **`APTO CON OBSERVACIONES METODOLÓGICAS DOCUMENTADAS`** por hechos reales del registro histórico y límites documentados de evidencia que condicionan Q1+:
1. **Inicio truncado de la serie digital en `#1748` (`2010-07-11`)**: el archivo consolidado no cubre 1988–junio 2010.
2. **Ausencia de orden físico de extracción**: cada modalidad almacena sus 6 bolillas en orden estrictamente ascendente.
3. **Reprogramaciones calendario válidas y suspensión COVID-19**: **38 sorteos** fuera de miércoles/domingo y **5 intervalos >5 días** (incluyendo el receso de 81 días entre `#2759` y `#2760` por ASPO COVID-19), con **0 saltos de `concurso_id`**.
4. **Exclusión explícita de `Pozo Extra` / `Premio Extra`** del conjunto base de modelado.
5. **Limitaciones abiertas de reproducibilidad binaria**: la muestra estratificada no equivale a verificación oficial del 100% de los 1,683 sorteos; en entorno sandbox no fue posible descargar los bytes binarios originales `.pdf` para calcular su SHA-256 binario (`originalPdfBinarySha256 = null`, manteniendo `#3399` en estado `resolved_in_content_pending_binary_pdf_sha256`), y 2 comunicados oficiales parciales (`#3136`, `#3267`) carecen actualmente de acceso directo o captura en Wayback Machine.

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

## 3. Integridad Estructural y Temporal del CSV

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
| Errores de validación estructural del corpus estático | Error | 0 | PASS |
| `corpus-vs-dataset mismatches` (comparación local estática) | Error | 0 | PASS |
| Conflictos documentales no resueltos (`unresolved`) | Error | 0 | PASS |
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

## 4. Inventario Anual y Paridad con Estadísticas del Proveedor

Nota metodológica: la paridad contra `observatoriodesorteos.com.ar` confirma que el CSV bruto descargado coincide al 100% con los resúmenes publicados por el mismo proveedor; **no** sustituye el contraste independiente contra fuentes oficiales de Lotería de Santa Fe.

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

- **Paridad con archivo anual del proveedor (`/quini6/archivo/`)**: **17/17 años exactos (0 diferencias)**
- **Paridad con rankings Top-10 del proveedor (`/quini6/`)**: **4/4 modalidades × 10 posiciones = 40/40 exactos (0 diferencias)**

### Top-10 de frecuencias históricas verificadas (sólo auditoría descriptiva)

- **Tradicional**: `31` (247), `10` (242), `06` (241), `02` (238), `09` (238), `00` (237), `04` (237), `39` (237), `44` (234), `05` (233)
- **La Segunda**: `42` (250), `20` (241), `24` (239), `33` (239), `06` (237), `37` (237), `08` (236), `35` (236), `38` (236), `02` (233)
- **Revancha**: `37` (251), `01` (245), `02` (244), `43` (243), `36` (241), `07` (235), `08` (234), `09` (234), `23` (234), `22` (233)
- **Siempre Sale**: `10` (253), `09` (251), `22` (246), `01` (241), `36` (239), `02` (238), `17` (237), `14` (233), `45` (231), `32` (230)

---

## 5. Validación del Corpus Estático y Comparación Local

- **Modo de ejecución:** comparación determinista **offline** entre `research/quini6/raw/quini6.csv` y `research/quini6/contrast/contrast-corpus.json` (`SHA-256 corpus: 0256af5077f479f00b44e2f890ea3d68c49c3b58a85b2651e25259429d603db9`). Durante la ejecución del comando no se descargan páginas web externas (`liveExternalHttpFetchesDuringRun = 0`).
- **Validación estructural del corpus de contraste:** **PASS (0 errores)** sobre 91 registros (tiers reconocidos, URLs no vacías, fechas ISO válidas, mínimo 1 modalidad canónica, 6 bolillas únicas en `[0, 45]`, multiconjunto Premio Extra = 18 bolillas con multiplicidad máx. 3, coherencia intra-corpus por concurso/fecha y cero registros de evidencia duplicados).
- **Alcance muestral:** **91 registros estáticos** sobre **89 concursos únicos** de **1,683** (**5.29%** del histórico, cubriendo **17/17 años**: 2010–2026). No constituye verificación oficial completa de toda la serie histórica.
- **Resultado de comparación local:** **0 `corpus-vs-dataset mismatches`** en **348 comparaciones de modalidad** y **42 verificaciones matemáticas del multiconjunto de 18 bolillas de Premio Extra**.

| Nivel de fuente | Registros en corpus | Comparaciones de modalidad | Checksums Premio Extra | `corpus-vs-dataset mismatches` |
| :--- | :---: | :---: | :---: | :---: |
| **`official_primary`** (extractos oficiales y PDFs de `loteriasantafe.gov.ar`) | 49 | 194 | 42 | **0** |
| **`official_partial`** (comunicados parciales PAC / Comerciales `loteriasantafe.gov.ar`) | 5 | 6 | 0 | **0** |
| **`secondary_archive`** (`resultados-de-loteria.com` para huecos sin captura oficial en Wayback Machine) | 37 | 148 | 0 | **0** |

### Cobertura anual de la muestra estratificada

| Año | `official_primary` | `official_partial` | `secondary_archive` |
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

---

## 6. Procedencia Documental y Reproducibilidad por Tier

| Estado de reproducibilidad externa | Registros | Detalle documental |
| :--- | :---: | :--- |
| `reproducible_wayback` | 34 | Capturas Wayback Machine con `archiveTimestamp` de 14 dígitos, `archiveCaptureUrl` y `originalUrl` (31 primarias + 3 oficiales parciales). |
| `reproducible_live_pdf_text_only_binary_unhashed` | 18 | 18 PDFs oficiales 2026 de `loteriasantafe.gov.ar` verificados vía extracción de texto de la página 1/1 (y actuarios firmantes); bytes binarios `.pdf` bloqueados por egress del sandbox (`originalPdfBinarySha256 = null`). |
| `reproducible_live_html` | 37 | 37 registros de archivo secundario (`resultados-de-loteria.com`) verificables en vivo sin espejo HTML masivo en repositorio. |
| `non_reproducible_origin_unreachable` | 2 | 2 comunicados `pac.loteriasantafe.gov.ar` (`#3136`, `#3267`) con URL origen caída y sin captura en Wayback Machine (observados sólo vía índice de búsqueda en `2026-11-30`). |

### 6.1 Evidencia oficial primaria efectivamente preservada (`official_primary`: 49 registros)
- **31 registros reproducibles vía Wayback Machine:** 6 extractos HTML históricos (`2011–2013`), 24 extractos digitales `mostrarQuini6.xhtml` (`2019–2025`) y 1 gacetilla PAC completa (`#3268`), todos con `archiveTimestamp`, `archiveCaptureUrl` y `originalUrl`.
- **18 extractos PDF oficiales 2026 (`#3398–#3430`):** cada registro preserva nombre exacto del PDF, URL original, número de página (`1/1`), sección, actuarios firmantes (Escribana y Autoridad de Sorteo) y fecha de consulta (`2026-11-30`). Para el concurso en disputa (`#3399`) se preserva además la transcripción textual oficial y su archivo en Wayback Machine (`20261020103229`).

### 6.2 Evidencia oficial parcial (`official_partial`: 5 registros)
- **3 registros reproducibles vía Wayback Machine:** `#2256` (`2015-05-24`, `20150623053648`), `#3117` (`2023-11-29`, `20231206180633`) y `#3124` (`2023-12-24`, `20240303222118`).
- **2 registros identificados como evidencia no reproducible directamente:** `#3136` (`2024-02-04`) y `#3267` (`2025-05-07`), cuyas URLs en `pac.loteriasantafe.gov.ar` fallan al consultarse y carecen de captura en Wayback Machine.

### 6.3 Evidencia secundaria (`secondary_archive`: 37 registros)
- Cubre `2010` (11 sorteos, incluido el inicial `#1748`) y `2014–2018` (22 sorteos) donde `resultado_quini6.asp` y los PDFs dinámicos de `demos.loteriasantafe.gov.ar` no fueron capturados por Wayback Machine, más 4 sorteos de `2023` como corroboración adicional. No se almacena copia masiva del sitio comercial de terceros (`Take That Limited`) en respeto a sus condiciones de uso.

---

## 7. Conflictos Documentales Resueltos y No Resueltos

### Caso obligatorio: Concurso `#3399` (`2026-08-12`) — `Revancha`

- **Estado verificado:** `resolved_in_content_pending_binary_pdf_sha256`  
- **Nivel de certeza:** `medium_high_textual_extract_and_multiset_verified_binary_unhashed`  
- **CSV (`quini6.csv`):** `[03, 07, 22, 24, 25, 42]`  
- **Extracto PDF oficial (`Extracto_Sorteo_Q6_3399.pdf`, pág. 1):** `[03, 07, 22, 24, 25, 42]`  
- **Gacetilla oficial contradictoria (13/08/2026):** `[03, 07, 22, 24, 25, 33]` (errata editorial `33` por `42`; la nota WordPress aún conserva la errata publicada sin fe de erratas)  
- **Corroboración matemática Premio Extra (18 bolillas):** **CONFIRMADA** — el multiconjunto oficial de Premio Extra en la página 1 del PDF incluye exactamente el `42` y descarta `33` en Revancha (`33` pertenece únicamente a Siempre Sale, excluido de Premio Extra).  
- **Evidencia textual preservada del extracto oficial:** `research/quini6/evidence/draw-3399-official-extract.txt` — SHA-256 verificado: `bd1f033f48c0c0c137ec25abc0c9ea85f5d51c16df0fc64113192a5e80d8811c` (coincide) | Verificación por sección (`Revancha`): `[03, 07, 22, 24, 25, 42] OK`  
- **Evidencia textual preservada de la gacetilla contradictoria:** `research/quini6/evidence/draw-3399-official-press-errata.txt` — SHA-256 verificado: `a57a170ce22ab7881a4b23fe6eed098f33ca93eddee1725eaecb6fe2bb86b30b` (coincide) | Verificación por sección (`Revancha`): `[03, 07, 22, 24, 25, 33] OK`  
- **Integridad binaria PDF (`Extracto_Sorteo_Q6_3399.pdf`):** `originalPdfBinarySha256=null` | artefacto binario disponible: `false` | hash binario verificado: `false` | validación de firma digital: `not_implemented_in_q0` (`signatureVerified=false`)  
- **URLs verificadas:**
  - Extracto oficial PDF (vivo): https://www.loteriasantafe.gov.ar/uploads/extractosdigitales/Extracto_Sorteo_Q6_3399.pdf
  - Captura Wayback del PDF oficial: https://web.archive.org/web/20261020103229id_/https://www.loteriasantafe.gov.ar/uploads/extractosdigitales/Extracto_Sorteo_Q6_3399.pdf
  - Gacetilla oficial contradictoria (errata conservada): https://www.loteriasantafe.gov.ar/quini-6-sigue-haciendo-millonarios-dos-apostadores-se-llevaron-mas-de-1-481-millones/
- **Síntesis y limitación abierta:** El texto íntegro de la pág. 1/1 del Extracto Oficial firmado (Extracto_Sorteo_Q6_3399.pdf, idéntico en origen vivo y en la captura Wayback 20261020103229id_) registra Revancha 03-07-22-24-25-42 dentro de la sección REVANCHA y el multiconjunto de 18 bolillas de Premio Extra (Tradicional+La Segunda+Revancha) exige matemáticamente el 42 y descarta el 33 (que apareció únicamente en Siempre Sale). El CSV histórico coincide exactamente con el Extracto Oficial; la gacetilla WP del 13/08/2026 contiene una errata editorial documentada y preservada en su sección REVANCHA. **Limitación abierta:** Debido al bloqueo de egress HTTP directo del sandbox, los bytes binarios originales de Extracto_Sorteo_Q6_3399.pdf no están disponibles localmente (binaryArtifactPath = null, originalPdfBinarySha256 = null) y en Q0 no se ejecuta validación de firma digital PKCS#7; por ello el conflicto permanece en resolved_in_content_pending_binary_pdf_sha256.

- **Nota técnica sobre extracción automática de PDFs 2026:** la conversión tabular de PDF a Markdown ocasionalmente fusiona encabezados o tokens numéricos sueltos (observado en `#3398`, `#3416`, `#3422`, `#3424`, `#3425`, `#3426`, `#3428`, `#3429`). Cada caso fue conciliado con el multiconjunto de 18 bolillas de `Premio Extra` del propio PDF oficial y coberturas externas independientes.

---

## 8. Limitaciones de Reproducibilidad y Restricciones para Q1+

1. **Muestra estratificada vs histórico completo:** sólo el 5.29% de los sorteos (89/1683) cuenta con contraste externo individual en Q0; el resto descansa en la integridad estructural del CSV y la paridad agregada con el proveedor.
2. **Ausencia de hash binario de PDFs en sandbox:** el entorno sandbox restringe salidas HTTP directas fuera de GitHub/npm/PyPI y la herramienta de recuperación expone texto Markdown extraído del PDF sin los bytes originales `.pdf`. Por política anti-fabricación, `originalPdfBinarySha256` permanece explícitamente como `null` hasta su verificación binaria externa (`curl/sha256sum` y validación de firma digital).
3. **Comunicados PAC caídos sin Wayback (`#3136`, `#3267`):** quedan marcados explícitamente como `non_reproducible_origin_unreachable`.
4. **Prohibición de ilusión predictiva y dominio `[0, 45]`:** ningún modelo en Q1+ puede usar frecuencias históricas ni `Pozo Extra` como señal predictiva, y toda implementación debe preservar el cero (`0` / `"00"`) y trabajar únicamente sobre las 4 modalidades base en la ventana 2010-07-11 al 2026-11-29.

