# Reproducir la auditoría espectral Q2

## Requisitos y comando

Desde la raíz de un checkout completo del proyecto, use **Node.js 22.18 o posterior de la serie 22** (la ejecución directa de TypeScript por Node está habilitada por defecto desde 22.18), npm y los archivos versionados del repositorio, en particular `research/quini6/q2-null-robustness/v0.1.1/q2-null-robustness-report.json`. Para la preparación habitual del proyecto y la ejecución de pruebas, instale las dependencias del lockfile con `npm ci`. No se añade ninguna dependencia de ejecución.

```sh
npm ci
npm run research:quini6:q2:spectral-audit
```

El comando npm invoca el runner existente `scripts/research/quini6/q2-null-robustness/run-spectral-audit.ts` mediante Node, conforme a los demás scripts de investigación. Puede ejecutarse sin red después de preparar el checkout; el runner no realiza descargas ni ejecuta la simulación histórica de Q2.

## Salida y preservación

Cada ejecución que llega a la escritura crea un directorio único bajo `.arena-audit/q2-spectral-audit-<sufijo>/`, ignorado por Git, y escribe allí `SPECTRAL-INTEGRATION-AUDIT.md` con creación exclusiva. La última línea de una ejecución exitosa imprime la ruta absoluta del nuevo reporte. Las ejecuciones previas y el informe versionado `research/quini6/q2-null-robustness/SPECTRAL-INTEGRATION-AUDIT.md` no se sobrescriben. El JSON histórico v0.1.1 se lee como entrada, no se modifica. Conserve o copie el reporte nuevo a otro lugar si lo necesita fuera de ese checkout.

## Éxito, fallos y límite de interpretación

- **Éxito:** código de salida `0`, mensajes `OK` para los 13 perfiles y la línea final `Auditoría completada. Reporte nuevo: ...`. El reporte contiene las comparaciones numéricas.
- **Fallo o no convergencia:** código de salida distinto de cero y detalle del error en stderr. Un error de integración/Jacobi o el incumplimiento de los controles de la auditoría detiene la ejecución; no se imprime la línea final de éxito. Los mensajes `OK` parciales no indican que toda la auditoría haya terminado. También pueden fallar la lectura del JSON o la escritura del reporte; un directorio o archivo remanente por un error de escritura no constituye una ejecución exitosa.
- El criterio de convergencia de la cuadratura es **empírico**, no una cota universal certificada del error total o del redondeo. Véanse los límites y resultados científicos en el informe espectral versionado; este comando no cambia sus conclusiones.

Para ejecutar las pruebas relevantes, después de `npm ci`:

```sh
npx vitest run scripts/research/quini6/q2-null-robustness/spectral-audit.test.ts scripts/research/quini6/q2-null-robustness/spectral-audit-cli.test.ts
```
