import { ValidationResult } from './validator';
import { parseCsvLine } from './csvUtils';

export const BITVAVO_COLUMNS = [
  'Timezone', 'Date', 'Time', 'Type', 'Currency', 'Amount',
  'Quote Currency', 'Quote Price', 'Received / Paid Currency', 'Received / Paid Amount',
  'Fee currency', 'Fee amount', 'Status', 'Transaction ID', 'Address',
];

export function validateBitvavoCsvStructure(fileBuffer: Buffer): ValidationResult {
  const result: ValidationResult = {
    valid: false,
    errors: [],
    warnings: [],
    info: [],
    detectedColumns: [],
    detectedLanguage: 'en',
    unknownOperations: [],
    rowCount: 0,
    dateRange: null,
  };

  const content = fileBuffer.toString('utf-8').replace(/^\uFEFF/, '');
  const lines = content.split('\n').filter((l) => l.trim().length > 0);

  if (lines.length < 2) {
    result.errors.push('El archivo está vacío o solo tiene cabeceras');
    return result;
  }

  const header = lines[0];
  const separator = header.includes(';') ? ';' : ',';
  const columns = header.split(separator).map((c) => c.trim().replace(/^"|"$/g, ''));
  result.detectedColumns = columns;

  for (const required of BITVAVO_COLUMNS) {
    if (!columns.includes(required)) {
      result.errors.push(`Columna requerida no encontrada: "${required}" — ¿es un CSV de Bitvavo?`);
    }
  }
  if (result.errors.length > 0) return result;

  const colIndex = {
    date:   columns.indexOf('Date'),
    time:   columns.indexOf('Time'),
    tz:     columns.indexOf('Timezone'),
    amount: columns.indexOf('Amount'),
  };

  const dates: Date[] = [];
  let validRows = 0;
  let malformedRows = 0;

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const cells = parseCsvLine(line, separator);
    if (cells.length < columns.length) { malformedRows++; continue; }

    const amountStr = cells[colIndex.amount]?.trim();
    if (amountStr && isNaN(parseFloat(amountStr))) { malformedRows++; continue; }

    const dateStr = cells[colIndex.date]?.trim();
    if (dateStr) {
      const d = new Date(dateStr + 'T00:00:00Z');
      if (!isNaN(d.getTime())) dates.push(d);
    }

    validRows++;
  }

  result.rowCount = validRows;

  if (dates.length > 0) {
    const sorted = dates.sort((a, b) => a.getTime() - b.getTime());
    result.dateRange = {
      from: sorted[0].toISOString().slice(0, 10),
      to:   sorted[sorted.length - 1].toISOString().slice(0, 10),
    };
  }

  if (malformedRows > 0) {
    result.warnings.push(`${malformedRows} filas con formato incorrecto serán ignoradas`);
  }
  // Los tipos desconocidos no invalidan el archivo (#710): el parser excluye sus
  // filas una a una. No van a unknownOperations, que es la lista del asistente.
  if (validRows === 0) {
    result.errors.push('No se encontraron filas válidas en el archivo');
    return result;
  }

  result.valid = result.errors.length === 0;
  return result;
}
