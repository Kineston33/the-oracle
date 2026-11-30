import type { MonteCarloPValueEstimate } from './types.ts';

const Z_95 = 1.959963984540054;

export function computeMonteCarloPValue(
  exceedances: number,
  replicates: number,
): MonteCarloPValueEstimate {
  if (!Number.isInteger(replicates) || replicates <= 0) {
    throw new RangeError(`Cantidad de réplicas inválida: ${replicates}`);
  }
  if (!Number.isInteger(exceedances) || exceedances < 0 || exceedances > replicates) {
    throw new RangeError(`Excedencias fuera de rango [0, ${replicates}]: ${exceedances}`);
  }

  // Valor p de Monte Carlo con corrección plus-one de Phipson & Smyth (2010): (1 + B) / (R + 1)
  const pValue = (1 + exceedances) / (replicates + 1);

  // Incertidumbre Monte Carlo sobre los datos binomiales reales observados: B éxitos en R réplicas
  const exceedanceRate = exceedances / replicates;
  const standardError = Math.sqrt((exceedanceRate * (1 - exceedanceRate)) / replicates);

  // Intervalo de confianza de Wilson al 95% sobre B éxitos en R réplicas (sin pseudoconteo plus-one)
  const z2 = Z_95 * Z_95;
  const denom = 1 + z2 / replicates;
  const center = (exceedanceRate + z2 / (2 * replicates)) / denom;
  const half =
    (Z_95 *
      Math.sqrt(
        (exceedanceRate * (1 - exceedanceRate)) / replicates + z2 / (4 * replicates * replicates),
      )) /
    denom;

  const ciLow = exceedances === 0 ? 0 : Math.max(0, Math.min(1, center - half));
  const ciHigh = exceedances === replicates ? 1 : Math.max(0, Math.min(1, center + half));

  return {
    replicates,
    exceedances,
    pValue,
    exceedanceRate,
    standardError,
    ci95: [ciLow, ciHigh],
    ciMethod: 'wilson_95',
  };
}

function validatePValues(pValues: readonly number[]): void {
  for (let i = 0; i < pValues.length; i += 1) {
    const p = pValues[i];
    if (!Number.isFinite(p) || p < 0 || p > 1) {
      throw new RangeError(`Valor p inválido en índice ${i}: ${String(p)}`);
    }
  }
}

export function applyHolmBonferroni(pValues: readonly number[]): number[] {
  const m = pValues.length;
  if (m === 0) return [];
  validatePValues(pValues);
  const indexed = pValues.map((p, index) => ({ p, index })).sort((a, b) => a.p - b.p);
  const adjusted = new Array<number>(m);

  let runningMax = 0;
  for (let rank = 0; rank < m; rank += 1) {
    const rawAdj = (m - rank) * indexed[rank].p;
    runningMax = Math.min(1, Math.max(runningMax, rawAdj));
    adjusted[indexed[rank].index] = runningMax;
  }
  return adjusted;
}

export function applyBenjaminiHochberg(pValues: readonly number[]): number[] {
  const m = pValues.length;
  if (m === 0) return [];
  validatePValues(pValues);
  const indexed = pValues.map((p, index) => ({ p, index })).sort((a, b) => a.p - b.p);
  const adjusted = new Array<number>(m);

  let runningMin = 1;
  for (let rank = m - 1; rank >= 0; rank -= 1) {
    const rawAdj = (m / (rank + 1)) * indexed[rank].p;
    runningMin = Math.min(runningMin, Math.min(1, rawAdj));
    adjusted[indexed[rank].index] = runningMin;
  }
  return adjusted;
}

export function computeByHarmonicFactor(m: number): number {
  if (!Number.isInteger(m) || m < 0) {
    throw new RangeError(`Cantidad de hipótesis inválida para factor armónico c(m): ${m}`);
  }
  let sum = 0;
  for (let i = 1; i <= m; i += 1) {
    sum += 1 / i;
  }
  return sum;
}

export function applyBenjaminiYekutieli(pValues: readonly number[]): number[] {
  const m = pValues.length;
  if (m === 0) return [];
  validatePValues(pValues);
  const cM = computeByHarmonicFactor(m);
  const indexed = pValues.map((p, index) => ({ p, index })).sort((a, b) => a.p - b.p);
  const adjusted = new Array<number>(m);

  let runningMin = 1;
  for (let rank = m - 1; rank >= 0; rank -= 1) {
    const rawAdj = ((m * cM) / (rank + 1)) * indexed[rank].p;
    runningMin = Math.min(runningMin, Math.min(1, rawAdj));
    adjusted[indexed[rank].index] = runningMin;
  }
  return adjusted;
}
