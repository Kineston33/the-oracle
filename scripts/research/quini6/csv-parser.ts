import { EXPECTED_CSV_HEADER } from './types.ts';
import type { AuditFinding, RawQuini6Row } from './types.ts';

export interface CsvParseResult {
  header: string[];
  rows: RawQuini6Row[];
  findings: AuditFinding[];
  totalLines: number;
}

/**
 * Parsea una línea CSV bajo RFC-4180 (comillas dobles, escape `""`, separador `,`).
 * Rechaza comillas sin cerrar o caracteres inesperados fuera de campo entrecomillado.
 */
export function parseCsvLine(line: string): { ok: true; fields: string[] } | { ok: false; reason: string } {
  const fields: string[] = [];
  let i = 0;
  const len = line.length;

  while (i <= len) {
    if (i === len) {
      if (fields.length > 0 && line.endsWith(',')) {
        fields.push('');
      }
      break;
    }

    if (line[i] === '"') {
      i += 1;
      let value = '';
      let closed = false;
      while (i < len) {
        if (line[i] === '"') {
          if (i + 1 < len && line[i + 1] === '"') {
            value += '"';
            i += 2;
          } else {
            closed = true;
            i += 1;
            break;
          }
        } else {
          value += line[i];
          i += 1;
        }
      }
      if (!closed) {
        return { ok: false, reason: 'Unclosed double-quoted field' };
      }
      fields.push(value);
      if (i < len) {
        if (line[i] !== ',') {
          return { ok: false, reason: `Unexpected character '${line[i]}' after closing quote` };
        }
        i += 1;
        if (i === len) {
          fields.push('');
          break;
        }
      }
    } else {
      let value = '';
      while (i < len && line[i] !== ',') {
        if (line[i] === '"') {
          return { ok: false, reason: 'Unexpected quote inside unquoted CSV field' };
        }
        value += line[i];
        i += 1;
      }
      fields.push(value);
      if (i < len && line[i] === ',') {
        i += 1;
        if (i === len) {
          fields.push('');
          break;
        }
      }
    }
  }

  return { ok: true, fields };
}

/**
 * Parsea un entero decimal estricto sin signos flotantes, espacios corruptos ni NaN.
 * Preserva explícitamente `"0"` y `"00"` como el entero `0`.
 */
export function parseStrictInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) {
    return null;
  }
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value)) {
    return null;
  }
  return value;
}

export function parseQuini6Csv(csvText: string): CsvParseResult {
  const cleanText = csvText.startsWith('\uFEFF') ? csvText.slice(1) : csvText;
  const rawLines = cleanText.split(/\r\n|\n|\r/);
  while (rawLines.length > 0 && rawLines[rawLines.length - 1] === '') {
    rawLines.pop();
  }

  const findings: AuditFinding[] = [];
  const rows: RawQuini6Row[] = [];

  if (rawLines.length === 0) {
    findings.push({
      code: 'malformed_csv_row',
      severity: 'error',
      rowNumber: 1,
      message: 'El archivo CSV está vacío y carece de encabezado.',
    });
    return { header: [], rows, findings, totalLines: 0 };
  }

  const headerParse = parseCsvLine(rawLines[0]);
  if (!headerParse.ok) {
    findings.push({
      code: 'malformed_csv_row',
      severity: 'error',
      rowNumber: 1,
      message: `Encabezado CSV inválido: ${headerParse.reason}`,
    });
    return { header: [], rows, findings, totalLines: rawLines.length };
  }

  const header = headerParse.fields.map((h) => h.trim());
  const expectedHeader = [...EXPECTED_CSV_HEADER];
  const headerMatches =
    header.length === expectedHeader.length &&
    header.every((col, idx) => col.toLowerCase() === expectedHeader[idx]);

  if (!headerMatches) {
    findings.push({
      code: 'malformed_csv_row',
      severity: 'error',
      rowNumber: 1,
      message: `Encabezado inesperado: [${header.join(', ')}]; se esperaba [${expectedHeader.join(', ')}].`,
    });
  }

  for (let idx = 1; idx < rawLines.length; idx += 1) {
    const lineNumber = idx + 1;
    const line = rawLines[idx];
    if (line.trim() === '') {
      findings.push({
        code: 'malformed_csv_row',
        severity: 'error',
        rowNumber: lineNumber,
        message: `Línea ${lineNumber} vacía en mitad del CSV.`,
      });
      continue;
    }

    const parsed = parseCsvLine(line);
    if (!parsed.ok) {
      findings.push({
        code: 'malformed_csv_row',
        severity: 'error',
        rowNumber: lineNumber,
        message: `Línea ${lineNumber} malformada: ${parsed.reason}`,
      });
      continue;
    }

    const fields = parsed.fields;
    if (fields.length < 4) {
      findings.push({
        code: 'malformed_csv_row',
        severity: 'error',
        rowNumber: lineNumber,
        message: `Línea ${lineNumber} con insuficientes columnas (${fields.length}).`,
      });
      continue;
    }

    rows.push({
      rowNumber: lineNumber,
      drawIdRaw: fields[0],
      dateRaw: fields[1],
      modalityRaw: fields[2],
      numbersRaw: fields.slice(3),
    });
  }

  return {
    header,
    rows,
    findings,
    totalLines: rawLines.length,
  };
}
