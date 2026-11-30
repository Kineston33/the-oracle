import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

import { Xoshiro128StarStar } from '../q1/prng.ts';
import { loadAndValidateQ2Inputs } from './input.ts';
import { runCalibrationAndPowerSuite } from './power.ts';
import {
  buildQ2AuditReport,
  renderQ2PilotBenchmarkMarkdown,
  renderQ2ProtocolImplementationMarkdown,
  renderQ2ReportMarkdown,
} from './report.ts';
import { evaluateAndRunQ2Sensitivity } from './sensitivity.ts';
import { generateUniformNullSequenceInto, runAllPrimaryQ2Contrasts } from './simulation.ts';
import {
  computeBlockCSeriesPairOverlaps,
  computeFamilyAMaxDFast,
  computeFamilyBMaxAbsZFast,
  computeFamilyDTemporalEvolution,
  createFamilyAWorkspace,
  createFamilyBWorkspace,
} from './statistics.ts';
import type { Q2AuditReport, Q2PilotBenchmarkReport } from './types.ts';
import {
  Q2_DEFAULT_CALIBRATION_NULL_DATASETS,
  Q2_DEFAULT_MC_REPLICATES,
  Q2_DEFAULT_OUTPUT_DIR,
  Q2_DEFAULT_POWER_REPLICATES,
  Q2_DEFAULT_SEED,
  Q2_FAMILY_A_MIN_SIDE_DRAWS,
  Q2_FAMILY_B_MAX_LAG,
  Q2_PILOT_OUTPUT_DIR,
  Q2_PROTOCOL_VERSION,
  Q2_SCHEMA_VERSION,
} from './types.ts';

export interface Q2CliOptions {
  help: boolean;
  pilot: boolean;
  writeProtocolDocOnly: boolean;
  outputDir?: string;
  pilotSeed?: string;
  pilotReplicates: number;
  pilotNulls: number;
  pilotPower: number;
}

function parsePositiveInt(flag: string, value: string | undefined): number {
  if (!value || !/^\d+$/.test(value)) {
    throw new Error(`El flag ${flag} requiere un entero positivo; recibido '${String(value)}'.`);
  }
  const parsed = Number.parseInt(value, 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`El flag ${flag} fuera de rango entero positivo: '${value}'.`);
  }
  return parsed;
}

export function parseQ2CliArgs(argv: readonly string[]): Q2CliOptions {
  const opts: Q2CliOptions = {
    help: false,
    pilot: false,
    writeProtocolDocOnly: false,
    pilotReplicates: 120,
    pilotNulls: 80,
    pilotPower: 40,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--pilot') {
      opts.pilot = true;
    } else if (arg === '--write-protocol-doc') {
      opts.writeProtocolDocOnly = true;
    } else if (arg === '--output-dir') {
      i += 1;
      opts.outputDir = argv[i];
    } else if (arg.startsWith('--output-dir=')) {
      opts.outputDir = arg.slice('--output-dir='.length);
    } else if (arg === '--seed' || arg.startsWith('--seed=')) {
      throw new Error(
        `Sobrescritura de semilla rechazada (${arg}): la ejecución confirmatoria Q2 está bloqueada exclusivamente en '${Q2_DEFAULT_SEED}'. ` +
          `Para benchmarks sintéticos utilizá '--pilot --pilot-seed=<semilla>'.`,
      );
    } else if (arg === '--pilot-seed') {
      i += 1;
      if (!argv[i] || argv[i].trim().length === 0) {
        throw new Error('--pilot-seed requiere un valor no vacío.');
      }
      opts.pilotSeed = argv[i];
    } else if (arg.startsWith('--pilot-seed=')) {
      const val = arg.slice('--pilot-seed='.length);
      if (val.trim().length === 0) {
        throw new Error('--pilot-seed requiere un valor no vacío.');
      }
      opts.pilotSeed = val;
    } else if (arg === '--pilot-replicates') {
      i += 1;
      opts.pilotReplicates = parsePositiveInt('--pilot-replicates', argv[i]);
    } else if (arg.startsWith('--pilot-replicates=')) {
      opts.pilotReplicates = parsePositiveInt(
        '--pilot-replicates',
        arg.slice('--pilot-replicates='.length),
      );
    } else if (arg === '--pilot-nulls') {
      i += 1;
      opts.pilotNulls = parsePositiveInt('--pilot-nulls', argv[i]);
    } else if (arg.startsWith('--pilot-nulls=')) {
      opts.pilotNulls = parsePositiveInt('--pilot-nulls', arg.slice('--pilot-nulls='.length));
    } else if (arg === '--pilot-power') {
      i += 1;
      opts.pilotPower = parsePositiveInt('--pilot-power', argv[i]);
    } else if (arg.startsWith('--pilot-power=')) {
      opts.pilotPower = parsePositiveInt('--pilot-power', arg.slice('--pilot-power='.length));
    } else if (
      arg === '--replicates' ||
      arg.startsWith('--replicates=') ||
      arg === '--calibration-nulls' ||
      arg.startsWith('--calibration-nulls=') ||
      arg === '--power-replicates' ||
      arg.startsWith('--power-replicates=')
    ) {
      throw new Error(
        `Prohibido alterar los parámetros registrados confirmatorios (${arg}). ` +
          `La corrida completa siempre usa R=${Q2_DEFAULT_MC_REPLICATES}, ` +
          `calibración=${Q2_DEFAULT_CALIBRATION_NULL_DATASETS}, potencia=${Q2_DEFAULT_POWER_REPLICATES}. ` +
          `Para medición técnica de rendimiento usá '--pilot' con '--pilot-replicates'.`,
      );
    } else {
      throw new Error(`Argumento CLI no reconocido: '${arg}'. Usá --help para ver las opciones.`);
    }
  }

  if (opts.pilotSeed !== undefined && !opts.pilot) {
    throw new Error(
      `El flag '--pilot-seed' es exclusivo del modo piloto técnico ('--pilot'); no se permiten semillas personalizadas en modo confirmatorio.`,
    );
  }

  return opts;
}

