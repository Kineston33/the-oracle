import { describe, expect, it } from 'vitest';
import { buildStationaryRobustnessScenarios } from './simulator.ts';
import { auditProfiles, independentReference, oneSpecialClosedForm, twoGroupsClosedForm } from './spectral-audit-reference.ts';
import { computeExactSequentialInclusionAndCovariance as calculate, computeSymmetricEigenvaluesJacobiWithDiagnostics as jacobi, computeManlyApproximateInclusionProbs } from './spectral.ts';

const maxDiff = (a: readonly number[], b: readonly number[]): number => Math.max(...a.map((x, i) => Math.abs(x - b[i])));

describe('Auditoría de integración espectral Wallenius', () => {
  it('cubre todos los escenarios actuales, incluidos los diez no basales', () => {
    const actual = buildStationaryRobustnessScenarios();
    expect(actual).toHaveLength(11);
    for (const scenario of actual) {
      const fixture = auditProfiles.find((p) => p.name === scenario.scenarioId);
      expect(fixture?.weights).toEqual(scenario.weights);
    }
  }, 90000);

  for (const profile of auditProfiles) {
    it(`${profile.name}: convergencia, invariantes, escala y referencia independiente`, () => {
      const coarse = calculate(profile.weights, 600);
      const fine = calculate(profile.weights, 1200);
      const scaledSmall = calculate(profile.weights.map((w) => w * 1e-100), 600);
      const scaledLarge = calculate(profile.weights.map((w) => w * 1e100), 600);
      for (const r of [coarse, fine, scaledSmall, scaledLarge]) {
        expect(r.diagnostics.converged).toBe(true);
        expect(r.diagnostics.refinements).toBeGreaterThanOrEqual(2);
        expect(r.diagnostics.maxEntryDifference).toBeLessThanOrEqual(2e-10);
        expect(r.diagnostics.lowerTailBound).toBeLessThanOrEqual(1.00001e-13);
        expect(r.diagnostics.upperTailBound).toBeLessThanOrEqual(1.00001e-13);
        expect(Math.abs(r.inclusionProbs.reduce((a, b) => a + b, 0) - 6)).toBeLessThan(2e-8);
        expect(r.eigenvalues[45]).toBeGreaterThanOrEqual(-2e-8);
        expect(r.jacobiDiagnostics.maxOffDiagonal).toBeLessThanOrEqual(1e-13);
        const trace = r.covarianceMatrix.reduce((s, row, i) => s + row[i], 0);
        expect(Math.abs(trace - r.eigenvalues.reduce((a, b) => a + b, 0))).toBeLessThan(1e-10);
        for (let i = 0; i < 46; i += 1) {
          expect(Math.abs(r.covarianceMatrix[i].reduce((a, b) => a + b, 0))).toBeLessThan(2e-8);
          for (let j = 0; j < 46; j += 1)
            expect(Math.abs(r.covarianceMatrix[i][j] - r.covarianceMatrix[j][i])).toBeLessThan(1e-14);
        }
      }
      for (const r of [coarse, scaledSmall, scaledLarge]) {
        expect(maxDiff(r.inclusionProbs, fine.inclusionProbs)).toBeLessThan(2e-9);
        expect(maxDiff(r.eigenvalues, fine.eigenvalues)).toBeLessThan(2e-8);
        for (let i = 0; i < 46; i += 1)
          expect(maxDiff(r.pairwiseProbs[i], fine.pairwiseProbs[i])).toBeLessThan(2e-9);
      }
      const manly = computeManlyApproximateInclusionProbs(profile.weights);
      expect(maxDiff(manly, computeManlyApproximateInclusionProbs(profile.weights.map((w) => w * 1e100)))).toBeLessThan(1e-12);
      if (profile.name === 'one_million' || profile.name === 'one_millionth' || profile.name === 'uniform_baseline') {
        const ref = oneSpecialClosedForm(profile.weights[0]);
        expect(Math.abs(fine.inclusionProbs[0] - ref.special)).toBeLessThan(2e-11);
        expect(Math.abs(fine.inclusionProbs[1] - ref.ordinary)).toBeLessThan(2e-11);
        expect(Math.abs(fine.pairwiseProbs[0][1] - ref.specialPair)).toBeLessThan(2e-11);
        expect(Math.abs(fine.pairwiseProbs[1][2] - ref.ordinaryPair)).toBeLessThan(2e-11);
        // Closed-form spectrum of the one-special exchangeable covariance.
        const ordinaryEigen = ref.ordinary - ref.ordinaryPair;
        const contrastEigen = 46 / 45 * ref.special * (1 - ref.special);
        const spectrum = [...Array<number>(44).fill(ordinaryEigen), contrastEigen, 0].sort((a, b) => b - a);
        expect(maxDiff(fine.eigenvalues, spectrum)).toBeLessThan(2e-10);
      } else {
        // The compactified reference uses unrelated adaptive subdivisions and full exclusion DP.
        for (const i of [0, 17, 45]) expect(Math.abs(fine.inclusionProbs[i] - independentReference(profile.weights, i))).toBeLessThan(2e-10);
        for (const [i, j] of [[0, 1], [0, 45], [17, 45]])
          expect(Math.abs(fine.pairwiseProbs[i][j] - independentReference(profile.weights, i, j))).toBeLessThan(2e-10);
      }
    }, 90000);
  }
  it('resuelve dos grupos con múltiples escalas contra el proceso discreto independiente', () => {
    for (const [n, high, low] of [[6, 1e6, 1], [40, 1, 1e-6], [23, 2, 0.5]]) {
      const w = Array.from({ length: 46 }, (_, i) => i < n ? high : low);
      const r = calculate(w, 800);
      const ref = twoGroupsClosedForm(n, high, low);
      expect(Math.abs(r.inclusionProbs[0] - ref.pHigh)).toBeLessThan(2e-10);
      expect(Math.abs(r.inclusionProbs[45] - ref.pLow)).toBeLessThan(2e-10);
      expect(Math.abs(r.pairwiseProbs[0][1] - ref.hh)).toBeLessThan(2e-10);
      expect(Math.abs(r.pairwiseProbs[0][45] - ref.hl)).toBeLessThan(2e-10);
      expect(Math.abs(r.pairwiseProbs[44][45] - ref.ll)).toBeLessThan(2e-10);
    }
  }, 90000);
  it('rechaza límites insuficientes, opciones inválidas y escalas fuera del rango admitido', () => {
    expect(() => calculate(auditProfiles[0].weights, 600, { maxSteps: 2000 })).toThrow(/no convergida/);
    expect(() => calculate(auditProfiles[0].weights, 600, { entryTolerance: 1e-15 })).toThrow(/inválidas/);
    expect(() => calculate([1e-201, ...Array(45).fill(1)])).toThrow(/no convergida/);
    expect(() => calculate([0, ...Array(45).fill(1)])).toThrow(/inválido/);
  });
  it('Jacobi informa el residual y rechaza el límite de barridos', () => {
    const matrix = [[2, 1, 0.4], [1, 3, 0.7], [0.4, 0.7, 4]];
    expect(() => jacobi(matrix, 0)).toThrow(/Jacobi no convergió: límite 0/);
    expect(() => jacobi(matrix, 1)).toThrow(/Jacobi no convergió/);
    const result = jacobi(matrix);
    expect(result.diagnostics.converged).toBe(true);
    expect(result.diagnostics.sweeps).toBeGreaterThan(0);
    expect(result.diagnostics.maxOffDiagonal).toBeLessThanOrEqual(result.diagnostics.tolerance);
    expect(result.eigenvalues.reduce((a, b) => a + b, 0)).toBeCloseTo(9, 12);
    expect(() => jacobi([[1, 1], [0, 1]])).toThrow(/simétrica/);
  });
});
