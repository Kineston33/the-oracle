import { FAMILY_A_BALL_VARIANCE } from '../q2/statistics.ts';

export interface ExactCovarianceSpectrumSummary {
  /** Suma de aproximaciones numéricas de inclusión (debe ser 6.000000). */
  sumInclusionProbs: number;
  /** Aproximaciones numéricas de las probabilidades marginales bajo muestreo secuencial ponderado sin reemplazo (Wallenius/Plackett-Luce). */
  exactInclusionProbs: number[];
  /** Aproximación cerrada de Manly (1974): pi_j ≈ 1 - u^{w_j}. */
  manlyApproxInclusionProbs: number[];
  /** Desviación absoluta máxima entre probabilidad exacta y aproximación de Manly (1974). */
  maxAbsManlyInclusionError: number;
  /** Traza numérica tr(Sigma) = sum_j pi_j (1 - pi_j). */
  covarianceTrace: number;
  /** Razón tr(Sigma) / (46 * p0 * (1 - p0)) respecto del uniforme. */
  covarianceTraceRatioVsUniform: number;
  /** Autovalores reales de la matriz de covarianza numérica 46x46 ordenados descendentemente (lambda_46 ≈ 0). */
  eigenvalues: number[];
  /** Autovalor máximo lambda_1 normalizado por lambda_unif = (46/45) * p0*(1-p0). */
  leadingEigenvalueRatioVsUniform: number;
  /** Razón espectral numérica sum_{k=1}^{45} lambda_k^2 / (45 * lambda_unif^2) de los 45 autovalores no nulos de Sigma. */
  effectiveSpectralDispersionRatioVsUniform: number;
  /** Máximo valor absoluto de sum_j Sigma_{i,j} (control numérico: debe ser ≈ 0 porque sum_j X_j = 6). */
  zeroSumCheckMaxAbsRowSum: number;
  integrationDiagnostics: IntegrationDiagnostics;
  jacobiDiagnostics: JacobiDiagnostics;
}

/**
 * Aproximación asintótica clásica de Manly (1974): sum_{j=0}^{45} (1 - u^{w_j}) = 6.
 * Es asintóticamente exacta cuando M -> inf, pero introduce un sesgo pequeño para M=46, k=6
 * bajo razones de peso extremas.
 */
export function computeManlyApproximateInclusionProbs(weights: readonly number[]): number[] {
  validateWeights46(weights);
  // Work in dimensionless time, not u itself: this is scale invariant and
  // avoids losing 1-u when all the original weights are very large or small.
  const scale = Math.max(...weights);
  const w = weights.map((value) => value / scale);
  if (w.some((value) => value === 0)) throw new Error('Pesos fuera del rango numérico para Manly.');
  const sumAt = (t: number): number => w.reduce((sum, value) => sum - Math.expm1(-value * t), 0);
  let hi = 1;
  while (sumAt(hi) < 6) {
    hi *= 2;
    if (!Number.isFinite(hi)) throw new Error('No converge la aproximación Manly en rango finito.');
  }
  let lo = 0;
  for (let iter = 0; iter < 100; iter += 1) {
    const mid = lo + (hi - lo) / 2;
    if (sumAt(mid) < 6) lo = mid;
    else hi = mid;
  }
  const t = lo + (hi - lo) / 2;
  return w.map((value) => -Math.expm1(-value * t));
}

export function validateWeights46(weights: readonly number[]): void {
  if (weights.length !== 46) {
    throw new Error(`Se esperaban 46 pesos; recibidos ${weights.length}.`);
  }
  for (let j = 0; j < 46; j += 1) {
    if (!Number.isFinite(weights[j]) || weights[j] <= 0) {
      throw new Error(`Peso inválido en bolilla ${j}: ${weights[j]}.`);
    }
  }
}

/** Numerical estimates, not interval-arithmetic certificates. See the technical audit. */
export interface IntegrationDiagnostics {
  converged: true;
  convergenceCriterion: 'TWO_REFINEMENTS_EMPIRICAL_NOT_CERTIFIED';
  steps: number;
  refinements: number;
  maxEntryDifference: number;
  refinementDifferences: number[];
  entryTolerance: number;
  lowerTailBound: number;
  upperTailBound: number;
  logTimeMin: number;
  logTimeMax: number;
}
export interface IntegrationOptions {
  entryTolerance?: number;
  tailTolerance?: number;
  maxSteps?: number;
}

/**
 * Legacy API name: this computes a numerical approximation to the exact
 * exponential-race integrals, NOT a certified exact numerical value.
 * Exponential-race integrals, Simpson quadrature on log(time). The omitted
 * tails have analytical bounds; quadrature error is assessed empirically on
 * EVERY marginal and pair, over two successive doublings. This is not a
 * rigorous floating-point enclosure. Failure to meet any check throws.
 */
