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

  const n = replicates + 1;
  const pValue = (1 + exceedances) / n;
  const standardError = Math.sqrt((pValue * (1 - pValue)) / n);

  // Wilson score 95% interval over effective plus-one proportion (1 + B) / (R + 1)
  const z2 = Z_95 * Z_95;
  const denom = 1 + z2 / n;
  const center = (pValue + z2 / (2 * n)) / denom;
  const half = (Z_95 * Math.sqrt((pValue * (1 - pValue)) / n + z2 / (4 * n * n))) / denom;

  return {
    replicates,
    exceedances,
    pValue,
    standardError,
    ci95: [Math.max(0, center - half), Math.min(1, center + half)],
    ciMethod: 'wilson_95',
  };
}

export function applyHolmBonferroni(pValues: readonly number[]): number[] {
  const m = pValues.length;
  if (m === 0) return [];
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