export function getQ2CliHelpText(): string {
  return [
    `Quini 6 Fase Q2 — Estabilidad temporal, quiebres estructurales y dependencia serial (${Q2_PROTOCOL_VERSION})`,
    '',
    'Uso:',
    '  npm run research:quini6:q2                  Ejecuta la auditoría científica completa registrada (comando manual).',
    '  npm run research:quini6:q2 -- --help        Muestra esta ayuda.',
    '  npm run research:quini6:q2 -- --pilot       Ejecuta únicamente un piloto técnico sintético (NO confirmatorio).',
    '',
    'Parámetros registrados y bloqueados para la corrida científica completa:',
    `  - Esquema / protocolo:       ${Q2_SCHEMA_VERSION} (${Q2_PROTOCOL_VERSION})`,
    `  - Semilla raíz (bloqueada):  ${Q2_DEFAULT_SEED} (sobrescritura confirmatoria rechazada)`,
    `  - Réplicas MC / contraste:   ${Q2_DEFAULT_MC_REPLICATES} (8 contrastes = 160.000 réplicas)`,
    `  - Datasets nulos / calibr.:  ${Q2_DEFAULT_CALIBRATION_NULL_DATASETS} por contraste (8 × ${Q2_DEFAULT_CALIBRATION_NULL_DATASETS})`,
    `  - Réplicas potencia / esc.:  ${Q2_DEFAULT_POWER_REPLICATES} × 15 escenarios sintéticos`,
    `  - Salida completa:           ${Q2_DEFAULT_OUTPUT_DIR}/{q2-report.json,Q2-REPORT.md}`,
    '',
    'Opciones de piloto técnico (emite exclusivamente ANALISIS_NO_CONFIRMATORIO):',
    '  --pilot                      Activa modo benchmark técnico sintético (sin inferencia histórica)',
    `  --pilot-seed=<semilla>       Semilla sintética exclusiva de piloto (default: ${Q2_DEFAULT_SEED}:pilot)`,
    '  --pilot-replicates=<N>       Réplicas sintéticas por familia en piloto (default: 120)',
    '  --pilot-nulls=<N>            Datasets nulos sintéticos por contraste en piloto (default: 80)',
    '  --pilot-power=<N>            Réplicas por escenario alternativo en piloto (default: 40)',
    `  --output-dir=<dir>           Directorio de salida (default completo: ${Q2_DEFAULT_OUTPUT_DIR}; piloto: ${Q2_PILOT_OUTPUT_DIR})`,
    '  --write-protocol-doc         Escribe research/quini6/q2/Q2-PROTOCOL-IMPLEMENTATION.md y finaliza',
    '',
  ].join('\n');
}

