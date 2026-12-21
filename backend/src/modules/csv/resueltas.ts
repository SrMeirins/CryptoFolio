import { z } from 'zod';
import { Exchange, parseExchangeCsv, type OpcionesLectura } from './exchanges';
import { ALL_KNOWN_OPERATIONS } from './binanceAccounts';
import type { CsvParseResult, FilaDesconocida, OperationType, ParsedTransaction } from './types';
import { transactionFieldsSchema } from '../../routes/transactions/transactionsShared';
import { prepararOperacion, type FilaManual } from '../../routes/transactions/transactionsInsert';
import type { ActivoCatalogoElegido } from '../prices/catalogoCoinGecko';
import { resolveFinalPricePerUnit } from '../../routes/transactions/transactionsShared';

// Operaciones catalogadas en el asistente de la revisión (#829): lo que el usuario
// eligió para los tipos que el parser no conoce se importa con ese tipo, validado
// con el mismo esquema y las mismas reglas que una operación manual, antes de
// escribir nada.

/** Una etiqueta resuelta: `data` son los datos de una operación manual (la API de /manual). */
const resueltaSchema = z.object({
  applyToAll: z.boolean().optional(),
  data: z.record(z.string(), z.unknown()),
});
/** Tipos desconocidos distintos que se pueden catalogar a la vez: un CSV real trae unos pocos. */
export const MAX_TIPOS_RESUELTOS = 50;
const resueltasSchema = z.record(z.string().max(200), resueltaSchema)
  .refine(o => Object.keys(o).length <= MAX_TIPOS_RESUELTOS);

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

/** Por qué una fila de un tipo catalogado no se importa (sin rechazar el archivo). */
export type MotivoSinImportar = 'cantidad_cero' | 'sin_precio' | 'no_valida' | 'solo_primera';

export interface FilaSinImportar {
  etiqueta: string;
  hash: string;
  /** Día de la fila (AAAA-MM-DD). */
  fecha: string;
  activo: string;
  importe: number;
  motivo: MotivoSinImportar;
  /** Motivo concreto cuando es `no_valida`. */
  detalle?: string;
}

export interface ResueltasPreparadas {
  filas: FilaResuelta[];
  /** Hashes de las filas que el usuario ignoró: no se importan ni se avisan. */
  ignoradas: Set<string>;
  /** Filas de un tipo catalogado que no se importan, para avisar y que se registren a mano. */
  sinImportar: FilaSinImportar[];
}

export const SIN_RESUELTAS: ResueltasPreparadas = { filas: [], ignoradas: new Set(), sinImportar: [] };

/** Lo que se comparte entre los archivos de un lote al prepararlos. */
export interface EstadoLote {
  /**
   * Por tipo, su primera fila del lote (la que lleva los datos del asistente) y su activo. Sin «aplicar
   * a todas» es la única que se importa: una por lote, no por archivo. Con ella, las demás son «las otras».
   */
  primera: Map<string, { fila: FilaManual; activo: string }>;
}
export const nuevoEstadoLote = (): EstadoLote => ({ primera: new Map() });

/** Filas de tipo desconocido de un archivo ya leído, las que el asistente puede catalogar, en el orden del archivo. */
export function filasDesconocidas(exchange: Exchange, parse: CsvParseResult): FilaDesconocida[] {
  if (exchange === 'bitvavo') return [...(parse.desconocidas ?? [])].sort((a, b) => (a.fila ?? 0) - (b.fila ?? 0));
  const vistas = new Set<string>();
  const filas: FilaDesconocida[] = [];
  for (const e of parse.errors) {
    for (const r of e.rows) {
      if (ALL_KNOWN_OPERATIONS.has(r.operation) || vistas.has(r.rowHash)) continue;
      vistas.add(r.rowHash);
      filas.push({ etiqueta: r.operation, hash: r.rowHash, timestamp: r.time, activo: r.coin, importe: Math.abs(r.change), cuenta: r.account });
    }
  }
  // El asistente propone la primera fila del archivo: esa es la «primera» aquí también.
  const orden = new Map(parse.rawRows.map((r, i) => [r.hash, i]));
  return filas.sort((a, b) => (orden.get(a.hash) ?? 0) - (orden.get(b.hash) ?? 0));
}

function textoErrores(e: z.ZodError): string {
  return e.issues.map(i => i.message).join('; ');
}

/** Activos que entran en el propio archivo: una venta catalogada puede vender lo que ese archivo compra. */
function activosDelArchivo(parse: CsvParseResult): Set<string> {
  const out = new Set<string>();
  for (const tx of parse.transactions) {
    out.add(tx.asset.toUpperCase());
    if (tx.costAsset) out.add(tx.costAsset.toUpperCase());
  }
  return out;
}

