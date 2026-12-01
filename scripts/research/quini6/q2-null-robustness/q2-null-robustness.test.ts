import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { Xoshiro128StarStar } from '../q1/prng.ts';
import { sampleSixWeightedWithoutReplacementInto } from '../q2/power.ts';
import { FAMILY_A_BALL_VARIANCE } from '../q2/statistics.ts';
import {
  computeRademacherBlockWildMaxDDirect,
  computeRademacherBlockWildMaxDFast,
  computeRademacherBlockWildMaxDPrecomp,
  createBlockWildPrecomp,
  createBlockWildWorkspace,
  drawRademacherMultipliers,
  fillBlockWildPrecomp,
  fitManlyWalleniusWeightsFromSequence,
  populateBlockWildXbar,
  runWalleniusWeightEstimationValidation,
} from './alternative-calibration.ts';
import { renderQ2NullRobustnessV011Markdown } from './report.ts';
import { runQ2NullRobustnessAudit } from './run-audit.ts';
import {
  convertLegacyFamilyBDependentToPower,
  convertLegacyToNullMetrics,
  reclassifyLegacyPilotEvaluations,
  runQ2NullRobustnessV011,
} from './run-v011.ts';
import {
  assertValidSixBallSequence,
  buildStationaryRobustnessScenarios,
  classifyEpistemicSizeStatus,
  createStationaryScratch,
  generateStationarySequenceInto,
} from './simulator.ts';
import {
  computeExactSequentialInclusionAndCovariance,
  computeManlyApproximateInclusionProbs,
  computeSymmetricEigenvaluesJacobi,
  summarizeCovarianceSpectrum,
} from './spectral.ts';
import { Q2_NR_V011_PROTOCOL_VERSION, Q2_NR_V011_SCHEMA_VERSION } from './types.ts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

describe('Quini 6 Q2 Null Robustness (v0.1.1) — Matriz de covarianza exacta 46x46 y espectro (Opción B)', () => {
  it('verifica suma de inclusiones=6, suma de filas=0, traza=sum(pi*(1-pi)) y autovalor nulo en el uniforme', () => {
    const wUnif = Array.from({ length: 46 }, () => 1);
    const spUnif = summarizeCovarianceSpectrum(wUnif);
    expect(spUnif.sumInclusionProbs).toBeCloseTo(6, 7);
    expect(spUnif.zeroSumCheckMaxAbsRowSum).toBeLessThan(1e-7);
    expect(spUnif.covarianceTraceRatioVsUniform).toBeCloseTo(1, 7);
    expect(spUnif.leadingEigenvalueRatioVsUniform).toBeCloseTo(1, 7);
    expect(spUnif.effectiveSpectralDispersionRatioVsUniform).toBeCloseTo(1, 7);
    expect(Math.abs(spUnif.eigenvalues[45])).toBeLessThan(1e-7);

    const lambdaUnif = FAMILY_A_BALL_VARIANCE * (46 / 45);
    for (let k = 0; k < 45; k += 1) {
      expect(spUnif.eigenvalues[k]).toBeCloseTo(lambdaUnif, 7);
    }
  }, 60000);

  it('contrasta la matriz de covarianza exacta 46x46 y sus autovalores frente a 100.000 sorteos sintéticos', () => {
    const wSplit = Array.from({ length: 46 }, (_, i) => (i < 23 ? 2.0 : 0.5));
    const { inclusionProbs, covarianceMatrix } = computeExactSequentialInclusionAndCovariance(wSplit);
    const spSplit = summarizeCovarianceSpectrum(wSplit);
    expect(spSplit.sumInclusionProbs).toBeCloseTo(6, 6);
    expect(spSplit.zeroSumCheckMaxAbsRowSum).toBeLessThan(1e-6);
    expect(Math.abs(spSplit.eigenvalues[45])).toBeLessThan(1e-6);
    expect(spSplit.covarianceTraceRatioVsUniform).toBeLessThan(1);
    expect(spSplit.effectiveSpectralDispersionRatioVsUniform).toBeGreaterThan(1.1);

    const eigSum = spSplit.eigenvalues.reduce((a, b) => a + b, 0);
    expect(eigSum).toBeCloseTo(spSplit.covarianceTrace, 7);

    // Contraste empírico con 100.000 sorteos de sampleSixWeightedWithoutReplacementInto
    const M = 100_000;
    const rng = new Xoshiro128StarStar('spectral-mc-check-split23');
    const pool = new Uint8Array(46);
    const out = new Uint8Array(6);
    const wf = Float64Array.from(wSplit);
    const counts = new Float64Array(46);
    let pair01Count = 0;
    let pair045Count = 0;

    for (let m = 0; m < M; m += 1) {
      sampleSixWeightedWithoutReplacementInto(rng, wf, pool, out);
      let has0 = false;
      let has1 = false;
      let has45 = false;
      for (let k = 0; k < 6; k += 1) {
        const b = out[k];
        counts[b] += 1;
        if (b === 0) has0 = true;
        if (b === 1) has1 = true;
        if (b === 45) has45 = true;
      }
      if (has0 && has1) pair01Count += 1;
      if (has0 && has45) pair045Count += 1;
    }

    const empPi0 = counts[0] / M;
    const empPi45 = counts[45] / M;
    expect(Math.abs(empPi0 - inclusionProbs[0])).toBeLessThan(0.004);
    expect(Math.abs(empPi45 - inclusionProbs[45])).toBeLessThan(0.003);

    const empCov01 = pair01Count / M - empPi0 * (counts[1] / M);
    const empCov045 = pair045Count / M - empPi0 * empPi45;
    expect(Math.abs(empCov01 - covarianceMatrix[0][1])).toBeLessThan(0.003);
    expect(Math.abs(empCov045 - covarianceMatrix[0][45])).toBeLessThan(0.002);

    // Jacobi preserva la norma de Frobenius de la matriz simétrica
    const eigs = computeSymmetricEigenvaluesJacobi(covarianceMatrix);
    let frobSq = 0;
    for (let i = 0; i < 46; i += 1) {
      for (let j = 0; j < 46; j += 1) {
        frobSq += covarianceMatrix[i][j] * covarianceMatrix[i][j];
      }
    }
    const eigSqSum = eigs.reduce((a, b) => a + b * b, 0);
    expect(eigSqSum).toBeCloseTo(frobSq, 8);
  }, 60000);
});

