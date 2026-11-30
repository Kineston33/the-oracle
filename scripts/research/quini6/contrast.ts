import { QUINI6_CANONICAL_MODALITIES } from './types.ts';
import type {
  ContrastCorpus,
  ContrastMismatch,
  ContrastSummary,
  ContrastTier,
  NormalizedDraw,
} from './types.ts';

const DRAW_MODALITY_UNION_FOR_PREMIO_EXTRA = [
  'tradicional',
  'la_segunda',
  'revancha',
] as const;

function arraysEqual(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function verifyContrastCorpus(
  draws: NormalizedDraw[],
  corpus: ContrastCorpus,
): ContrastSummary {
  const byDrawId = new Map<number, NormalizedDraw>();
  for (const draw of draws) {
    byDrawId.set(draw.drawId, draw);
  }

  const byTier: ContrastSummary['byTier'] = {
    official_primary: {
      recordsChecked: 0,
      modalityComparisons: 0,
      premioExtraMultisetsChecked: 0,
      mismatches: 0,
    },
    official_partial: {
      recordsChecked: 0,
      modalityComparisons: 0,
      premioExtraMultisetsChecked: 0,
      mismatches: 0,
    },
    secondary_archive: {
      recordsChecked: 0,
      modalityComparisons: 0,
      premioExtraMultisetsChecked: 0,
      mismatches: 0,
    },
  };

  const mismatches: ContrastMismatch[] = [];
  const uniqueDraws = new Set<number>();
  const years = new Set<number>();
  let totalModalityComparisons = 0;
  let totalPremioExtraMultisetsChecked = 0;

  for (const record of corpus.records) {
    const tierStats = byTier[record.tier as ContrastTier];
    tierStats.recordsChecked += 1;
    uniqueDraws.add(record.drawId);
    years.add(Number(record.date.slice(0, 4)));

    const actual = byDrawId.get(record.drawId);
    if (!actual) {
      tierStats.mismatches += 1;
      mismatches.push({
        drawId: record.drawId,
        tier: record.tier,
        field: 'drawId',
        expected: `presente (${record.date})`,
        actual: 'ausente en el dataset normalizado',
        sourceUrl: record.sourceUrl,
      });
      continue;
    }

    if (actual.date !== record.date) {
      tierStats.mismatches += 1;
      mismatches.push({
        drawId: record.drawId,
        tier: record.tier,
        field: 'date',
        expected: record.date,
        actual: actual.date,
        sourceUrl: record.sourceUrl,
      });
    }

    for (const modality of QUINI6_CANONICAL_MODALITIES) {
      const expectedNums = record.modalities[modality];
      if (!expectedNums) continue;

      const sortedExpected = [...expectedNums].sort((a, b) => a - b);
      const actualNums = actual.modalities[modality].numbers;
      tierStats.modalityComparisons += 1;
      totalModalityComparisons += 1;

      if (!arraysEqual(sortedExpected, actualNums)) {
        tierStats.mismatches += 1;
        mismatches.push({
          drawId: record.drawId,
          tier: record.tier,
          field: modality,
          expected: sortedExpected.join('-'),
          actual: actualNums.join('-'),
          sourceUrl: record.sourceUrl,
        });
      }
    }

    if (record.premioExtraMultiset) {
      const expectedMultiset = [...record.premioExtraMultiset].sort((a, b) => a - b);
      const derivedMultiset: number[] = [];
      for (const mod of DRAW_MODALITY_UNION_FOR_PREMIO_EXTRA) {
        derivedMultiset.push(...actual.modalities[mod].numbers);
      }
      derivedMultiset.sort((a, b) => a - b);
      tierStats.premioExtraMultisetsChecked += 1;
      totalPremioExtraMultisetsChecked += 1;

      if (!arraysEqual(expectedMultiset, derivedMultiset)) {
        tierStats.mismatches += 1;
        mismatches.push({
          drawId: record.drawId,
          tier: record.tier,
          field: 'premio_extra_multiset',
          expected: expectedMultiset.join('-'),
          actual: derivedMultiset.join('-'),
          sourceUrl: record.sourceUrl,
        });
      }
    }
  }

  return {
    totalRecordsChecked: corpus.records.length,
    uniqueDrawsVerified: uniqueDraws.size,
    yearsCovered: [...years].sort((a, b) => a - b),
    officialEditorialDiscrepanciesDocumented: [
      {
        drawId: 3399,
        date: '2026-08-12',
        description:
          'El extracto oficial firmado (Extracto_Sorteo_Q6_3399.pdf) y su multiconjunto de Premio Extra confirman Revancha [03, 07, 22, 24, 25, 42], en coincidencia exacta con quini6.csv; la gacetilla de prensa en loteriasantafe.gov.ar publicó erróneamente "33" por "42" (error editorial ya corregido en el documento oficial firmado).',
        signedExtractoUrl:
          'https://www.loteriasantafe.gov.ar/uploads/extractosdigitales/Extracto_Sorteo_Q6_3399.pdf',
        erroneousNoticeUrl:
          'https://www.loteriasantafe.gov.ar/quini-6-sigue-haciendo-millonarios-dos-apostadores-se-llevaron-mas-de-1-481-millones/',
      },
    ],
    byTier,
    totalModalityComparisons,
    totalPremioExtraMultisetsChecked,
    mismatches,
  };
}