const REPORTAR_CADA = 10;

/**
 * Valida y prepara las filas catalogadas de un archivo. Lanza ResueltaInvalidaError
 * con el motivo si la primera fila de un tipo (con los datos del asistente) no es
 * válida: así se rechaza antes de importar nada. Con «aplicar a todas», las demás
 * filas toman de su fila la fecha, el activo y la cantidad y el precio de mercado de
 * su día, y no heredan comisión, hash ni notas de la primera; si una no se puede
 * importar (cantidad 0, sin precio del día u otro motivo) se excluye con aviso y las
 * demás siguen. Límite: un activo que solo entra en otro archivo del lote no cuenta
 * como existente al validar.
 */
export async function prepararResueltas(
  exchange: Exchange, fileBuffer: Buffer, lectura: OpcionesLectura, resueltas: OperacionesResueltas,
  estado: EstadoLote = nuevoEstadoLote(), progreso?: (hechas: number, total: number) => void,
): Promise<ResueltasPreparadas> {
  if (Object.keys(resueltas).length === 0) return SIN_RESUELTAS;
  const parse = await parseExchangeCsv(exchange, fileBuffer, lectura);
  const porEtiqueta = new Map<string, FilaDesconocida[]>();
  for (const f of filasDesconocidas(exchange, parse)) {
    if (!Object.hasOwn(resueltas, f.etiqueta)) continue;
    porEtiqueta.set(f.etiqueta, [...(porEtiqueta.get(f.etiqueta) ?? []), f]);
  }

  const enArchivo = activosDelArchivo(parse);
  const out: ResueltasPreparadas = { filas: [], ignoradas: new Set(), sinImportar: [] };
  // Un precio por tipo, activo y día: no una consulta por fila (#829).
  const precios = new Map<string, Promise<number | null>>();
  const precioDe = (tipo: string, activo: string, marca: Date) => {
    const clave = `${tipo}|${activo}|${marca.toISOString().slice(0, 10)}`;
    let p = precios.get(clave);
    if (!p) { p = resolveFinalPricePerUnit(tipo, null, activo, marca.toISOString()); precios.set(clave, p); }
    return p;
  };
  const sin = (etiqueta: string, f: FilaDesconocida, motivo: MotivoSinImportar, detalle?: string) =>
    out.sinImportar.push({ etiqueta, hash: f.hash, fecha: f.timestamp.toISOString().slice(0, 10), activo: f.activo, importe: f.importe, motivo, ...(detalle ? { detalle } : {}) });

  const total = [...porEtiqueta.values()].reduce((n, filas) => n + filas.length, 0);
  let hechas = 0;
  const avanzar = () => { hechas++; if (hechas % REPORTAR_CADA === 0 || hechas === total) progreso?.(hechas, total); };

  for (const [etiqueta, filas] of porEtiqueta) {
    const { data, applyToAll } = resueltas[etiqueta];
    if (data.operationType === 'IGNORED') { filas.forEach(f => { out.ignoradas.add(f.hash); avanzar(); }); continue; }
    for (const f of filas) {
      const donde = `«${etiqueta}» (${f.activo}, ${f.timestamp.toISOString().slice(0, 10)})`;
      const primera = estado.primera.get(etiqueta);
      const esPrimera = !primera;
      if (!applyToAll && primera) { sin(etiqueta, f, 'solo_primera'); avanzar(); continue; }

      let propios: Record<string, unknown>;
      if (esPrimera) {
        propios = { ...data, timestamp: data.timestamp ?? f.timestamp.toISOString() };
      } else {
        // Las demás filas del tipo: su fecha, activo y cantidad, y lo que es de la primera fila (comisión,
        // hash on-chain, notas, importes y precio) se queda fuera; wallet y destino sí se heredan.
        if (!(f.importe > 0)) { sin(etiqueta, f, 'cantidad_cero'); avanzar(); continue; }
        const operationType = String(data.operationType);
        propios = {
          ...data, timestamp: f.timestamp.toISOString(), asset: f.activo, amount: f.importe, amountNet: f.importe,
          pricePerUnit: null, costAmount: null, feeAsset: null, feeAmount: null, notes: null, txHash: null,
          // Cada pérdida se justifica por separado (#708): la marca no se hereda.
          perdidaJustificada: false,
        };
        // El activo del catálogo elegido en el asistente es del activo de la primera fila.
        if (f.activo.toUpperCase() !== primera?.activo) delete propios.activoCatalogo;
        // El tipo lleva precio (la primera fila lo tiene): sin el de mercado de su día, no se inventa.
        if (primera && primera.fila.pricePerUnit !== null) {
          const precio = await precioDe(operationType, f.activo, f.timestamp);
          if (precio === null) { sin(etiqueta, f, 'sin_precio'); avanzar(); continue; }
          propios.pricePerUnit = precio;
        }
      }
      const v = transactionFieldsSchema.safeParse(propios);
      if (!v.success) {
        if (esPrimera) throw new ResueltaInvalidaError(`La operación catalogada ${donde} no es válida: ${textoErrores(v.error)}. No se ha importado nada.`);
        sin(etiqueta, f, 'no_valida', textoErrores(v.error)); avanzar(); continue;
      }
      const op = await prepararOperacion(v.data, null, enArchivo);
      if ('error' in op) {
        if (esPrimera) throw new ResueltaInvalidaError(`La operación catalogada ${donde} no es válida: ${op.error}. No se ha importado nada.`);
        sin(etiqueta, f, 'no_valida', op.error); avanzar(); continue;
      }
      if (esPrimera) estado.primera.set(etiqueta, { fila: op.fila, activo: String(v.data.asset ?? '').toUpperCase() });
      out.filas.push({ fila: op.fila, hash: f.hash, etiqueta, cuenta: f.cuenta, activoCatalogo: op.activoCatalogo });
      avanzar();
    }
  }
  return out;
}