export function computeExactSequentialInclusionAndCovariance(
  weights: readonly number[],
  simpsonSteps = 1200,
  options: IntegrationOptions = {},
): { inclusionProbs: number[]; pairwiseProbs: number[][]; covarianceMatrix: number[][]; diagnostics: IntegrationDiagnostics; eigenvalues: number[]; jacobiDiagnostics: JacobiDiagnostics } {
  validateWeights46(weights);
  const tolerance = options.entryTolerance ?? 2e-10;
  const tailTolerance = options.tailTolerance ?? 1e-13;
  const maxSteps = options.maxSteps ?? 38400;
  if (!Number.isFinite(tolerance) || tolerance < 1e-13 || tolerance > 1e-6 ||
      !Number.isFinite(tailTolerance) || tailTolerance < 1e-15 || tailTolerance > tolerance / 10 ||
      !Number.isSafeInteger(simpsonSteps) || simpsonSteps < 2 ||
      !Number.isSafeInteger(maxSteps) || maxSteps < 8) {
    throw new Error('Opciones de integración inválidas o tolerancias fuera del rango permitido.');
  }
  const scale = Math.max(...weights);
  const w = weights.map((value) => value / scale);
  if (w.some((value) => value < 1e-200)) {
    throw new Error('Integración no convergida: razón mínima de pesos menor que 1e-200.');
  }
  const total = w.reduce((a, b) => a + b, 0);
  const slow41 = [...w].sort((a, b) => a - b).slice(0, 41).reduce((a, b) => a + b, 0);
  // P(T_6 > t) <= C(46,41) exp(-t * sum(41 smallest rates)).
  const logChoose = Math.log(1370754); // C(46,5)
  const tMin = tailTolerance / total;
  const tMax = (logChoose + Math.log(1 / tailTolerance)) / slow41;
  const xMin = Math.log(tMin);
  const xMax = Math.log(tMax);
  if (!Number.isFinite(xMin) || !Number.isFinite(xMax) || xMax <= xMin) {
    throw new Error('Integración no convergida: intervalo numérico inválido.');
  }
  const upperBound = Math.exp(logChoose - tMax * slow41);

  // Compute the Poisson-binomial probabilities by positive convolutions,
  // avoiding polynomial division and its catastrophic cancellation.
  const integrate = (steps: number): Float64Array => {
    const result = new Float64Array(46 + 46 * 46);
    const pref = Array.from({ length: 47 }, () => new Float64Array(6));
    const suff = Array.from({ length: 47 }, () => new Float64Array(6));
    const middle = new Float64Array(5);
    const left = new Float64Array(5);
    const q = new Float64Array(46);
    const p = new Float64Array(46);
    const density = new Float64Array(46);
    const h = (xMax - xMin) / steps;
    for (let step = 0; step <= steps; step += 1) {
      const t = Math.exp(xMin + step * h);
      const mult = (step === 0 || step === steps ? 1 : step % 2 ? 4 : 2) * h / 3;
      for (let i = 0; i < 46; i += 1) {
        const z = w[i] * t;
        q[i] = Math.exp(-z);
        p[i] = -Math.expm1(-z);
        density[i] = z * q[i]; // w_i exp(-w_i t) dt/dx
      }
      pref[0].fill(0); pref[0][0] = 1;
      for (let i = 0; i < 46; i += 1) {
        pref[i + 1][0] = pref[i][0] * q[i];
        for (let k = 1; k <= 5; k += 1) pref[i + 1][k] = pref[i][k] * q[i] + pref[i][k - 1] * p[i];
      }
      suff[46].fill(0); suff[46][0] = 1;
      for (let i = 45; i >= 0; i -= 1) {
        suff[i][0] = suff[i + 1][0] * q[i];
        for (let k = 1; k <= 5; k += 1) suff[i][k] = suff[i + 1][k] * q[i] + suff[i + 1][k - 1] * p[i];
      }
      for (let i = 0; i < 46; i += 1) {
        let marginal = 0;
        for (let a = 0; a <= 5; a += 1)
          for (let b = 0; b <= 5 - a; b += 1) marginal += pref[i][a] * suff[i + 1][b];
        result[i] += mult * density[i] * marginal;
        middle.fill(0); middle[0] = 1;
        for (let j = i + 1; j < 46; j += 1) {
          for (let a = 0; a <= 4; a += 1) {
            let v = 0;
            for (let b = 0; b <= a; b += 1) v += pref[i][b] * middle[a - b];
            left[a] = v;
          }
          let joint = 0;
          for (let a = 0; a <= 4; a += 1)
            for (let b = 0; b <= 4 - a; b += 1) joint += left[a] * suff[j + 1][b];
          result[46 + i * 46 + j] += mult * (density[i] * p[j] + density[j] * p[i]) * joint;
          for (let k = 4; k >= 1; k -= 1) middle[k] = middle[k] * q[j] + middle[k - 1] * p[j];
          middle[0] *= q[j];
        }
      }
    }
    return result;
  };
  // Bound the initial spacing to resolve distinct exponential time scales.
  let steps = Math.max(simpsonSteps, Math.ceil((xMax - xMin) / 0.1));
  steps += steps % 2;
  if (steps * 4 > maxSteps) throw new Error('Integración no convergida: límite de pasos insuficiente para dos refinamientos.');
  let previous = integrate(steps);
  let consecutive = 0;
  let delta = Infinity;
  let refinements = 0;
  const refinementDifferences: number[] = [];
  while (steps * 2 <= maxSteps) {
    steps *= 2;
    const current = integrate(steps);
    delta = 0;
    for (let i = 0; i < current.length; i += 1) {
      if (!Number.isFinite(current[i])) throw new Error('Integración no convergida: resultado no finito.');
      delta = Math.max(delta, Math.abs(current[i] - previous[i]));
    }
    refinements += 1;
    refinementDifferences.push(delta);
    consecutive = delta <= tolerance ? consecutive + 1 : 0;
    previous = current;
    if (consecutive >= 2) break;
  }
  if (consecutive < 2) throw new Error(`Integración no convergida: límite ${maxSteps}, diferencia ${delta}.`);
  const inclusionProbs = Array.from(previous.slice(0, 46));
  const pairwiseProbs = Array.from({ length: 46 }, (_, i) => Array.from({ length: 46 }, (_, j) =>
    i === j ? inclusionProbs[i] : i < j ? previous[46 + i * 46 + j] : previous[46 + j * 46 + i]));
  const covarianceMatrix = pairwiseProbs.map((row, i) => row.map((v, j) => v - inclusionProbs[i] * inclusionProbs[j]));
  const sum = inclusionProbs.reduce((a, b) => a + b, 0);
  const maxRow = Math.max(...covarianceMatrix.map((row) => Math.abs(row.reduce((a, b) => a + b, 0))));
  const invariantTolerance = Math.max(2e-8, 200 * tolerance);
  if (Math.abs(sum - 6) > invariantTolerance || maxRow > invariantTolerance ||
      inclusionProbs.some((v) => v < -invariantTolerance || v > 1 + invariantTolerance)) {
    throw new Error(`Integración no convergida: invariantes fallidas (suma ${sum}, filas ${maxRow}).`);
  }
  const jacobi = computeSymmetricEigenvaluesJacobiWithDiagnostics(covarianceMatrix);
  const trace = covarianceMatrix.reduce((sum, row, i) => sum + row[i], 0);
  const eigenSum = jacobi.eigenvalues.reduce((a, b) => a + b, 0);
  if (jacobi.eigenvalues[45] < -invariantTolerance || Math.abs(trace - eigenSum) > invariantTolerance) {
    throw new Error(`Integración no convergida: espectro inválido (mínimo ${jacobi.eigenvalues[45]}, diferencia de traza ${trace - eigenSum}).`);
  }
  return { inclusionProbs, pairwiseProbs, covarianceMatrix, eigenvalues: jacobi.eigenvalues, jacobiDiagnostics: jacobi.diagnostics, diagnostics: {
    converged: true, convergenceCriterion: 'TWO_REFINEMENTS_EMPIRICAL_NOT_CERTIFIED', steps, refinements, maxEntryDifference: delta, refinementDifferences, entryTolerance: tolerance,
    lowerTailBound: total * tMin, upperTailBound: upperBound, logTimeMin: xMin, logTimeMax: xMax,
  } };
}