export async function runQ2PilotBenchmark(options: {
  repoRoot: string;
  outputDir: string;
  pilotReplicates: number;
  pilotNulls: number;
  pilotPower: number;
  pilotSeed?: string;
}): Promise<{ report: Q2PilotBenchmarkReport; jsonPath: string; mdPath: string }> {
  const totalStart = performance.now();
  const loadStart = performance.now();
  const { validated, q0AuditReport } = await loadAndValidateQ2Inputs({
    repoRoot: options.repoRoot,
  });
  const sensitivityPrecheck = evaluateAndRunQ2Sensitivity({
    validated,
    q0AuditReport,
    executeIfExecutable: false,
  });
  const q0LoadAndValidationMs = performance.now() - loadStart;

  const drawLen = validated.q0Dataset.draws.length;
  const pilotSeed = options.pilotSeed ?? `${Q2_DEFAULT_SEED}:pilot`;
  const scratchPool = new Uint8Array(46);
  const drawsFlat = new Uint8Array(drawLen * 6);
  const rowViews = Array.from({ length: drawLen }, (_, t) =>
    drawsFlat.subarray(t * 6, t * 6 + 6),
  );

  // Medir rendimiento sintético puro de Familia A sobre N=1.683 (sin evaluar el histórico real)
  const rngA = new Xoshiro128StarStar(`${pilotSeed}:benchA`);
  const wsA = createFamilyAWorkspace(drawLen);
  const startA = performance.now();
  for (let rep = 0; rep < options.pilotReplicates; rep += 1) {
    generateUniformNullSequenceInto(rngA, drawLen, rowViews, scratchPool);
    computeFamilyAMaxDFast(drawsFlat, drawLen, Q2_FAMILY_A_MIN_SIDE_DRAWS, wsA);
  }
  const familyAPilotTotalMs = performance.now() - startA;
  const familyAMsPerReplicate = familyAPilotTotalMs / options.pilotReplicates;

  // Medir rendimiento sintético puro de Familia B sobre N=1.683 (sin evaluar el histórico real)
  const rngB = new Xoshiro128StarStar(`${pilotSeed}:benchB`);
  const wsB = createFamilyBWorkspace(drawLen, Q2_FAMILY_B_MAX_LAG);
  const startB = performance.now();
  for (let rep = 0; rep < options.pilotReplicates; rep += 1) {
    generateUniformNullSequenceInto(rngB, drawLen, rowViews, scratchPool);
    computeFamilyBMaxAbsZFast(drawsFlat, drawLen, Q2_FAMILY_B_MAX_LAG, wsB, false);
  }
  const familyBPilotTotalMs = performance.now() - startB;
  const familyBMsPerReplicate = familyBPilotTotalMs / options.pilotReplicates;

  // Medir mini-suite Sección 7 sintética
  const startCalPow = performance.now();
  runCalibrationAndPowerSuite({
    drawCount: drawLen,
    rootSeed: `${pilotSeed}:sec7`,
    referenceMcReplicates: options.pilotReplicates,
    nullDatasetsPerContrast: options.pilotNulls,
    powerReplicatesPerScenario: options.pilotPower,
  });
  const calibrationAndPowerPilotMs = performance.now() - startCalPow;

  const totalPilotRuntimeMs = performance.now() - totalStart;

  // Proyección lineal del costo completo registrado (8×20.000 + Sección 7)
  const fullPrimary8x20kMs =
    4 * Q2_DEFAULT_MC_REPLICATES * familyAMsPerReplicate +
    4 * Q2_DEFAULT_MC_REPLICATES * familyBMsPerReplicate;

  // Sección 7: 8×20.000 ref + 8×2.000 null + 12×1.000 (Fam A alt) + 3×1.000 (Fam B alt)
  const sec7FullMs =
    (4 * Q2_DEFAULT_MC_REPLICATES +
      4 * Q2_DEFAULT_CALIBRATION_NULL_DATASETS +
      12 * Q2_DEFAULT_POWER_REPLICATES) *
      familyAMsPerReplicate +
    (4 * Q2_DEFAULT_MC_REPLICATES +
      4 * Q2_DEFAULT_CALIBRATION_NULL_DATASETS +
      3 * Q2_DEFAULT_POWER_REPLICATES) *
      familyBMsPerReplicate;

  const estimatedPrimary8x20kSeconds = fullPrimary8x20kMs / 1000;
  const estimatedSection7CalibrationAndPowerSeconds = sec7FullMs / 1000;
  const estimatedTotalFullRunSeconds =
    estimatedPrimary8x20kSeconds + estimatedSection7CalibrationAndPowerSeconds;

  const report: Q2PilotBenchmarkReport = {
    schemaVersion: Q2_SCHEMA_VERSION,
    protocolVersion: Q2_PROTOCOL_VERSION,
    generatedAt: new Date().toISOString(),
    runMode: 'PILOT_TECHNICAL_BENCHMARK_ONLY',
    confirmatory: false,
    historicalConfirmatoryExecuted: false,
    verdict: 'ANALISIS_NO_CONFIRMATORIO',
    predictionGenerated: false,
    numberRecommendationsGenerated: false,
    liveExternalHttpFetchesDuringRun: 0,
    pilotNotice:
      'Piloto técnico reproducible sobre secuencias sintéticas N=1.683 únicamente para validar entradas Q0 y medir coste computacional. NO se ejecutó inferencia confirmatoria contra el histórico y NO constituye resultado Q2.',
    q0IntegrityVerified: {
      manifestSha256: validated.q0Verification.manifestSha256,
      normalizedDatasetSha256: validated.q0Verification.normalizedDatasetSha256,
      rawCsvSha256Observed: validated.q0Verification.rawCsvSha256Observed,
      q0AuditSha256: validated.q0AuditSha256,
      totalDraws: drawLen,
      drawIdSpan: {
        min: validated.q0Dataset.draws[0].drawId,
        max: validated.q0Dataset.draws[drawLen - 1].drawId,
      },
      dateSpan: {
        min: validated.q0Dataset.draws[0].date,
        max: validated.q0Dataset.draws[drawLen - 1].date,
      },
      sensitivityPrecheckStatus: sensitivityPrecheck.status,
    },
    pilotConfig: {
      drawLengthPerSyntheticSeries: drawLen,
      pilotMcReplicatesPerFamily: options.pilotReplicates,
      pilotNullCalibrationDraws: options.pilotNulls,
      pilotPowerReplicatesPerScenario: options.pilotPower,
      pilotSeed,
    },
    measuredTimingsMs: {
      q0LoadAndValidationMs,
      familyAPilotTotalMs,
      familyAMsPerReplicate,
      familyBPilotTotalMs,
      familyBMsPerReplicate,
      calibrationAndPowerPilotMs,
      totalPilotRuntimeMs,
    },
    projectedFullRunEstimate: {
      fullMcReplicates8ContrastsTotal: 160_000,
      fullCalibrationNullDatasetsTotal: 16_000,
      fullPowerReplicates15ScenariosTotal: 15_000,
      estimatedPrimary8x20kSeconds,
      estimatedSection7CalibrationAndPowerSeconds,
      estimatedTotalFullRunSeconds,
      estimatedTotalFullRunMinutes: estimatedTotalFullRunSeconds / 60,
      hardwareNote: `Medición monohilo en Node.js ${process.version} (${process.platform}/${process.arch}) dentro del sandbox.`,
    },
  };

  const outAbs = path.resolve(options.repoRoot, options.outputDir);
  await mkdir(outAbs, { recursive: true });
  const jsonPath = path.join(outAbs, 'q2-pilot-benchmark.json');
  const mdPath = path.join(outAbs, 'Q2-PILOT-BENCHMARK.md');
  await writeFile(jsonPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  await writeFile(mdPath, renderQ2PilotBenchmarkMarkdown(report), 'utf8');

  return { report, jsonPath, mdPath };
}

/**
 * Ejecuta la auditoría científica confirmatoria completa registrada.
 * La semilla raíz está bloqueada estrictamente en `Q2_DEFAULT_SEED` y no admite sobrescritura.
 */
export async function runFullRegisteredQ2Audit(options: {
  repoRoot: string;
  outputDir: string;
}): Promise<{ report: Q2AuditReport; jsonPath: string; mdPath: string }> {
  const seed = Q2_DEFAULT_SEED;
  const { validated, q0AuditReport } = await loadAndValidateQ2Inputs({
    repoRoot: options.repoRoot,
  });

  const primary = runAllPrimaryQ2Contrasts({
    sequences: validated.seriesSequences,
    rootSeed: seed,
    replicates: Q2_DEFAULT_MC_REPLICATES,
  });

  const calibrationAndPower = runCalibrationAndPowerSuite({
    drawCount: validated.q0Dataset.draws.length,
    rootSeed: seed,
    referenceMcReplicates: Q2_DEFAULT_MC_REPLICATES,
    nullDatasetsPerContrast: Q2_DEFAULT_CALIBRATION_NULL_DATASETS,
    powerReplicatesPerScenario: Q2_DEFAULT_POWER_REPLICATES,
  });

  const blockC = computeBlockCSeriesPairOverlaps(validated.seriesSequences);
  const familyD = computeFamilyDTemporalEvolution(validated.seriesSequences);
  const sensitivity = evaluateAndRunQ2Sensitivity({
    validated,
    q0AuditReport,
    executeIfExecutable: true,
    replicates: Q2_DEFAULT_MC_REPLICATES,
    rootSeed: seed,
  });

  const report = buildQ2AuditReport({
    validated,
    q0AuditReport,
    familyAObserved: primary.familyAObserved,
    familyBObserved: primary.familyBObserved,
    contrasts: primary.contrasts,
    calibrationAndPower,
    blockC,
    familyD,
    sensitivity,
    rootSeed: seed,
    replicates: Q2_DEFAULT_MC_REPLICATES,
  });

  const outAbs = path.resolve(options.repoRoot, options.outputDir);
  await mkdir(outAbs, { recursive: true });
  const jsonPath = path.join(outAbs, 'q2-report.json');
  const mdPath = path.join(outAbs, 'Q2-REPORT.md');
  await writeFile(jsonPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  await writeFile(mdPath, renderQ2ReportMarkdown(report), 'utf8');

  return { report, jsonPath, mdPath };
}

async function main(): Promise<void> {
  const cli = parseQ2CliArgs(process.argv.slice(2));
  if (cli.help) {
    process.stdout.write(getQ2CliHelpText());
    return;
  }

  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

  if (cli.writeProtocolDocOnly) {
    const outDir = path.resolve(repoRoot, cli.outputDir ?? Q2_DEFAULT_OUTPUT_DIR);
    await mkdir(outDir, { recursive: true });
    const docPath = path.join(outDir, 'Q2-PROTOCOL-IMPLEMENTATION.md');
    await writeFile(docPath, renderQ2ProtocolImplementationMarkdown(), 'utf8');
    process.stdout.write(`Escrito documento de protocolo Q2: ${docPath}\n`);
    return;
  }

  if (cli.pilot) {
    const outDir = cli.outputDir ?? Q2_PILOT_OUTPUT_DIR;
    const res = await runQ2PilotBenchmark({
      repoRoot,
      outputDir: outDir,
      pilotReplicates: cli.pilotReplicates,
      pilotNulls: cli.pilotNulls,
      pilotPower: cli.pilotPower,
      pilotSeed: cli.pilotSeed,
    });
    process.stdout.write(
      `[PILOTO Q2 NO CONFIRMATORIO] Veredicto=${res.report.verdict} | ` +
        `FamA=${res.report.measuredTimingsMs.familyAMsPerReplicate.toFixed(4)} ms/rep | ` +
        `FamB=${res.report.measuredTimingsMs.familyBMsPerReplicate.toFixed(4)} ms/rep | ` +
        `Proyección completa=~${res.report.projectedFullRunEstimate.estimatedTotalFullRunMinutes.toFixed(2)} min | ` +
        `Salidas: ${res.jsonPath}, ${res.mdPath}\n`,
    );
    return;
  }

  const outDir = cli.outputDir ?? Q2_DEFAULT_OUTPUT_DIR;
  const res = await runFullRegisteredQ2Audit({
    repoRoot,
    outputDir: outDir,
  });
  process.stdout.write(
    `[Q2 COMPLETO] Veredicto=${res.report.verdict} | Salidas: ${res.jsonPath}, ${res.mdPath}\n`,
  );
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  main().catch((err) => {
    process.stderr.write(
      `ERROR FATAL Q2: ${err instanceof Error ? err.message : String(err)}\n`,
    );
    process.exitCode = 1;
  });
}
