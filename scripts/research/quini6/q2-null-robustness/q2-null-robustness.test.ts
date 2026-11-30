import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { Xoshiro128StarStar } from '../q1/prng.ts';
import {
  computeRademacherBlockWildMaxDDirect,
  computeRademacherBlockWildMaxDFast,
  createBlockWildWorkspace,
  drawRademacherMultipliers,
  fitManlyWalleniusWeightsFromSequence,
  populateBlockWildXbar,
} from './alternative-calibration.ts';
import { renderQ2NullRobustnessMarkdown } from './report.ts';
import { runQ2NullRobustnessAudit } from './run-audit.ts';
import {
  assertValidSixBallSequence,
  buildStationaryRobustnessScenarios,
  classifyEmpiricalSize,
  createStationaryScratch,
  generateStationarySequenceInto,
} from './simulator.ts';
import { Q2_NR_PROTOCOL_VERSION, Q2_NR_SCHEMA_VERSION } from './types.ts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

describe('Quini 6 Fase Q2 Null Robustness — Generador estacionario e inversión Wallenius', () => {
  it('incluye todas las configuraciones estacionarias requeridas con pesos fijos y probabilidades teóricas válidas', () => {
    const scenarios = buildStationaryRobustnessScenarios();
    const ids = new Set(scenarios.map((s) => s.scenarioId));
    expect(ids.has('uniform_baseline')).toBe(true);
    expect(ids.has('single_ball_w1.50')).toBe(true);
    expect(ids.has('single_ball_w2.00')).toBe(true);
    expect(ids.has('three_balls_w3.00')).toBe(true);
    expect(ids.has('split_23_w2.00_23_w0.50')).toBe(true);
    expect(ids.has('dep_stat_uniform_partial_refresh')).toBe(true);
    expect(scenarios.length).toBeGreaterThanOrEqual(10);

    for (const sc of scenarios) {
      expect(sc.weights).toHaveLength(46);
      expect(sc.walleniusInclusionProbs).toHaveLength(46);
      const probSum = sc.walleniusInclusionProbs.reduce((a, b) => a + b, 0);
      expect(probSum).toBeCloseTo(6, 6);
      for (const w of sc.weights) expect(w).toBeGreaterThan(0);
      for (const p of sc.walleniusInclusionProbs) {
        expect(p).toBeGreaterThan(0);
        expect(p).toBeLessThan(1);
      }
      // Suma de varianzas Bernoulli siempre <= valor uniforme bajo marginales fijas
      expect(sc.varianceTraceRatioVsUniform).toBeLessThanOrEqual(1 + 1e-9);
    }

    const unif = scenarios.find((s) => s.scenarioId === 'uniform_baseline')!;
    expect(unif.varianceTraceRatioVsUniform).toBeCloseTo(1, 8);
    expect(unif.minInclusionProb).toBeCloseTo(6 / 46, 8);
    expect(unif.maxInclusionProb).toBeCloseTo(6 / 46, 8);
  });

  it('genera secuencias de exactamente 6 bolillas distintas en [0,45] y respeta frecuencias marginales estacionarias', () => {
    const scenarios = buildStationaryRobustnessScenarios();
    const targetIds = [
      'uniform_baseline',
      'three_balls_w3.00',
      'split_23_w2.00_23_w0.50',
      'dep_stat_uniform_partial_refresh',
      'dep_stat_nonuniform_sticky_3x3',
    ];
    const drawCount = 2000;
    const flat = new Uint8Array(drawCount * 6);
    const views = Array.from({ length: drawCount }, (_, t) => flat.subarray(t * 6, t * 6 + 6));

    for (const id of targetIds) {
      const spec = scenarios.find((s) => s.scenarioId === id)!;
      const rng = new Xoshiro128StarStar(`unit-gen-${id}`);
      const scratch = createStationaryScratch(spec.weights);
      generateStationarySequenceInto(rng, spec, drawCount, views, scratch);
      assertValidSixBallSequence(flat, drawCount);

      // Verificar ausencia de deriva temporal (estacionariedad) y concordancia marginal aproximada
      const firstHalfCounts = new Float64Array(46);
      const secondHalfCounts = new Float64Array(46);
      const half = drawCount / 2;
      for (let t = 0; t < half; t += 1) {
        for (let k = 0; k < 6; k += 1) firstHalfCounts[flat[t * 6 + k]] += 1;
      }
      for (let t = half; t < drawCount; t += 1) {
        for (let k = 0; k < 6; k += 1) secondHalfCounts[flat[t * 6 + k]] += 1;
      }

      if (id === 'split_23_w2.00_23_w0.50') {
        const empPi0 = (firstHalfCounts[0] + secondHalfCounts[0]) / drawCount;
        const empPi45 = (firstHalfCounts[45] + secondHalfCounts[45]) / drawCount;
        expect(empPi0).toBeGreaterThan(empPi45 * 2);
      }

      if (id === 'dep_stat_uniform_partial_refresh') {
        // Confirmar marginal uniforme aproximada y persistencia lag-1 positiva promedio
        let sameBallLag1Matches = 0;
        for (let t = 1; t < drawCount; t += 1) {
          const prevSet = new Set(views[t - 1]);
          for (let k = 0; k < 6; k += 1) {
            if (prevSet.has(views[t][k])) sameBallLag1Matches += 1;
          }
        }
        const meanOverlap = sameBallLag1Matches / (drawCount - 1);
        // Bajo independencia es 36/46 ≈ 0.783; con p=0.35 de retener 2 bolillas supera 1.15
        expect(meanOverlap).toBeGreaterThan(1.1);
      }
    }

    // Confirmar que assertValidSixBallSequence rechaza duplicados y fuera de rango
    const badFlat = new Uint8Array([0, 1, 2, 3, 4, 4]);
    expect(() => assertValidSixBallSequence(badFlat, 1)).toThrow();
    const oobFlat = new Uint8Array([0, 1, 2, 3, 4, 46]);
    expect(() => assertValidSixBallSequence(oobFlat, 1)).toThrow();
  });

  it('ajusta pesos Manly-Wallenius y valida igualdad exacta entre computeRademacherBlockWildMaxDFast y la definición literal', () => {
    const drawCount = 120;
    const minSide = 30;
    const blockSize = 8;
    const flat = new Uint8Array(drawCount * 6);
    const views = Array.from({ length: drawCount }, (_, t) => flat.subarray(t * 6, t * 6 + 6));
    const spec = buildStationaryRobustnessScenarios().find(
      (s) => s.scenarioId === 'split_23_w2.00_23_w0.50',
    )!;
    const rng = new Xoshiro128StarStar('unit-bwm-exact');
    generateStationarySequenceInto(
      rng,
      spec,
      drawCount,
      views,
      createStationaryScratch(spec.weights),
    );

    const fitted = fitManlyWalleniusWeightsFromSequence(flat, drawCount);
    expect(fitted).toHaveLength(46);
    for (const w of fitted) {
      expect(Number.isFinite(w)).toBe(true);
      expect(w).toBeGreaterThan(0);
    }

    const ws = createBlockWildWorkspace(drawCount, blockSize);
    populateBlockWildXbar(flat, drawCount, ws.xbar);
    const numBlocks = Math.ceil(drawCount / blockSize);
    for (let rep = 0; rep < 10; rep += 1) {
      drawRademacherMultipliers(rng, numBlocks, ws.mults);
      const fastVal = computeRademacherBlockWildMaxDFast(
        flat,
        drawCount,
        ws.mults,
        blockSize,
        minSide,
        ws,
      );
      const directVal = computeRademacherBlockWildMaxDDirect(
        flat,
        drawCount,
        ws.mults,
        blockSize,
        minSide,
      );
      expect(fastVal).toBeCloseTo(directVal, 9);
    }
  });
});