export interface JacobiDiagnostics { converged: true; sweeps: number; maxOffDiagonal: number; tolerance: number }
export function computeSymmetricEigenvaluesJacobiWithDiagnostics(
  matrix: readonly (readonly number[])[], maxSweeps = 60, tolerance = 1e-13,
): { eigenvalues: number[]; diagnostics: JacobiDiagnostics } {
  const n = matrix.length;
  if (!Number.isSafeInteger(maxSweeps) || maxSweeps < 0 || !Number.isFinite(tolerance) || tolerance <= 0 ||
      matrix.some((row) => row.length !== n || row.some((v) => !Number.isFinite(v)))) {
    throw new Error('Entrada inválida para Jacobi.');
  }
  for (let i = 0; i < n; i += 1) for (let j = i + 1; j < n; j += 1)
    if (Math.abs(matrix[i][j] - matrix[j][i]) > tolerance) throw new Error('Matriz no simétrica para Jacobi.');
  const A = matrix.map((row) => Float64Array.from(row));
  const offMax = (): number => {
    let max = 0;
    for (let i = 0; i < n; i += 1) for (let j = i + 1; j < n; j += 1) max = Math.max(max, Math.abs(A[i][j]));
    return max;
  };
  let sweeps = 0;
  let maxOff = offMax();
  while (maxOff > tolerance && sweeps < maxSweeps) {
    for (let p = 0; p < n; p += 1) for (let q = p + 1; q < n; q += 1) {
      const g = A[p][q];
      if (Math.abs(g) <= tolerance / (2 * Math.max(1, n))) continue;
      const app = A[p][p]; const aqq = A[q][q];
      const tau = (aqq - app) / (2 * g);
      const t = Number.isFinite(tau) ? Math.sign(tau || 1) / (Math.abs(tau) + Math.hypot(1, tau)) : 0;
      const c = 1 / Math.hypot(1, t); const sn = t * c;
      A[p][p] = app - t * g; A[q][q] = aqq + t * g;
      A[p][q] = 0; A[q][p] = 0;
      for (let r = 0; r < n; r += 1) {
        if (r === p || r === q) continue;
        const arp = A[r][p]; const arq = A[r][q];
        A[r][p] = A[p][r] = c * arp - sn * arq;
        A[r][q] = A[q][r] = sn * arp + c * arq;
      }
    }
    sweeps += 1;
    maxOff = offMax();
  }
  if (maxOff > tolerance) throw new Error(`Jacobi no convergió: límite ${maxSweeps} barridos, máximo fuera de diagonal ${maxOff}, tolerancia ${tolerance}.`);
  return { eigenvalues: Array.from({ length: n }, (_, i) => A[i][i]).sort((a, b) => b - a),
    diagnostics: { converged: true, sweeps, maxOffDiagonal: maxOff, tolerance } };
}

