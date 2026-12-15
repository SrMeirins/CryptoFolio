import { createHash } from 'crypto';
import { parse } from 'csv-parse/sync';
import { ParsedTransaction, CsvParseResult, ParseError, RawRowWithHash, FilaExcluida, FilaDesconocida } from './types';
import { abs, FIAT_ASSETS } from './csvUtils';

// Tipos de operación de Bitvavo reconocidos por este parser. Cualquier Type fuera
// de este set excluye su fila y se avisa fila a fila (#710): nunca se ignora en
// silencio ni bloquea el resto del archivo.
const KNOWN_TYPES = new Set(['buy', 'sell', 'deposit', 'withdrawal', 'rebate']);

// El Type viene del archivo: se recorta para mostrarlo.
const MAX_TIPO = 40;

const MOTIVOS: Record<FilaExcluida['motivo'], (tipo: string) => string> = {
  tipo_desconocido: (tipo) => `tipo de operación de Bitvavo no reconocido «${tipo}»`,
  fecha_invalida: (tipo) => `fecha u hora no válidas en una operación «${tipo}»`,
  importe_invalido: (tipo) => `cantidad no válida en una operación «${tipo}»`,
  sin_importe_cobrado: (tipo) => `falta el importe cobrado o es cero en una operación «${tipo}»`,
};

interface BitvavoRow {
  timezone: string;
  date: string;
  time: string;
  type: string;
  currency: string;
  amount: number;
  quoteCurrency: string;
  quotePrice: number | null;
  receivedPaidCurrency: string;
  receivedPaidAmount: number | null;
  feeCurrency: string;
  feeAmount: number | null;
  status: string;
  transactionId: string;
  rowHash: string;
  /** Línea del archivo, para señalar las filas excluidas. */
  linea: number;
  amountValido: boolean;
}

// Convierte fecha+hora local (con IANA timezone explícito del CSV) a UTC real,
// respetando el cambio de horario (CET/CEST) de la fecha concreta — a diferencia
// de Binance, que ya exporta en UTC. No usa una librería nueva: Node trae ICU
// completo de serie y Intl.DateTimeFormat resuelve el offset correcto para
// cualquier fecha/timezone IANA sin tablas de offsets hardcodeadas.
//
// Ambigüedad irreducible (cambio de horario de octubre): en la madrugada del
// último domingo de octubre, la franja local 02:00-02:59 ocurre dos veces
// (primero como CEST +02:00, después como CET +01:00 tras el cambio). El CSV
// de Bitvavo solo da la hora local con el nombre de zona IANA, sin offset UTC
// ni indicador de cuál de las dos ocurrencias es — no hay forma de
// desambiguar con el dato de origen disponible. Convención de este algoritmo,
// verificada y documentada explícitamente (no es aleatoria): resuelve siempre
// a CET, la SEGUNDA ocurrencia (hora estándar, tras el cambio). Una operación
// real en la primera ocurrencia (CEST) quedaría registrada hasta 1 hora más
// tarde de lo real. Caso extremo (1 hora al año); sin impacto conocido en el
// histórico real de este usuario (sin actividad de Bitvavo en octubre).
function toUtcDate(dateStr: string, timeStr: string, timezone: string): Date {
  const [hms, msRaw] = timeStr.split('.');
  const naiveIso = `${dateStr}T${hms}`;
  const asIfUtc = new Date(naiveIso + 'Z');
  if (isNaN(asIfUtc.getTime())) {
    throw new Error(`Fecha/hora inválida: ${dateStr} ${timeStr}`);
  }

  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: false,
  });
  const parts: Record<string, string> = {};
  for (const p of fmt.formatToParts(asIfUtc)) parts[p.type] = p.value;
  const hour = parts.hour === '24' ? '00' : parts.hour;
  const localReading = new Date(`${parts.year}-${parts.month}-${parts.day}T${hour}:${parts.minute}:${parts.second}Z`);

  const offsetMs = asIfUtc.getTime() - localReading.getTime();
  const realUtc = new Date(asIfUtc.getTime() + offsetMs);

  if (msRaw) realUtc.setUTCMilliseconds(parseInt(msRaw.padEnd(3, '0').slice(0, 3), 10));
  return realUtc;
}

