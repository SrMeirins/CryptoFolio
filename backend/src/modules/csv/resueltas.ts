import { z } from 'zod';
import { Exchange, parseExchangeCsv, type OpcionesLectura } from './exchanges';
import { ALL_KNOWN_OPERATIONS } from './binanceAccounts';
import type { CsvParseResult, FilaDesconocida, OperationType, ParsedTransaction } from './types';
import { transactionFieldsSchema } from '../../routes/transactions/transactionsShared';
import { prepararOperacion, type FilaManual } from '../../routes/transactions/transactionsInsert';
import type { ActivoCatalogoElegido } from '../prices/catalogoCoinGecko';

// Operaciones catalogadas en el asistente de la revisión (#829): lo que el usuario
// eligió para los tipos que el parser no conoce se importa con ese tipo, validado
// con el mismo esquema y las mismas reglas que una operación manual, antes de
// escribir nada.

/** Una etiqueta resuelta: `data` son los datos de una operación manual (la API de /manual). */
const resueltaSchema = z.object({
  applyToAll: z.boolean().optional(),
  data: z.record(z.string(), z.unknown()),
});
const resueltasSchema = z.record(z.string().max(200), resueltaSchema);

export type OperacionesResueltas = z.infer<typeof resueltasSchema>;

/** Una operación catalogada que no se puede importar: el mensaje se muestra tal cual. */
export class ResueltaInvalidaError extends Error {}

export function parseOperacionesResueltas(raw: string | undefined): OperacionesResueltas {
  if (!raw) return {};
  let crudo: unknown;
  try { crudo = JSON.parse(raw); } catch { throw new ResueltaInvalidaError('resolvedOperations no es JSON válido'); }
  const v = resueltasSchema.safeParse(crudo);
  if (!v.success) throw new ResueltaInvalidaError('resolvedOperations no es válido');
  return v.data;
}

/** Una fila catalogada lista para escribir, con la que el importador crea su transacción. */
export interface FilaResuelta {
  fila: FilaManual;
  hash: string;
  etiqueta: string;
  cuenta: string;
  activoCatalogo: ActivoCatalogoElegido | null;
}

export interface ResueltasPreparadas {
  filas: FilaResuelta[];
  /** Hashes de las filas que el usuario ignoró: no se importan ni se avisan. */
  ignoradas: Set<string>;
  /** Filas de un tipo catalogado que no se importan porque no se marcó «aplicar a todas». */
  sinCatalogar: Map<string, number>;
}

export const SIN_RESUELTAS: ResueltasPreparadas = { filas: [], ignoradas: new Set(), sinCatalogar: new Map() };

/** Filas de tipo desconocido de un archivo ya leído, las que el asistente puede catalogar. */
export function filasDesconocidas(exchange: Exchange, parse: CsvParseResult): FilaDesconocida[] {
  if (exchange === 'bitvavo') return parse.desconocidas ?? [];
  const vistas = new Set<string>();
  const filas: FilaDesconocida[] = [];
  for (const e of parse.errors) {
    for (const r of e.rows) {
      if (ALL_KNOWN_OPERATIONS.has(r.operation) || vistas.has(r.rowHash)) continue;
      vistas.add(r.rowHash);
      filas.push({ etiqueta: r.operation, hash: r.rowHash, timestamp: r.time, activo: r.coin, importe: Math.abs(r.change), cuenta: r.account });
    }
  }
  return filas;
}

function textoErrores(e: z.ZodError): string {
  return e.issues.map(i => i.message).join('; ');
}

/**
 * Valida y prepara las filas catalogadas de un archivo. Lanza ResueltaInvalidaError
 * con el motivo si alguna no es válida: así se rechaza antes de importar nada.
 * La primera fila de cada tipo lleva los datos del asistente tal cual; el resto
 * (con «aplicar a todas») toma de su fila la fecha, el activo y la cantidad.
 */