export function computeSymmetricEigenvaluesJacobi(matrix: readonly (readonly number[])[], maxSweeps = 60): number[] {
  return computeSymmetricEigenvaluesJacobiWithDiagnostics(matrix, maxSweeps).eigenvalues;
}

export function summarizeCovarianceSpectrum(
  weights: readonly number[],
): ExactCovarianceSpectrumSummary {
  const { inclusionProbs, covarianceMatrix, eigenvalues, diagnostics, jacobiDiagnostics } = computeExactSequentialInclusionAndCovariance(weights);
  const manlyApproxInclusionProbs = computeManlyApproximateInclusionProbs(weights);

  let sumInclusionProbs = 0;
  let covarianceTrace = 0;
  let maxAbsManlyInclusionError = 0;
  let zeroSumCheckMaxAbsRowSum = 0;

  for (let i = 0; i < 46; i += 1) {
    sumInclusionProbs += inclusionProbs[i];
    covarianceTrace += covarianceMatrix[i][i];
    const diffManly = Math.abs(inclusionProbs[i] - manlyApproxInclusionProbs[i]);
    if (diffManly > maxAbsManlyInclusionError) maxAbsManlyInclusionError = diffManly;
    let rowSum = 0;
    for (let j = 0; j < 46; j += 1) rowSum += covarianceMatrix[i][j];
    if (Math.abs(rowSum) > zeroSumCheckMaxAbsRowSum) zeroSumCheckMaxAbsRowSum = Math.abs(rowSum);
  }

  const uniformTrace = 46 * FAMILY_A_BALL_VARIANCE;
  const lambdaUniform = FAMILY_A_BALL_VARIANCE * (46 / 45);
  let sumEigSq = 0;
  for (let k = 0; k < 45; k += 1) {
    sumEigSq += eigenvalues[k] * eigenvalues[k];
  }

  return {
    sumInclusionProbs,
    exactInclusionProbs: inclusionProbs,
    manlyApproxInclusionProbs,
    maxAbsManlyInclusionError,
    covarianceTrace,
    covarianceTraceRatioVsUniform: covarianceTrace / uniformTrace,
    eigenvalues,
    leadingEigenvalueRatioVsUniform: eigenvalues[0] / lambdaUniform,
    effectiveSpectralDispersionRatioVsUniform: sumEigSq / (45 * lambdaUniform * lambdaUniform),
    zeroSumCheckMaxAbsRowSum,
    integrationDiagnostics: diagnostics,
    jacobiDiagnostics,
  };
}