describe('Quini 6 Q2 Null Robustness (v0.1.1) — Estimación Wallenius e identificabilidad por escala', () => {
  it('recupera razones de pesos bajo invariancia escalar y cuantifica el sesgo aproximado de Manly (1974)', () => {
    const scenarios = buildStationaryRobustnessScenarios();
    const targetIds = [
      'uniform_baseline',
      'three_balls_w3.00',
      'split_23_w2.00_23_w0.50',
      'single_extreme_w8.00',
    ];
    const selected = targetIds.map((id) => scenarios.find((s) => s.scenarioId === id)!);
    const rows = runWalleniusWeightEstimationValidation({
      specs: selected,
      rootSeed: 'unit-wallenius-recovery',
      drawCount: 1683,
      replicates: 120,
    });

    expect(rows).toHaveLength(4);
    const modRow = rows.find((r) => r.scenarioId === 'three_balls_w3.00')!;
    expect(Math.abs(modRow.relativeRatioBiasPct)).toBeLessThan(5);
    expect(modRow.maxAbsExactVsEmpiricalPiDiff).toBeLessThan(0.005);

    const extremeRow = rows.find((r) => r.scenarioId === 'single_extreme_w8.00')!;
    // Manly (1974) subestima ligeramente pi_0 en peso extremo 8:1 y sobreestima levemente la razón invertida
    expect(extremeRow.maxAbsExactVsManlyPiDiff).toBeGreaterThan(0.005);
    expect(extremeRow.estimatedRatioMean).toBeGreaterThan(7.0);
    expect(extremeRow.estimatedRatioMean).toBeLessThan(9.5);

    // Verificar invariancia a escala común: multiplicar todos los pesos por c=7.5 produce idénticas probabilidades
    const wScaled = selected[1].weights.map((w) => w * 7.5);
    const manlyBase = computeManlyApproximateInclusionProbs(selected[1].weights);
    const manlyScaled = computeManlyApproximateInclusionProbs(wScaled);
    for (let j = 0; j < 46; j += 1) {
      expect(manlyScaled[j]).toBeCloseTo(manlyBase[j], 8);
    }

    // Verificar que fitManlyWalleniusWeightsFromSequence recupera razones sobre muestra sintética larga
    const drawCount = 15_000;
    const flat = new Uint8Array(drawCount * 6);
    const views = Array.from({ length: drawCount }, (_, t) => flat.subarray(t * 6, t * 6 + 6));
    const rng = new Xoshiro128StarStar('unit-wallenius-long');
    generateStationarySequenceInto(
      rng,
      selected[2], // split_23_w2.00_23_w0.50 (ratio 4:1)
      drawCount,
      views,
      createStationaryScratch(selected[2].weights),
    );
    const fitted = fitManlyWalleniusWeightsFromSequence(flat, drawCount);
    const empRatio = fitted[0] / fitted[45];
    expect(empRatio).toBeGreaterThan(3.6);
    expect(empRatio).toBeLessThan(4.5);
  }, 60000);
});