const TEXTO_MOTIVO: Record<MotivoSinImportar, string> = {
  cantidad_cero: 'tienen cantidad 0',
  sin_precio: 'no tienen precio de mercado de su día',
  no_valida: 'no son válidas',
  solo_primera: 'no se marcó «Aplicar a todas las operaciones del tipo»',
};

export interface AvisoSinImportar {
  etiqueta: string;
  motivo: MotivoSinImportar;
  filas: number;
  /** Frase para el usuario, con el motivo y qué hacer. */
  mensaje: string;
  /** Las primeras filas, para registrarlas a mano. */
  ejemplos: { fecha: string; activo: string; importe: number }[];
}

const MAX_EJEMPLOS = 5;

/** Un aviso por tipo y motivo, con el recuento de filas (cada fila se cuenta una vez). */
export function agruparSinImportar(filas: readonly FilaSinImportar[]): AvisoSinImportar[] {
  const grupos = new Map<string, AvisoSinImportar>();
  const vistas = new Set<string>();
  for (const f of filas) {
    if (vistas.has(f.hash)) continue;
    vistas.add(f.hash);
    const clave = `${f.etiqueta}|${f.motivo}|${f.detalle ?? ''}`;
    let g = grupos.get(clave);
    if (!g) {
      const por = f.motivo === 'no_valida' && f.detalle ? `no son válidas (${f.detalle})` : TEXTO_MOTIVO[f.motivo];
      g = { etiqueta: f.etiqueta, motivo: f.motivo, filas: 0, mensaje: '', ejemplos: [] };
      g.mensaje = `«${f.etiqueta}»: {n} fila(s) no se importan porque ${por}. Regístralas a mano con «Nueva operación», en Historial.`;
      grupos.set(clave, g);
    }
    g.filas++;
    if (g.ejemplos.length < MAX_EJEMPLOS) g.ejemplos.push({ fecha: f.fecha, activo: f.activo, importe: f.importe });
  }
  return [...grupos.values()].map(g => ({ ...g, mensaje: g.mensaje.replace('{n}', String(g.filas)) }));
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
 * exclusión de las filas que ya se tratan aparte (catalogadas, ignoradas o con su
 * propio aviso de «sin importar»): así cada fila se cuenta una sola vez.
 * Devuelve, por hash, lo que el importador debe respetar de la elección.
 */
export function aplicarResueltas(parse: CsvParseResult, r: ResueltasPreparadas): Map<string, FilaResuelta> {
  const porHash = new Map(r.filas.map(f => [f.hash, f]));
  if (porHash.size === 0 && r.ignoradas.size === 0 && r.sinImportar.length === 0) return porHash;
  parse.transactions.push(...r.filas.map(comoParseada));
  const tratadas = new Set<string>([...porHash.keys(), ...r.ignoradas, ...r.sinImportar.map(f => f.hash)]);
  const resueltaFila = new Set<number>();
  for (const f of parse.desconocidas ?? []) {
    if (f.fila !== undefined && tratadas.has(f.hash)) resueltaFila.add(f.fila);
  }
  parse.errors = parse.errors.filter(e => {
    if (e.fila !== undefined) return !resueltaFila.has(e.fila);
    // Un grupo de Binance: se quita solo si todas sus filas ya se tratan aparte.
    return e.rows.length === 0 || e.rows.some(row => !tratadas.has(row.rowHash));
  });
  if (parse.excluidas) parse.excluidas = parse.excluidas.filter(e => !resueltaFila.has(e.fila));
  return porHash;
}
