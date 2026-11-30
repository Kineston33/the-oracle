# PILOTO TÉCNICO NO CONFIRMATORIO — Quini 6 Q2 (v1.0.2)

> **ESTADO:** `ANALISIS_NO_CONFIRMATORIO` | `confirmatory=false` | `historicalConfirmatoryExecuted=false`

Piloto técnico reproducible sobre secuencias sintéticas N=1.683 únicamente para validar entradas Q0 y medir coste computacional. NO se ejecutó inferencia confirmatoria contra el histórico y NO constituye resultado Q2.

## Validación fail-closed de entradas Q0

- **Concursos verificados:** 1683 (`#1748..#3430`, `2010-07-11..2026-11-29`)
- **Manifiesto SHA-256:** `cc2eeb7460f088c5df725525fd94554f1a7c981cde830c650fafb1d07e5ad676`
- **Dataset normalizado SHA-256:** `87d7e2d2d34df8fed4acaa004971e544654d5796489f8ca5d202110aaf5359db`
- **CSV bruto SHA-256:** `d8fd4dd5cbb5a12f0f541f21f1e4a6a51d2a38e3d172bf28084ac0ed122034be`
- **Pre-chequeo sensibilidad Q0:** `NO_EJECUTABLE`

## Medición del piloto sintético (N=1683)

- **Semilla piloto:** `quini6-q2-v1.0.0:pilot`
- **Réplicas piloto por familia:** 120
- **Calibración nula piloto por contraste:** 80
- **Potencia piloto por escenario:** 40
- **Familia A:** 121.2 ms (1.0101 ms/réplica)
- **Familia B:** 154.0 ms (1.2836 ms/réplica)
- **Calibración + potencia piloto:** 1955.9 ms
- **Duración total del piloto:** 2290.0 ms

## Proyección estimada de corrida completa registrada

- **8 contrastes primarios × 20.000 réplicas (160.000):** ~183.5 s
- **Sección 7 completa (8×20.000 ref + 8×2.000 nulos + 15×1.000 potencia):** ~217.8 s
- **Total estimado corrida manual completa:** ~401.3 s (~6.69 min)