describe('Quini 6 Q2 Null Robustness (v0.1.1) — Rademacher BWM exactitud en b={8,16,32,64} y separación de hipótesis', () => {
  it('verifica igualdad algebraica exacta entre Direct, Fast y Precomp para b=8, 16, 32 y 64', () => {
    const drawCount = 1683;
    const minSide = 250;
    const flat = new Uint8Array(drawCount * 6);
    const views = Array.from({ length: drawCount }, (_, t) => flat.subarray(t * 6, t * 6 + 6));
    const spec = buildStationaryRobustnessScenarios().find(
      (s) => s.scenarioId === 'split_23_w2.00_23_w0.50',
    )!;
    const rng = new Xoshiro128StarStar('unit-bwm-precomp-exact');
    generateStationarySequenceInto(
      rng,
      spec,
      drawCount,
      views,
      createStationaryScratch(spec.weights),
    );
    assertValidSixBallSequence(flat, drawCount);

    for (const blockSize of [8, 16, 32, 64]) {
      const ws = createBlockWildWorkspace(drawCount, blockSize);
      populateBlockWildXbar(flat, drawCount, ws.xbar);
      const pre = createBlockWildPrecomp(drawCount, blockSize, minSide);
      fillBlockWildPrecomp(flat, drawCount, blockSize, pre);

      drawRademacherMultipliers(rng, pre.numBlocks, ws.mults);
      const vDirect = computeRademacherBlockWildMaxDDirect(flat, drawCount, ws.mults, blockSize, minSide);
      const vFast = computeRademacherBlockWildMaxDFast(flat, drawCount, ws.mults, blockSize, minSide, ws);
      const vPre = computeRademacherBlockWildMaxDPrecomp(
        flat,
        drawCount,
        ws.mults,
        blockSize,
        minSide,
        pre,
        ws,
      );
      expect(vFast).toBeCloseTo(vDirect, 9);
      expect(vPre).toBeCloseTo(vDirect, 9);
    }
  }, 60000);

  it('impide mezclar escenarios dependientes en las tablas nulas de Familia B y valida clasificación epistémica', () => {
    expect(classifyEpistemicSizeStatus([0.055, 0.08], 0.05)).toBe('EVIDENCE_OF_ANTI_CONSERVATISM');
    expect(classifyEpistemicSizeStatus([0.02, 0.045], 0.05)).toBe('EVIDENCE_OF_CONSERVATISM');
    expect(classifyEpistemicSizeStatus([0.042, 0.06], 0.05)).toBe('COMPATIBLE_WITH_NOMINAL');

    // Guard sobre conversión de métricas v0.1.0 -> v0.1.1
    const sampleDepB = convertLegacyFamilyBDependentToPower({
      family: 'B_temporal_dependence',
      referenceModel: 'iid_uniform_q2_v1.0.3',
      referenceReplicates: 20000,
      evaluatedSequences: 5000,
      rejectionsAt005: 5000,
      empiricalFprAt005: 1,
      seAt005: 0,
      ci95At005: [0.9992, 1],
      classificationAt005: 'ANTI_CONSERVATIVE',
      rejectionsAt000625: 5000,
      empiricalFprAt000625: 1,
      seAt000625: 0,
      ci95At000625: [0.9992, 1],
      classificationAt000625: 'ANTI_CONSERVATIVE',
      observedStatSummary: { mean: 12, sd: 1, p95: 13.5, p99375: 14, max: 15 },
      zeroVarianceOrUndefinedPairsTotal: 0,
    });
    expect(sampleDepB.evaluationRole).toBe('ALTERNATIVE_DETECTION_POWER');
    expect(sampleDepB.classification).toBe('ALTERNATIVE_POWER');
    expect(sampleDepB.detectionRateAt005).toBe(1);
    expect('empiricalFprAt005' in sampleDepB).toBe(false);

    const sampleNullA = convertLegacyToNullMetrics({
      family: 'A_marginal_break',
      referenceModel: 'iid_uniform_q2_v1.0.3',
      referenceReplicates: 20000,
      evaluatedSequences: 5000,
      rejectionsAt005: 2188,
      empiricalFprAt005: 0.4376,
      seAt005: 0.007,
      ci95At005: [0.4239, 0.4514],
      classificationAt005: 'ANTI_CONSERVATIVE',
      rejectionsAt000625: 772,
      empiricalFprAt000625: 0.1544,
      seAt000625: 0.005,
      ci95At000625: [0.1447, 0.1647],
      classificationAt000625: 'ANTI_CONSERVATIVE',
      observedStatSummary: { mean: 80, sd: 15, p95: 110, p99375: 130, max: 160 },
      zeroVarianceOrUndefinedPairsTotal: 0,
    });
    expect(sampleNullA.evaluationRole).toBe('NULL_CALIBRATION');
    expect(sampleNullA.epistemicStatusAt005).toBe('EVIDENCE_OF_ANTI_CONSERVATISM');

    // Guard sobre reclasificación de piloto v0.1.0
    const reclassified = reclassifyLegacyPilotEvaluations([
      {
        methodId: 'unrestricted_contest_permutation',
        methodLabel: 'perm',
        familyEvaluated: 'B_temporal_dependence',
        dgpId: 'dep_stat_uniform_partial_refresh',
        dgpHypothesisClass: 'stationary_serially_dependent',
        blockSize: null,
        outerDatasets: 300,
        innerReplicates: 199,
        alpha: 0.05,
        rejections: 300,
        empiricalFpr: 1,
        se: 0,
        ci95: [0.9874, 1],
        sizeClassification: 'ANTI_CONSERVATIVE',
        exchangeabilityOrDependenceAssumptions: '...',
        empiricalFinding: '...',
      },
      {
        methodId: 'unrestricted_contest_permutation',
        methodLabel: 'perm',
        familyEvaluated: 'A_marginal_break',
        dgpId: 'dep_stat_uniform_partial_refresh',
        dgpHypothesisClass: 'stationary_serially_dependent',
        blockSize: null,
        outerDatasets: 300,
        innerReplicates: 199,
        alpha: 0.05,
        rejections: 131,
        empiricalFpr: 0.4367,
        se: 0.0286,
        ci95: [0.3817, 0.4932],
        sizeClassification: 'ANTI_CONSERVATIVE',
        exchangeabilityOrDependenceAssumptions: '...',
        empiricalFinding: '...',
      },
    ]);
    expect(reclassified.nullCalibrationRows).toHaveLength(1);
    expect(reclassified.nullCalibrationRows[0].familyEvaluated).toBe('A_marginal_break');
    expect(reclassified.powerUnderSerialDependenceRows).toHaveLength(1);
    expect(reclassified.powerUnderSerialDependenceRows[0].familyEvaluated).toBe('B_temporal_dependence');
    expect(reclassified.powerUnderSerialDependenceRows[0].epistemicOrPowerClassification).toBe(
      'ALTERNATIVE_POWER',
    );
  });

  it('ejecuta runQ2NullRobustnessV011 sobre el archivo histórico v0.1.0 real sin sobrescribir v0.1.0 y bloquea afirmaciones excesivas', async () => {
    const tmpOut = await mkdtemp(path.join(os.tmpdir(), 'q2-nr-v011-test-'));
    try {
      const res = await runQ2NullRobustnessV011({
        repoRoot: REPO_ROOT,
        outputDir: tmpOut,
        blockSensitivityOuter: 10,
        blockSensitivityInner: 19,
        walleniusFitReps: 15,
        writeArtifacts: true,
      });

      const r = res.report;
      expect(r.schemaVersion).toBe(Q2_NR_V011_SCHEMA_VERSION);
      expect(r.protocolVersion).toBe(Q2_NR_V011_PROTOCOL_VERSION);
      expect(r.v010ArtifactsModified).toBe(false);
      expect(r.originalQ2ArtifactsModified).toBe(false);
      expect(r.historicalConfirmatoryRerun).toBe(false);

      // Familia A tiene los 11 escenarios nulos; Familia B separa estrictamente 9 nulos + 2 de potencia
      expect(r.primarySimulationPreservedFromV010.familyANullCalibrationResults).toHaveLength(11);
      expect(r.primarySimulationPreservedFromV010.familyBNullCalibrationResults).toHaveLength(9);
      expect(r.primarySimulationPreservedFromV010.familyBSerialDependencePowerResults).toHaveLength(2);
      for (const row of r.primarySimulationPreservedFromV010.familyBNullCalibrationResults) {
        expect(row.spec.hypothesisClass).not.toBe('stationary_serially_dependent');
      }
      for (const row of r.primarySimulationPreservedFromV010.familyBSerialDependencePowerResults) {
        expect(row.spec.hypothesisClass).toBe('stationary_serially_dependent');
        expect(row.powerVsUniformRef.classification).toBe('ALTERNATIVE_POWER');
      }

      // Ninguna fila nula del piloto incluye Familia B bajo dependencia serial
      for (const row of r.alternativeCalibrationPilotFromV010.nullCalibrationRows) {
        const isDepFamB =
          row.familyEvaluated === 'B_temporal_dependence' &&
          row.dgpHypothesisClass === 'stationary_serially_dependent';
        expect(isDepFamB).toBe(false);
      }

      // Sensibilidad b={8,16,32,64} en 5 escenarios = 20 celdas
      expect(r.rademacherBlockSizeSensitivityStudy.cells).toHaveLength(20);
      expect(r.rademacherBlockSizeSensitivityStudy.studyStatus).toBe('EXPLORATORY_SENSITIVITY_STUDY');
      expect(r.holmBonferroniJointScope.singleContrastDoesNotImplyGlobalFwerControl).toBe(true);
      expect(r.walleniusWeightEstimationValidation.isExactFiniteSampleMle).toBe(false);
      expect(r.walleniusWeightEstimationValidation.universalBootstrapValidityClaimed).toBe(false);

      const md = renderQ2NullRobustnessV011Markdown(r);
      const rawJson = await readFile(res.jsonPath, 'utf8');
      for (const text of [md, rawJson]) {
        expect(text).not.toMatch(/maintains nominal size/i);
        expect(text).not.toMatch(/preserves nominal size across all regimes/i);
        expect(text).not.toMatch(/calibration valid/i);
        expect(text).not.toMatch(/validado empíricamente como NOMINAL/i);
        expect(text).not.toMatch(/Calibración válida/i);
        expect(text).not.toMatch(/Mantiene tamaño nominal exacto/i);
        expect(text).not.toMatch(/Mantiene el tamaño empírico cercano al nominal/i);
      }

      // También verifica ejecución sintética aislada de runQ2NullRobustnessAudit
      const mini = await runQ2NullRobustnessAudit({
        repoRoot: REPO_ROOT,
        outputDir: tmpOut,
        rootSeed: 'unit-v011-mini',
        drawCount: 160,
        evalSequencesPerScenario: 10,
        uniformRefReplicates: 15,
        scenarioRefReplicates: 10,
        outerAltDatasets: 4,
        innerAltReplicates: 19,
        blockSensitivityOuter: 4,
        blockSensitivityInner: 19,
        walleniusFitReps: 5,
        writeArtifacts: false,
      });
      expect(mini.report.primarySimulationPreservedFromV010.familyBNullCalibrationResults).toHaveLength(9);
      expect(mini.report.primarySimulationPreservedFromV010.familyBSerialDependencePowerResults).toHaveLength(2);
    } finally {
      await rm(tmpOut, { recursive: true, force: true });
    }
  }, 120000);
});
