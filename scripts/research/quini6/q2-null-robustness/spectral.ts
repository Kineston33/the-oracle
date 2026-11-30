import { FAMILY_A_BALL_VARIANCE } from '../q2/statistics.ts';

export interface ExactCovarianceSpectrumSummary {
  /** Suma de probabilidades de inclusión exactas (debe ser 6.000000). */
  sumInclusionProbs: number;
  /** Probabilidades marginales exactas bajo muestreo secuencial ponderado sin reemplazo (Wallenius/Plackett-Luce). */
  exactInclusionProbs: number[];
  /** Aproximación cerrada de Manly (1974): pi_j ≈ 1 - u^{w_j}. */
  manlyApproxInclusionProbs: number[];
  /** Desviación absoluta máxima entre probabilidad exacta y aproximación de Manly (1974). */
  maxAbsManlyInclusionError: number;
  /** Traza exacta tr(Sigma) = sum_j pi_j (1 - pi_j). */
  covarianceTrace: number;
  /** Razón tr(Sigma) / (46 * p0 * (1 - p0)) respecto del uniforme. */
  covarianceTraceRatioVsUniform: number;
  /** Autovalores reales de la matriz de covarianza exacta 46x46 ordenados descendentemente (lambda_46 ≈ 0). */
  eigenvalues: number[];
  /** Autovalor máximo lambda_1 normalizado por lambda_unif = (46/45) * p0*(1-p0). */
  leadingEigenvalueRatioVsUniform: number;
  /** Razón espectral exacta sum_{k=1}^{45} lambda_k^2 / (45 * lambda_unif^2) de los 45 autovalores no nulos de Sigma. */
  effectiveSpectralDispersionRatioVsUniform: number;
  /** Máximo valor absoluto de sum_j Sigma_{i,j} (control numérico: debe ser ≈ 0 porque sum_j X_j = 6). */
  zeroSumCheckMaxAbsRowSum: number;
}

/**
 * Aproximación asintótica clásica de Manly (1974): sum_{j=0}^{45} (1 - u^{w_j}) = 6.
 * Es asintóticamente exacta cuando M -> inf, pero introduce un sesgo pequeño para M=46, k=6
 * bajo razones de peso extremas.
 */