export async function prepararResueltas(
  exchange: Exchange, fileBuffer: Buffer, lectura: OpcionesLectura, resueltas: OperacionesResueltas,
): Promise<ResueltasPreparadas> {
  if (Object.keys(resueltas).length === 0) return SIN_RESUELTAS;
  const parse = await parseExchangeCsv(exchange, fileBuffer, lectura);
  const porEtiqueta = new Map<string, FilaDesconocida[]>();
  for (const f of filasDesconocidas(exchange, parse)) {
    if (!Object.hasOwn(resueltas, f.etiqueta)) continue;
    porEtiqueta.set(f.etiqueta, [...(porEtiqueta.get(f.etiqueta) ?? []), f]);
  }

  const out: ResueltasPreparadas = { filas: [], ignoradas: new Set(), sinCatalogar: new Map() };
  for (const [etiqueta, filas] of porEtiqueta) {
    const { data, applyToAll } = resueltas[etiqueta];
    if (data.operationType === 'IGNORED') { filas.forEach(f => out.ignoradas.add(f.hash)); continue; }
    const elegidas = applyToAll ? filas : filas.slice(0, 1);
    if (elegidas.length < filas.length) out.sinCatalogar.set(etiqueta, filas.length - elegidas.length);

    for (const [i, f] of elegidas.entries()) {
      const propios = i === 0
        ? { ...data, timestamp: data.timestamp ?? f.timestamp.toISOString() }
        // Las demás filas del tipo: su fecha, activo y cantidad; el precio y el importe se recalculan.
        : { ...data, timestamp: f.timestamp.toISOString(), asset: f.activo, amount: f.importe, amountNet: f.importe, pricePerUnit: null, costAmount: null };
      const donde = `«${etiqueta}» (${f.activo}, ${f.timestamp.toISOString().slice(0, 10)})`;
      const v = transactionFieldsSchema.safeParse(propios);
      if (!v.success) throw new ResueltaInvalidaError(`La operación catalogada ${donde} no es válida: ${textoErrores(v.error)}. No se ha importado nada.`);
      const op = await prepararOperacion(v.data, null);
      if ('error' in op) throw new ResueltaInvalidaError(`La operación catalogada ${donde} no es válida: ${op.error}. No se ha importado nada.`);
      out.filas.push({ fila: op.fila, hash: f.hash, etiqueta, cuenta: f.cuenta, activoCatalogo: op.activoCatalogo });
    }
  }
  return out;
}

/** La transacción que el importador inserta para una fila catalogada. */
function comoParseada(r: FilaResuelta): ParsedTransaction {
  const f = r.fila;
  return {
    operationType: f.operationType as OperationType,
    timestamp: f.timestamp,
    asset: f.asset,
    amount: f.amount,
    amountNet: f.amountNet,
    costAsset: f.costAsset ?? undefined,
    costAmount: f.costAmount ?? undefined,
    pricePerUnit: f.pricePerUnit ?? undefined,
    feeAsset: f.feeAsset ?? undefined,
    feeAmount: f.feeAmount ?? undefined,
    account: r.cuenta,
    notes: f.notes ?? `Catalogada en la importación: ${r.etiqueta}`,
    subTradeCount: 1,
    rawRowHashes: [r.hash],
  };
}

/**
 * Suma las filas catalogadas a las transacciones leídas y quita los avisos de
 * exclusión de las filas que ya no se excluyen (catalogadas o ignoradas a propósito).
 * Devuelve, por hash, lo que el importador debe respetar de la elección.
 */
export function aplicarResueltas(parse: CsvParseResult, r: ResueltasPreparadas): Map<string, FilaResuelta> {
  const porHash = new Map(r.filas.map(f => [f.hash, f]));
  if (porHash.size === 0 && r.ignoradas.size === 0 && r.sinCatalogar.size === 0) return porHash;
  parse.transactions.push(...r.filas.map(comoParseada));
  const resueltaFila = new Set<number>();
  for (const f of parse.desconocidas ?? []) {
    if (f.fila !== undefined && (porHash.has(f.hash) || r.ignoradas.has(f.hash))) resueltaFila.add(f.fila);
  }
  const queda = (hash: string) => !porHash.has(hash) && !r.ignoradas.has(hash);
  parse.errors = parse.errors.filter(e => {
    if (e.fila !== undefined) return !resueltaFila.has(e.fila);
    // Un grupo de Binance: se quita solo si todas sus filas se catalogaron o se ignoraron.
    return e.rows.length === 0 || e.rows.some(row => queda(row.rowHash));
  });
  if (parse.excluidas) parse.excluidas = parse.excluidas.filter(e => !resueltaFila.has(e.fila));
  for (const [etiqueta, n] of r.sinCatalogar) {
    parse.errors.push({ rows: [], message: `${n} fila(s) más de «${etiqueta}» no se importan: marca «Aplicar a todas las operaciones del tipo» al catalogarla para incluirlas.` });
  }
  return porHash;
}
