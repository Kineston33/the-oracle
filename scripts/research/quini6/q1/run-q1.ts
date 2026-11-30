import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadAndValidateQ0Dataset } from './input-loader.ts';
import { runQuini6Q1Audit } from './monte-carlo.ts';
import { renderQ1ReportMarkdown } from './report.ts';
import { Q1_DEFAULT_OUTPUT_DIR, Q1_DEFAULT_REPLICATES, Q1_DEFAULT_SEED } from './types.ts';
import type { Q1AuditReport } from './types.ts';

export interface Q1CliArgs {
  replicates: number;
  seed: string;
  outputDir: string;
  help: boolean;
}

export function parseQ1CliArgs(argv: readonly string[]): Q1CliArgs {
  let replicates = Q1_DEFAULT_REPLICATES;
  let seed = Q1_DEFAULT_SEED;
  let outputDir = Q1_DEFAULT_OUTPUT_DIR;
  let help = false;

  for (const rawArg of argv) {
    if (rawArg === '--help' || rawArg === '-h') {
      help = true;
    } else if (rawArg.startsWith('--replicates=')) {
      const val = rawArg.slice('--replicates='.length).trim();
      if (!/^\d+$/.test(val)) {
        throw new Error(`Argumento inválido '${rawArg}': debe ser un entero positivo.`);
      }
      replicates = Number(val);
      if (!Number.isSafeInteger(replicates) || replicates <= 0) {
        throw new Error(`Argumento inválido '${rawArg}': debe ser > 0.`);
      }
    } else if (rawArg.startsWith('--seed=')) {
      seed = rawArg.slice('--seed='.length);
      if (!seed.trim()) {
        throw new Error('Argumento inválido --seed=: la semilla no puede estar vacía.');
      }
    } else if (rawArg.startsWith('--output-dir=')) {
      outputDir = rawArg.slice('--output-dir='.length).trim();
      if (!outputDir) {
        throw new Error('Argumento inválido --output-dir=: la ruta no puede estar vacía.');
      }
    } else {
      throw new Error(`Opción CLI desconocida: '${rawArg}'. Usa --help para ver las opciones.`);
    }
  }

  return { replicates, seed, outputDir, help };
}

export function formatQ1HelpText(): string {
  return [
    'Uso: npm run research:quini6:q1 -- [opciones]',
    '  (o node scripts/research/quini6/q1/run-q1.ts [opciones])',
    '',
    'Opciones:',
    `  --replicates=<N>      Réplicas Monte Carlo por modalidad (por defecto: ${Q1_DEFAULT_REPLICATES})`,
    `  --seed=<SEMILLA>      Semilla determinista raíz para xoshiro128** (por defecto: ${Q1_DEFAULT_SEED})`,
    `  --output-dir=<RUTA>   Directorio de salida JSON/Markdown (por defecto: ${Q1_DEFAULT_OUTPUT_DIR})`,
    '  --help, -h            Muestra esta ayuda y sale sin ejecutar simulaciones',
  ].join('\n');
}

export interface RunQ1PipelineOptions {
  repoRoot?: string;
  replicates?: number;
  seed?: string;
  outputDir?: string;
  expectedManifestSha256?: string | null;
  expectedNormalizedSha256?: string | null;
  verifyRawCsvHash?: boolean;
  generatedAt?: string;
}

export async function runQ1Pipeline(options?: RunQ1PipelineOptions): Promise<{
  report: Q1AuditReport;
  jsonOutPath: string;
  mdOutPath: string;
}> {
  const repoRoot =
    options?.repoRoot ??
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
  const replicates = options?.replicates ?? Q1_DEFAULT_REPLICATES;
  const seed = options?.seed ?? Q1_DEFAULT_SEED;
  const outputDir = options?.outputDir ?? Q1_DEFAULT_OUTPUT_DIR;

  // Fail-closed: load and validate hashes, schema, modalities, and bounds BEFORE running or writing any files.
  const validatedInput = await loadAndValidateQ0Dataset({
    repoRoot,
    expectedManifestSha256: options?.expectedManifestSha256,
    expectedNormalizedSha256: options?.expectedNormalizedSha256,
    verifyRawCsvHash: options?.verifyRawCsvHash,
  });

  const report = runQuini6Q1Audit(validatedInput, {
    replicates,
    seed,
    generatedAt: options?.generatedAt,
  });

  const outDirAbs = path.isAbsolute(outputDir) ? outputDir : path.resolve(repoRoot, outputDir);
  const jsonOutPath = path.join(outDirAbs, 'q1-report.json');
  const mdOutPath = path.join(outDirAbs, 'Q1-REPORT.md');

  const markdown = renderQ1ReportMarkdown(report);
  await mkdir(outDirAbs, { recursive: true });
  await writeFile(jsonOutPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  await writeFile(mdOutPath, `${markdown}\n`, 'utf8');

  return { report, jsonOutPath, mdOutPath };
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  try {
    const cli = parseQ1CliArgs(process.argv.slice(2));
    if (cli.help) {
      console.log(formatQ1HelpText());
      process.exit(0);
    }
    const { report, jsonOutPath, mdOutPath } = await runQ1Pipeline({
      replicates: cli.replicates,
      seed: cli.seed,
      outputDir: cli.outputDir,
    });
    console.log(
      `[Q1] Verdict: ${report.verdict} | schema=${report.schemaVersion} | draws=${report.inputs.totalDraws} | replicates=${report.simulationConfig.replicatesPerModality}/modality | seed=${report.simulationConfig.rootSeed} | primaryDeviations=${String(report.primaryMultiplicity.anyPrimaryDeviationAfterHolm)} | bhExploratorySig=${report.secondaryExploratoryFdr.significantCountAfterBh}/${report.secondaryExploratoryFdr.totalSecondaryTests} | byExploratorySig=${report.secondaryExploratoryFdr.significantCountAfterBy}/${report.secondaryExploratoryFdr.totalSecondaryTests} | predictionGenerated=${String(report.predictionGenerated)} | liveHttp=${report.simulationConfig.liveExternalHttpFetchesDuringRun}`,
    );
    console.log(`[Q1] Outputs written:\n  - ${jsonOutPath}\n  - ${mdOutPath}`);
  } catch (err) {
    console.error(`[Q1] ABORTADO: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