export function computeManlyApproximateInclusionProbs(weights: readonly number[]): number[] {
  validateWeights46(weights);
  let lo = 1e-12;
  let hi = 1 - 1e-12;
  for (let iter = 0; iter < 100; iter += 1) {
    const mid = 0.5 * (lo + hi);
    let expectedSum = 0;
    for (let j = 0; j < 46; j += 1) {
      expectedSum += 1 - Math.pow(mid, weights[j]);
    }
    if (expectedSum > 6) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const uStar = 0.5 * (lo + hi);
  return weights.map((w) => 1 - Math.pow(uStar, w));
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

/**
 * Calcula las probabilidades de inclusión marginales exactas pi_i = P(i in S),
 * las inclusiones conjuntas por pares pi_{i,j} = P(i,j in S) y la matriz de covarianza
 * exacta 46x46 Cov(X_i, X_j) = pi_{i,j} - pi_i * pi_j del muestreador secuencial sin reemplazo
 * mediante representación de estadísticas de orden exponenciales (E_m ~ Exp(w_m)) e integración
 * compuesta de Simpson con programación dinámica prefijo/sufijo sin divisiones inestables.
 */
export function computeExactSequentialInclusionAndCovariance(
  weights: readonly number[],
  simpsonSteps: number = 1200,
): { inclusionProbs: number[]; pairwiseProbs: number[][]; covarianceMatrix: number[][] } {
  validateWeights46(weights);
  const steps = simpsonSteps % 2 === 0 ? simpsonSteps : simpsonSteps + 1;

  let sumW = 0;
  for (let j = 0; j < 46; j += 1) sumW += weights[j];
  const meanW = sumW / 46;
  const tMax = 5 / meanW;
  const h = tMax / steps;

  const pi = new Float64Array(46);
  const pi2 = Array.from({ length: 46 }, () => new Float64Array(46));
  const dpPref = Array.from({ length: 47 }, () => new Float64Array(7));
  const dpSuff = Array.from({ length: 47 }, () => new Float64Array(7));
  const dpNoI = new Float64Array(7);
  const dpNoIJ = new Float64Array(5);
  const qs = new Float64Array(46);
  const ps = new Float64Array(46);

  for (let step = 0; step <= steps; step += 1) {
    const t = step * h;
    const wSimp = step === 0 || step === steps ? 1 : step % 2 === 1 ? 4 : 2;
    const mult = (wSimp * h) / 3;

    for (let m = 0; m < 46; m += 1) {
      const q = Math.exp(-weights[m] * t);
      qs[m] = q;
      ps[m] = 1 - q;
    }

    dpPref[0].fill(0);
    dpPref[0][0] = 1;
    for (let m = 0; m < 46; m += 1) {
      const q = qs[m];
      const p = ps[m];
      dpPref[m + 1][0] = dpPref[m][0] * q;
      for (let k = 1; k <= 6; k += 1) {
        dpPref[m + 1][k] = dpPref[m][k] * q + dpPref[m][k - 1] * p;
      }
    }

    let tailProb = 0;
    for (let k = 0; k <= 5; k += 1) tailProb += dpPref[46][k];
    if (tailProb < 1e-16 && step > 10) break;

    dpSuff[46].fill(0);
    dpSuff[46][0] = 1;
    for (let m = 45; m >= 0; m -= 1) {
      const q = qs[m];
      const p = ps[m];
      dpSuff[m][0] = dpSuff[m + 1][0] * q;
      for (let k = 1; k <= 6; k += 1) {
        dpSuff[m][k] = dpSuff[m + 1][k] * q + dpSuff[m + 1][k - 1] * p;
      }
    }

    for (let i = 0; i < 46; i += 1) {
      const qi = qs[i];
      const piM = ps[i];
      const wi = weights[i];

      dpNoI.fill(0);
      for (let a = 0; a <= 6; a += 1) {
        for (let b = 0; b <= 6 - a; b += 1) {
          dpNoI[a + b] += dpPref[i][a] * dpSuff[i + 1][b];
        }
      }

      let sumLe5 = 0;
      for (let k = 0; k <= 5; k += 1) sumLe5 += dpNoI[k];
      pi[i] += mult * wi * qi * sumLe5;

      for (let j = i + 1; j < 46; j += 1) {
        const qj = qs[j];
        const pjM = ps[j];
        const wj = weights[j];

        if (qj >= 0.1) {
          dpNoIJ[0] = dpNoI[0] / qj;
          for (let k = 1; k <= 4; k += 1) {
            dpNoIJ[k] = (dpNoI[k] - pjM * dpNoIJ[k - 1]) / qj;
          }
        } else {
          dpNoIJ.fill(0);
          dpNoIJ[0] = 1;
          for (let m = 0; m < 46; m += 1) {
            if (m === i || m === j) continue;
            const qm = qs[m];
            const pm = ps[m];
            for (let k = 4; k >= 1; k -= 1) {
              dpNoIJ[k] = dpNoIJ[k] * qm + dpNoIJ[k - 1] * pm;
            }
            dpNoIJ[0] *= qm;
          }
        }

        let sumLe4 = 0;
        for (let k = 0; k <= 4; k += 1) sumLe4 += dpNoIJ[k];
        pi2[i][j] += mult * (wi * qi * pjM + wj * qj * piM) * sumLe4;
      }
    }
  }

  const inclusionProbs = Array.from(pi);
  const pairwiseProbs = Array.from({ length: 46 }, (_, i) =>
    Array.from({ length: 46 }, (__, j) => {
      if (i === j) return inclusionProbs[i];
      return i < j ? pi2[i][j] : pi2[j][i];
    }),
  );
  const covarianceMatrix = Array.from({ length: 46 }, (_, i) =>
    Array.from({ length: 46 }, (__, j) => pairwiseProbs[i][j] - inclusionProbs[i] * inclusionProbs[j]),
  );

  return { inclusionProbs, pairwiseProbs, covarianceMatrix };
}

/**
 * Diagonalización simétrica de Jacobi para extraer todos los autovalores reales
 * ordenados descendentemente sin dependencias externas.
 */
export function computeSymmetricEigenvaluesJacobi(
  matrix: readonly (readonly number[])[],
  maxSweeps: number = 60,
): number[] {
  const n = matrix.length;
  const A = matrix.map((row) => Float64Array.from(row));

  for (let sweep = 0; sweep < maxSweeps; sweep += 1) {
    let maxOff = 0;
    for (let p = 0; p < n; p += 1) {
      for (let q = p + 1; q < n; q += 1) {
        const v = Math.abs(A[p][q]);
        if (v > maxOff) maxOff = v;
      }
    }
    if (maxOff < 1e-13) break;

    for (let p = 0; p < n; p += 1) {
      for (let q = p + 1; q < n; q += 1) {
        const g = A[p][q];
        if (Math.abs(g) < 1e-15) continue;
        const app = A[p][p];
        const aqq = A[q][q];
        const tau = (aqq - app) / (2 * g);
        const t =
          tau >= 0
            ? 1 / (tau + Math.sqrt(1 + tau * tau))
            : -1 / (-tau + Math.sqrt(1 + tau * tau));
        const c = 1 / Math.sqrt(1 + t * t);
        const s = t * c;
        A[p][p] = app - t * g;
        A[q][q] = aqq + t * g;
        A[p][q] = 0;
        A[q][p] = 0;

        for (let r = 0; r < n; r += 1) {
          if (r === p || r === q) continue;
          const arp = A[r][p];
          const arq = A[r][q];
          const nrp = c * arp - s * arq;
          const nrq = s * arp + c * arq;
          A[r][p] = nrp;
          A[p][r] = nrp;
          A[r][q] = nrq;
          A[q][r] = nrq;
        }
      }
    }
  }

  return Array.from({ length: n }, (_, i) => A[i][i]).sort((a, b) => b - a);
}

export function summarizeCovarianceSpectrum(
  weights: readonly number[],
): ExactCovarianceSpectrumSummary {
  const { inclusionProbs, covarianceMatrix } = computeExactSequentialInclusionAndCovariance(weights);
  const manlyApproxInclusionProbs = computeManlyApproximateInclusionProbs(weights);
  const eigenvalues = computeSymmetricEigenvaluesJacobi(covarianceMatrix);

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
  };
}