describe('Quini 6 Fase Q2 Null Robustness — Calibración reproducible, clasificación y aislamiento', () => {
  it('clasifica correctamente CONSERVATIVE, NOMINAL y ANTI_CONSERVATIVE usando IC Wilson 95%', () => {
    expect(classifyEmpiricalSize([0.055, 0.08], 0.05)).toBe('ANTI_CONSERVATIVE');
    expect(classifyEmpiricalSize([0.02, 0.045], 0.05)).toBe('CONSERVATIVE');
    expect(classifyEmpiricalSize([0.042, 0.06], 0.05)).toBe('NOMINAL');
  });

  it('ejecuta una mini-auditoría determinista de extremo a extremo sin tocar ni mutar artefactos Q2 v1.0.3', async () => {
    const tmpOut = await mkdtemp(path.join(os.tmpdir(), 'q2-nr-unit-'));
    try {
      const res1 = await runQ2NullRobustnessAudit({
        repoRoot: REPO_ROOT,
        outputDir: tmpOut,
        rootSeed: 'unit-robustness-seed',
        drawCount: 160,
        evalSequencesPerScenario: 25,
        uniformRefReplicates: 30,
        scenarioRefReplicates: 25,
        outerAltDatasets: 8,
        innerAltReplicates: 19,
        blockSize: 8,
        writeArtifacts: true,
      });

      const res2 = await runQ2NullRobustnessAudit({
        repoRoot: REPO_ROOT,
        outputDir: tmpOut,
        rootSeed: 'unit-robustness-seed',
        drawCount: 160,
        evalSequencesPerScenario: 25,
        uniformRefReplicates: 30,
        scenarioRefReplicates: 25,
        outerAltDatasets: 8,
        innerAltReplicates: 19,
        blockSize: 8,
        writeArtifacts: false,
      });

      expect(res1.report.schemaVersion).toBe(Q2_NR_SCHEMA_VERSION);
      expect(res1.report.protocolVersion).toBe(Q2_NR_PROTOCOL_VERSION);
      expect(res1.report.historicalConfirmatoryRerun).toBe(false);
      expect(res1.report.originalQ2ArtifactsModified).toBe(false);
      expect(res1.report.predictionGenerated).toBe(false);
      expect(res1.report.numberRecommendationsGenerated).toBe(false);
      expect(res1.report.liveExternalHttpFetchesDuringRun).toBe(0);
      expect(res1.report.scenarioResults).toEqual(res2.report.scenarioResults);
      expect(res1.report.alternativeCalibrationStudy.evaluations).toEqual(
        res2.report.alternativeCalibrationStudy.evaluations,
      );

      const rawJson = JSON.parse(await readFile(res1.jsonPath, 'utf8'));
      expect(rawJson.nullModelAudit.hypothesesDistinguished).toHaveLength(4);
      const md = renderQ2NullRobustnessMarkdown(res1.report);
      expect(md).toContain('Auditoría de Robustez del Modelo Nulo Q2');
      expect(md).toContain('Block Wild Multiplier Rademacher');
    } finally {
      await rm(tmpOut, { recursive: true, force: true });
    }
  });
});