function parseNum(raw: string | undefined): number | null {
  if (raw === undefined || raw === null || raw.trim() === '') return null;
  const n = parseFloat(raw);
  return isNaN(n) ? null : n;
}

export function parseBitvavoCsv(fileContent: Buffer | string): CsvParseResult {
  const errors: ParseError[] = [];
  const ignoredRows: BitvavoRow[] = [];

  const conLinea = parse(fileContent, {
    columns: true,
    skip_empty_lines: true,
    bom: true,
    trim: true,
    info: true,
  }) as unknown as { record: Record<string, string>; info: { lines: number } }[];
  const rawRecords = conLinea.map((r) => r.record);

  if (rawRecords.length === 0) {
    return {
      transactions: [],
      ignoredRows: [],
      errors: [],
      rawRows: [],
      stats: { totalRows: 0, parsedRows: 0, ignoredRows: 0, errorRows: 0, transactionCount: 0 },
    };
  }

  const rows: BitvavoRow[] = [];
  // Bitvavo es cuenta única (sin sub-wallets) — a diferencia de Binance, nada
  // en importer.ts necesita hoy las filas crudas de Bitvavo, pero se exponen
  // igual para cumplir el contrato común de CsvParseResult.
  const rawRows: RawRowWithHash[] = [];
  for (const [i, record] of rawRecords.entries()) {
    try {
      const key = [
        record['Transaction ID'] ?? '',
        record['Date'] ?? '', record['Time'] ?? '', record['Type'] ?? '',
        record['Currency'] ?? '', record['Amount'] ?? '',
      ].join('|');
      const hash = createHash('sha256').update(key).digest('hex');
      rows.push({
        timezone:             record['Timezone'] ?? 'UTC',
        date:                 record['Date'] ?? '',
        time:                 record['Time'] ?? '',
        type:                 (record['Type'] ?? '').trim().toLowerCase(),
        currency:             (record['Currency'] ?? '').trim().toUpperCase(),
        amount:               parseNum(record['Amount']) ?? 0,
        quoteCurrency:        (record['Quote Currency'] ?? '').trim().toUpperCase(),
        quotePrice:           parseNum(record['Quote Price']),
        receivedPaidCurrency: (record['Received / Paid Currency'] ?? '').trim().toUpperCase(),
        receivedPaidAmount:   parseNum(record['Received / Paid Amount']),
        feeCurrency:          (record['Fee currency'] ?? '').trim().toUpperCase(),
        feeAmount:            parseNum(record['Fee amount']),
        status:               record['Status'] ?? '',
        transactionId:        record['Transaction ID'] ?? '',
        rowHash: hash,
        linea: conLinea[i].info.lines,
        amountValido: parseNum(record['Amount']) !== null,
      });
      rawRows.push({ record, hash });
    } catch (e) {
      errors.push({ rows: [], message: `Error parseando fila Bitvavo: ${JSON.stringify(record)} — ${(e as Error).message}` });
    }
  }

  const transactions: ParsedTransaction[] = [];
  const excluidas: FilaExcluida[] = [];
  const desconocidas: FilaDesconocida[] = [];
  const excluir = (row: BitvavoRow, motivo: FilaExcluida['motivo']) => {
    const tipo = row.type.slice(0, MAX_TIPO);
    const importe = row.amountValido ? abs(row.amount) : null;
    const activo = row.currency.slice(0, MAX_TIPO);
    excluidas.push({ fila: row.linea, tipo, motivo, fecha: `${row.date} ${row.time}`.slice(0, MAX_TIPO), activo, importe });
    errors.push({ rows: [], fila: row.linea, message: `Fila ${row.linea}: ${MOTIVOS[motivo](tipo)}${importe === null ? '' : ` (${importe} ${activo})`}. No se importa.` });
  };

  for (const row of rows) {
    if (row.status !== 'Completed') {
      ignoredRows.push(row);
      continue;
    }

    if (!KNOWN_TYPES.has(row.type)) {
      excluir(row, 'tipo_desconocido');
      // Con fecha e importe válidos, el asistente puede catalogarla (#829); sin ellos, solo se avisa.
      try {
        const marca = toUtcDate(row.date, row.time, row.timezone);
        if (row.amountValido && row.type && row.currency) {
          desconocidas.push({ etiqueta: row.type, hash: row.rowHash, timestamp: marca, activo: row.currency, importe: abs(row.amount), cuenta: 'Bitvavo', fila: row.linea });
        }
      } catch { /* fecha no válida: queda excluida */ }
      continue;
    }

    let timestamp: Date;
    try {
      timestamp = toUtcDate(row.date, row.time, row.timezone);
    } catch {
      excluir(row, 'fecha_invalida');
      continue;
    }

    if (!row.amountValido) {
      excluir(row, 'importe_invalido');
      continue;
    }

    if (row.type === 'buy') {
      const costAsset = row.receivedPaidCurrency || row.quoteCurrency;
      const costAmount = row.receivedPaidAmount != null ? abs(row.receivedPaidAmount) : null;
      // El fee de Bitvavo en compras va en la misma moneda de cotización (EUR) y
      // ya viene INCLUIDO en "Received / Paid Amount" (verificado numéricamente:
      // Quote Price × Amount + Fee = Received/Paid Amount). Si algún día Bitvavo
      // cobra el fee en un activo distinto al de cotización, sí lo registramos
      // aparte para que el motor FIFO lo trate como una disposición.
      const feeAlreadyIncluded = row.feeCurrency === costAsset;
      transactions.push({
        operationType: 'BUY',
        timestamp,
        asset: row.currency,
        amount: abs(row.amount),
        amountNet: abs(row.amount),
        costAsset: costAsset || undefined,
        costAmount: costAmount ?? undefined,
        pricePerUnit: row.quotePrice ?? undefined,
        feeAsset: feeAlreadyIncluded ? undefined : (row.feeCurrency || undefined),
        feeAmount: feeAlreadyIncluded ? undefined : (row.feeAmount ?? undefined),
        // Incluida en el coste (#415): se guarda aparte para mostrarla, el FIFO no la lee.
        ...(feeAlreadyIncluded && row.feeAmount ? { includedFeeAsset: row.feeCurrency, includedFeeAmount: abs(row.feeAmount) } : {}),
        account: 'Bitvavo',
        notes: 'Bitvavo buy',
        subTradeCount: 1,
        rawRowHashes: [row.rowHash],
      });
      continue;
    }

    if (row.type === 'sell') {
      // Sin export real con ventas que contrastar: se toma la simetría con la compra
      // (Received / Paid Amount es lo cobrado, ya sin la comisión en esa moneda).
      // Sin ese importe, o con importe cero, no se inventa el valor de transmisión: la
      // fila se excluye. Como en la compra, se toma el valor absoluto: no hay export
      // real con ventas que fije el signo del importe cobrado.
      const cobrado = row.receivedPaidAmount === null ? null : abs(row.receivedPaidAmount);
      const costAsset = row.receivedPaidCurrency || row.quoteCurrency;
      if (cobrado === null || cobrado === 0 || !costAsset) {
        excluir(row, 'sin_importe_cobrado');
        continue;
      }
      const feeAlreadyIncluded = row.feeCurrency === costAsset;
      transactions.push({
        operationType: 'SELL',
        timestamp,
        asset: row.currency,
        amount: abs(row.amount),
        amountNet: abs(row.amount),
        costAsset,
        costAmount: cobrado,
        pricePerUnit: row.quotePrice ?? undefined,
        feeAsset: feeAlreadyIncluded ? undefined : (row.feeCurrency || undefined),
        feeAmount: feeAlreadyIncluded || row.feeAmount === null ? undefined : abs(row.feeAmount),
        ...(feeAlreadyIncluded && row.feeAmount ? { includedFeeAsset: row.feeCurrency, includedFeeAmount: abs(row.feeAmount) } : {}),
        account: 'Bitvavo',
        notes: 'Bitvavo sell',
        subTradeCount: 1,
        rawRowHashes: [row.rowHash],
      });
      continue;
    }

    if (row.type === 'deposit') {
      const isFiat = FIAT_ASSETS.has(row.currency);
      transactions.push({
        operationType: isFiat ? 'DEPOSIT_FIAT' : 'DEPOSIT_CRYPTO',
        timestamp,
        asset: row.currency,
        amount: abs(row.amount),
        amountNet: abs(row.amount),
        account: 'Bitvavo',
        notes: isFiat ? undefined : 'Depósito de cripto externo — coste de adquisición original desconocido. Verificar y ajustar si es necesario.',
        subTradeCount: 1,
        rawRowHashes: [row.rowHash],
        needsCostReview: !isFiat,
      });
      continue;
    }

    if (row.type === 'withdrawal') {
      const isFiat = FIAT_ASSETS.has(row.currency);
      if (isFiat) {
        transactions.push({
          operationType: 'WITHDRAW_FIAT',
          timestamp,
          asset: row.currency,
          amount: abs(row.amount),
          amountNet: abs(row.amount),
          account: 'Bitvavo',
          subTradeCount: 1,
          rawRowHashes: [row.rowHash],
        });
        continue;
      }
      // Fee de red en el mismo activo retirado: va INCLUIDO en Amount (verificado:
      // Amount coincide exactamente con la cantidad comprada, y Fee es una porción
      // de ese Amount) — el neto que llega a la wallet destino es Amount - Fee.
      // Se registra feeAsset/feeAmount para que el motor FIFO trate esa porción
      // como una disposición patrimonial (evento fiscal) antes de mover el resto.
      const feeInSameAsset = row.feeCurrency === row.currency && row.feeAmount;
      const grossAmount = abs(row.amount);
      const feeAmt = feeInSameAsset ? (row.feeAmount as number) : 0;
      transactions.push({
        operationType: 'WITHDRAW',
        timestamp,
        asset: row.currency,
        amount: grossAmount - feeAmt,
        amountNet: grossAmount - feeAmt,
        feeAsset: feeInSameAsset ? row.currency : undefined,
        feeAmount: feeInSameAsset ? feeAmt : undefined,
        account: 'Bitvavo',
        subTradeCount: 1,
        rawRowHashes: [row.rowHash],
      });
      continue;
    }

    if (row.type === 'rebate') {
      // Bitvavo no documenta "rebate" con detalle — por los importes coincide con
      // devoluciones de comisión de trading de promociones puntuales. Se registra
      // como CASHBACK para que sume al saldo (no se pierda del tracking) dejando
      // constancia de la incertidumbre en notes para revisión fiscal manual.
      transactions.push({
        operationType: 'CASHBACK',
        timestamp,
        asset: row.currency,
        amount: abs(row.amount),
        amountNet: abs(row.amount),
        account: 'Bitvavo',
        notes: 'Bitvavo rebate — probable devolución de comisión de trading (verificar tratamiento fiscal)',
        subTradeCount: 1,
        rawRowHashes: [row.rowHash],
      });
      continue;
    }
  }

  return {
    transactions,
    ignoredRows: [],
    errors,
    excluidas,
    desconocidas,
    rawRows,
    stats: {
      totalRows: rows.length,
      parsedRows: transactions.length,
      // Las excluidas cuentan como ignoradas (alimentan skipped_count de la importación)...
      ignoredRows: ignoredRows.length + excluidas.length,
      // ...y errorRows solo cuenta los demás errores, para no contar dos veces la misma fila
      // (cada excluida genera además un mensaje en `errors`).
      errorRows: errors.length - excluidas.length,
      transactionCount: transactions.length,
    },
  };
}
