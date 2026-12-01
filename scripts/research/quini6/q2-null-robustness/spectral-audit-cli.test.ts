import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, copyFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

it('npm spectral audit writes a fresh report without replacing previous reports', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'q2-spectral-cli-'));
  try {
    const reports = path.join(root, 'research/quini6/q2-null-robustness');
    const previousRun = path.join(root, '.arena-audit/q2-spectral-audit-existing');
    await mkdir(path.join(reports, 'v0.1.1'), { recursive: true });
    await mkdir(previousRun, { recursive: true });
    await copyFile(path.join(repoRoot, 'package.json'), path.join(root, 'package.json'));
    await symlink(path.join(repoRoot, 'scripts'), path.join(root, 'scripts'), 'junction');
    const source = path.join(repoRoot, 'research/quini6/q2-null-robustness/v0.1.1/q2-null-robustness-report.json');
    const historical = path.join(reports, 'v0.1.1/q2-null-robustness-report.json');
    await copyFile(source, historical);
    const existingAudit = path.join(reports, 'SPECTRAL-INTEGRATION-AUDIT.md');
    const existingRun = path.join(previousRun, 'SPECTRAL-INTEGRATION-AUDIT.md');
    await writeFile(existingAudit, 'historical report, do not replace\n');
    await writeFile(existingRun, 'previous run, do not replace\n');

    const result = spawnSync('npm', ['run', 'research:quini6:q2:spectral-audit'], {
      cwd: root, encoding: 'utf8', timeout: 180000,
    });
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout.match(/: OK \(/g)).toHaveLength(13);
    const output = result.stdout.match(/Reporte nuevo: (.+)/)?.[1]?.trim();
    expect(output).toBeDefined();
    expect(path.relative(path.join(root, '.arena-audit'), output!)).toMatch(/^q2-spectral-audit-[^/\\]+[/\\]SPECTRAL-INTEGRATION-AUDIT\.md$/);
    expect(output).not.toBe(existingRun);
    expect(await readFile(output!, 'utf8')).toContain('TWO_REFINEMENTS_EMPIRICAL_NOT_CERTIFIED');
    expect(await readFile(existingAudit, 'utf8')).toBe('historical report, do not replace\n');
    expect(await readFile(existingRun, 'utf8')).toBe('previous run, do not replace\n');
    expect(await readFile(historical)).toEqual(await readFile(source));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 210000);

it('npm spectral audit exits nonzero when the historical input is missing', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'q2-spectral-cli-fail-'));
  try {
    await copyFile(path.join(repoRoot, 'package.json'), path.join(root, 'package.json'));
    await symlink(path.join(repoRoot, 'scripts'), path.join(root, 'scripts'), 'junction');
    const result = spawnSync('npm', ['run', 'research:quini6:q2:spectral-audit'], {
      cwd: root, encoding: 'utf8', timeout: 30000,
    });
    expect(result.error).toBeUndefined();
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('ENOENT');
    expect(result.stdout).not.toContain('Auditoría completada');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 45000);
