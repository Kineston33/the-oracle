import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { auditQuini6Dataset } from './audit.ts';
import { verifyContrastCorpus } from './contrast.ts';
import { normalizeQuini6Csv } from './normalizer.ts';
import { renderQ0AuditMarkdown } from './report.ts';
import type { ContrastCorpus, UpstreamParitySpec } from './types.ts';

interface ManifestWithParity {
  source?: {
    url?: string;
    license?: string;
  };
  upstreamParity?: UpstreamParitySpec;
}

export async function runQ0Pipeline(repoRoot?: string) {
  const root =
    repoRoot ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
  const researchDir = path.join(root, 'research', 'quini6');
  const csvPath = path.join(researchDir, 'raw', 'quini6.csv');
  const manifestPath = path.join(researchDir, 'manifest.json');
  const contrastPath = path.join(researchDir, 'contrast', 'contrast-corpus.json');
  const normalizedOutPath = path.join(researchDir, 'normalized', 'quini6-draws.json');
  const auditJsonOutPath = path.join(researchDir, 'audit', 'q0-audit-report.json');
  const auditMdOutPath = path.join(researchDir, 'audit', 'Q0-AUDIT-REPORT.md');

  const csvBuffer = await readFile(csvPath);
  const csvText = csvBuffer.toString('utf8');
  const sourceSha256 = createHash('sha256').update(csvBuffer).digest('hex');

  const manifestRaw = JSON.parse(await readFile(manifestPath, 'utf8')) as ManifestWithParity;
  const contrastBuffer = await readFile(contrastPath);
  const contrastSha256 = createHash('sha256').update(contrastBuffer).digest('hex');
  const contrastCorpus = JSON.parse(contrastBuffer.toString('utf8')) as ContrastCorpus;

  const normalization = normalizeQuini6Csv(csvText, sourceSha256);
  const contrastSummary = await verifyContrastCorpus(normalization.dataset.draws, contrastCorpus, {
    repoRoot: root,
    corpusSha256: contrastSha256,
  });

  const auditReport = auditQuini6Dataset(normalization, {
    sourcePath: 'research/quini6/raw/quini6.csv',
    sourceBytes: csvBuffer.byteLength,
    license: manifestRaw.source?.license ?? 'CC BY 4.0',
    upstreamParity: manifestRaw.upstreamParity,
    contrast: contrastSummary,
  });

  await mkdir(path.dirname(normalizedOutPath), { recursive: true });
  await mkdir(path.dirname(auditJsonOutPath), { recursive: true });

  await writeFile(normalizedOutPath, `${JSON.stringify(normalization.dataset, null, 2)}\n`, 'utf8');
  await writeFile(auditJsonOutPath, `${JSON.stringify(auditReport, null, 2)}\n`, 'utf8');
  await writeFile(auditMdOutPath, `${renderQ0AuditMarkdown(auditReport, contrastCorpus)}\n`, 'utf8');

  return {
    normalization,
    auditReport,
    contrastSummary,
    paths: {
      normalizedOutPath,
      auditJsonOutPath,
      auditMdOutPath,
    },
  };
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const { auditReport, paths } = await runQ0Pipeline();
  const c = auditReport.contrast;
  console.log(
    `[Q0] Verdict: ${auditReport.verdict} | integrityClean=${String(auditReport.integrityClean)} | draws=${auditReport.summary.normalizedDraws} | fatalErrors=${auditReport.fatalErrorCount} | staticCorpusRecords=${c?.totalRecordsChecked ?? 0} | corpusValidationErrors=${c?.corpusValidation.errors.length ?? 0} | corpus-vs-dataset mismatches=${c?.corpusVsDatasetMismatchesCount ?? 0} | liveExternalHttpFetchesDuringRun=${c?.liveExternalHttpFetchesDuringRun ?? 0}`,
  );
  console.log(
    `[Q0] Outputs written:\n  - ${paths.normalizedOutPath}\n  - ${paths.auditJsonOutPath}\n  - ${paths.auditMdOutPath}`,
  );
  if (!auditReport.integrityClean) {
    process.exit(1);
  }
}
