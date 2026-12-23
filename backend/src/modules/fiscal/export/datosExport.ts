import type { EventoFiscal, Rendimiento } from '../eventosAnio';
import { baseAhorro, compensarPerdidas, type AnioFiscal } from '../compensacion';
import { calcularIrpfAhorro } from '../irpf';
import type { Escala } from '../escalasAhorro';
import type { FeePaymentEffect } from '../../history/consumptionRole';
import { rotuloTipoFiscal } from '../tipoFiscal';
import { redondearEur, repartirRedondeo } from '../../../utils/redondeo';

// Datos de una exportación fiscal (#547), comunes a CSV, Renta Web, Excel y
// PDF: así los totales de cada formato son los mismos y coinciden con la
// pantalla. Función pura. Las operaciones se agrupan por transacción y activo
// como en la tabla de Operaciones (una venta que consume varios lotes es una
// fila, y el BNB de su comisión, otra, #669); el detalle por lote va en «Lotes FIFO».
//
// Redondeo (#716): los totales se calculan sobre los valores sin redondear y se
// redondean al final, como la pantalla. Las filas reparten la diferencia de
// redondeo acumulada (repartirRedondeo), así que la columna suma su total, y
// cada fila de transmisión cumple
// (transmisión - gastos) - (adquisición + gastos) = resultado al céntimo.

export const SECCIONES = ['resumen', 'compensacion', 'activos', 'operaciones', 'rendimientos', 'lotes'] as const;
export type Seccion = typeof SECCIONES[number];

/** Preferencias del diálogo de exportar (#547), en app_config y editables en Ajustes > Fiscal. */
export const EXPORT_PREFS_KEY = 'export_preferencias';
export const FORMATOS_EXPORT = ['csv', 'rentaweb', 'excel', 'pdf'] as const;

export const TITULO_SECCION: Record<Seccion, string> = {
  resumen: 'Resumen',
  compensacion: 'Compensación',
  activos: 'Por activo',
  operaciones: 'Operaciones',
  rendimientos: 'Rendimientos',
  lotes: 'Lotes FIFO',
};

const CANAL: Record<string, string> = { orden: 'Orden', convert: 'Convert', saldos: 'Saldos a BNB', liquidacion: 'Liquidación' };

/**
 * Descuadre máximo de una fila que se atribuye al redondeo (#716). Uno mayor
 * viene de los datos, no del redondeo, y se deja a la vista sin repartirlo.
 */
const DESCUADRE_REDONDEO_EUR = 0.05;

interface FilaTransmision {
  valorTransmision: number;
  gastosTransmision: number;
  valorAdquisicion: number;
  gastosAdquisicion: number;
  resultado: number;
}

/**
 * Filas de transmisión al céntimo (#716): el resultado reparte la diferencia
 * acumulada, así que la columna suma el total sin redondear redondeado (el de
 * la pantalla), y el valor de adquisición absorbe lo que falte para que la fila
 * cumpla su relación. Si la dejara negativa (un lote con coste 0, #709), lo
 * absorbe el valor de transmisión.
 */
function cuadrarFilas<T extends FilaTransmision>(filas: readonly T[]): T[] {
  const resultados = repartirRedondeo(filas.map(f => f.resultado));
  return filas.map((f, i) => {
    const fila = {
      ...f,
      valorTransmision: redondearEur(f.valorTransmision), gastosTransmision: redondearEur(f.gastosTransmision),
      valorAdquisicion: redondearEur(f.valorAdquisicion), gastosAdquisicion: redondearEur(f.gastosAdquisicion),
      resultado: resultados[i],
    };
    const residuo = redondearEur(fila.valorTransmision - fila.gastosTransmision - fila.valorAdquisicion - fila.gastosAdquisicion - fila.resultado);
    if (residuo === 0 || Math.abs(residuo) > DESCUADRE_REDONDEO_EUR) return fila;
    const adquisicion = redondearEur(fila.valorAdquisicion + residuo);
    if (adquisicion >= 0) return { ...fila, valorAdquisicion: adquisicion };
    return { ...fila, valorAdquisicion: 0, valorTransmision: redondearEur(fila.valorTransmision - adquisicion) };
  });
}

/** Redondea `campo` de cada fila repartiendo la diferencia acumulada (#716). */
function repartirCampo<T>(filas: T[], campo: { [K in keyof T]: T[K] extends number ? K : never }[keyof T]): T[] {
  const partes = repartirRedondeo(filas.map(f => f[campo] as number));
  return filas.map((f, i) => ({ ...f, [campo]: partes[i] }));
}

export interface OperacionExport {
  fecha: string;
  /** Rótulo en castellano, el mismo que la pantalla (#669). */
  tipo: string;
  /** Pago de comisión en un tercer activo: qué pasa con su valor (#669); null en el resto. */
  pagoComision: FeePaymentEffect | null;
  activo: string;
  cantidad: number;
  wallet: string;
  canal: string;
  clave: string;
  descripcion: string;
  /** Sin clave segura: revisar antes de declarar (#531). */
  revisar: boolean;
  valorTransmision: number;
  gastosTransmision: number;
  valorAdquisicion: number;
  gastosAdquisicion: number;
  /** (transmisión - gastos) - (adquisición + gastos), también en las no computables. */
  resultado: number;
  /** Pérdida no computable (#708, art. 33.5 LIRPF): va en `operacionesNoComputables` y no suma en los totales. */
  noComputable: boolean;
  lotes: number;
}

export interface LoteExport {
  fecha: string;
  activo: string;
  clave: string;
  descripcion: string;
  cantidad: number;
  /** Vacía en la parte sin lote (#709): se computó con coste 0. */
  fechaAdquisicion: string;
  wallet: string;
  valorTransmision: number;
  gastosTransmision: number;
  valorAdquisicion: number;
  gastosAdquisicion: number;
  resultado: number;
  /** Pérdida no computable (#708): va en `lotesNoComputables`, nunca en Renta WEB. */
  noComputable: boolean;
}

/** `sinPrecio` (#707): sin precio registrado; `valor` es 0 y no suma, y la exportación lo marca en lugar de mostrar 0 €. */
export interface RendimientoExport { fecha: string; tipo: string; base: 'Ahorro' | 'General'; activo: string; cantidad: number; wallet: string; valor: number; sinPrecio: boolean }

/** `noComputable` (#708): pérdidas que no computan, fuera de `perdidas` y `neto`. */
export interface ActivoExport { activo: string; operaciones: number; ganancias: number; perdidas: number; neto: number; noComputable: number }

export interface CompensacionExport {
  anio: number;
  original: number;
  /** Lo aplicado en el ejercicio exportado (con ganancias y con rendimientos). */
  aplicadaEnEjercicio: number;
  /** Lo que queda tras el ejercicio exportado. */
  pendiente: number;
  caducaEn: number;
}

export interface ResumenExport {
  ganancias: number;
  perdidas: number;
  neto: number;
  /** Pérdidas no computables del ejercicio (#708): negativo o 0; no restan del neto. */
  noComputable: number;
  rendimientosAhorro: number;
  rendimientosGeneral: number;
  compensado: number;
  baseAhorro: number;
  cuota: number;
  /** Operaciones (#718): una transacción y un activo, computables y no computables. */
  operaciones: number;
  /** Lotes FIFO consumidos por esas operaciones (#718). */
  lotes: number;
  /** Filas de operaciones no computables (#708). */
  operacionesNoComputables: number;
  /** Cobros de rendimientos (#718). */
  rendimientos: number;
}

export interface DatosExport {
  year: number;
  resumen: ResumenExport;
  compensacion: CompensacionExport[];
  activos: ActivoExport[];
  /** Operaciones que computan; las no computables van aparte (#708). */
  operaciones: OperacionExport[];
  operacionesNoComputables: OperacionExport[];
  rendimientos: RendimientoExport[];
  /** Lotes que computan: lo único que va a Renta WEB. */
  lotes: LoteExport[];
  lotesNoComputables: LoteExport[];
  /** Operaciones del ejercicio valoradas a 0 € por falta de precio (#706); el PDF lo avisa en la primera página. */
  sinPrecio?: number;
  /** Operaciones del ejercicio con lotes insuficientes (#709) y cuántas se computaron con coste 0; lo avisan el PDF (primera página) y el Excel (primera hoja). */
  deficits?: { total: number; costeCero: number };
  /** Con un recálculo en curso o fallido (#713) las cifras no son definitivas: el PDF y el Excel lo avisan dentro; CSV, Renta Web y Excel, en el nombre. */
  recalculo?: 'en-curso' | 'fallido';
}

/**
 * Aviso del PDF (primera página) y del Excel (primera hoja) si alguna operación
 * del ejercicio transmitió más de lo que había en lotes (#709); null si no hay
 * ninguna. El CSV y Renta Web no lo llevan dentro: lo dicen Fiscal y el diálogo
 * de exportar.
 */
export function avisoDeficit(d: DatosExport['deficits']): string | null {
  if (!d || d.total <= 0) return null;
  const n = (v: number) => String(v).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const ops = `${n(d.total)} ${d.total === 1 ? 'operación' : 'operaciones'} con lotes insuficientes en el ejercicio`;
  const efecto = d.costeCero >= d.total
    ? 'la parte sin lote se ha computado con coste 0 (opción prudente), así que el resultado puede estar sobrevalorado. '
    : `el resultado puede estar infravalorado, porque la parte sin lote no computa. ${d.costeCero > 0 ? `En ${n(d.costeCero)} de ellas se ha computado con coste 0 (opción prudente). ` : ''}`;
  return `Aviso: ${ops}: ${efecto}`
    + 'Suele faltar importar operaciones anteriores o de otra wallet. Puedes verlas en CryptoFolio, en Fiscal.';
}

/** Aviso del PDF (primera página) y del Excel (primera hoja) si los lotes aún no corresponden a los datos (#713); null si están al día. */
export function avisoRecalculo(estado: DatosExport['recalculo']): string | null {
  if (!estado) return null;
  return estado === 'en-curso'
    ? 'Aviso: había un recálculo en curso al generar este informe, así que sus cifras no son definitivas. Vuelve a exportarlo cuando termine.'
    : 'Aviso: el último recálculo no se completó, así que las cifras de este informe no son definitivas. Pulsa «Recalcular las cifras» en CryptoFolio y vuelve a exportarlo.';
}

/**
 * Nombre del CSV, de Renta Web y del Excel, con «_provisional» si las cifras no
 * son definitivas (#713): en los dos primeros no hay sitio para un aviso dentro.
 */
export function nombreFichero(d: Pick<DatosExport, 'year' | 'recalculo'>, resto: string, extension: string): string {
  return `fiscal_${d.year}${resto}${d.recalculo ? '_provisional' : ''}.${extension}`;
}

export function construirExport(e: {
  year: number;
  eventos: readonly EventoFiscal[];
  rendimientos: readonly Rendimiento[];
  /** Años fiscales hasta el exportado (incluido). */
  anios: readonly AnioFiscal[];
  tipos: readonly number[] | Escala;
}): DatosExport {
  // Pérdida no computable (#708): sus lotes van en filas aparte, con su
  // resultado real (la regla de cada fila se cumple), y no suman en los
  // totales. Una donación con lotes en ganancia y en pérdida da dos filas.
  const porTxActivo = new Map<string, OperacionExport>();
  for (const ev of e.eventos) {
    const clave = `${ev.txId}|${ev.activoTransmitido}|${ev.noComputable}`;
    const op = porTxActivo.get(clave);
    if (op) {
      op.cantidad += ev.cantidadTransmitida;
      op.valorTransmision += ev.valorTransmisionEur;
      op.gastosTransmision += ev.gastosTransmisionEur;
      op.valorAdquisicion += ev.valorAdquisicionEur;
      op.gastosAdquisicion += ev.gastosAdquisicionEur;
      op.resultado += ev.gananciaPerdidaEur;
      op.lotes += 1;
      op.revisar ||= ev.contrapartidaRevisar;
    } else {
      porTxActivo.set(clave, {
        fecha: ev.fecha, tipo: rotuloTipoFiscal(ev), pagoComision: ev.pagoComision, activo: ev.activoTransmitido, cantidad: ev.cantidadTransmitida, wallet: ev.wallet,
        canal: ev.canal ? CANAL[ev.canal] ?? '' : '', clave: ev.contrapartidaClave, descripcion: ev.contrapartidaDescripcion,
        revisar: ev.contrapartidaRevisar,
        valorTransmision: ev.valorTransmisionEur, gastosTransmision: ev.gastosTransmisionEur,
        valorAdquisicion: ev.valorAdquisicionEur, gastosAdquisicion: ev.gastosAdquisicionEur,
        resultado: ev.gananciaPerdidaEur, noComputable: ev.noComputable, lotes: 1,
      });
    }
  }
  const sinRedondear = [...porTxActivo.values()];
  const operaciones = cuadrarFilas(sinRedondear.filter(o => !o.noComputable));
  const operacionesNoComputables = cuadrarFilas(sinRedondear.filter(o => o.noComputable));
  const todas = [...operaciones, ...operacionesNoComputables];

  const todosLotes: LoteExport[] = e.eventos.map(ev => ({
    fecha: ev.fecha, activo: ev.activoTransmitido, clave: ev.contrapartidaClave, descripcion: ev.contrapartidaDescripcion, cantidad: ev.cantidadTransmitida, fechaAdquisicion: ev.fechaAdquisicion, wallet: ev.wallet,
    valorTransmision: ev.valorTransmisionEur, gastosTransmision: ev.gastosTransmisionEur,
    valorAdquisicion: ev.valorAdquisicionEur, gastosAdquisicion: ev.gastosAdquisicionEur,
    resultado: ev.gananciaPerdidaEur, noComputable: ev.noComputable,
  }));
  const lotes = cuadrarFilas(todosLotes.filter(l => !l.noComputable));
  const lotesNoComputables = cuadrarFilas(todosLotes.filter(l => l.noComputable));

  // Cada base reparte su redondeo por separado: su columna suma su total.
  const rendimientos: RendimientoExport[] = e.rendimientos.map(r => ({
    fecha: r.fecha, tipo: r.tipo, base: r.base === 'general' ? 'General' : 'Ahorro', activo: r.activo, cantidad: r.cantidad, wallet: r.wallet, valor: r.valorEur,
    sinPrecio: r.sinPrecio,
  }));
  for (const base of ['Ahorro', 'General'] as const) {
    const indices = rendimientos.flatMap((r, i) => (r.base === base ? [i] : []));
    const partes = repartirRedondeo(indices.map(i => rendimientos[i].valor));
    indices.forEach((i, k) => { rendimientos[i] = { ...rendimientos[i], valor: partes[k] }; });
  }

  // Ganancias y pérdidas por lote consumido, como el resumen y el desglose de
  // la pantalla: una venta con lotes en ganancia y en pérdida suma a los dos.
  const porActivo = new Map<string, ActivoExport>();
  // Una operación es una transacción y un activo (#718): la parte computable y
  // la no computable de una misma donación cuentan como una.
  const operacionesDe = new Map<string, Set<string>>();
  for (const ev of e.eventos) {
    if (!operacionesDe.has(ev.activoTransmitido)) operacionesDe.set(ev.activoTransmitido, new Set());
    operacionesDe.get(ev.activoTransmitido)!.add(ev.txId);
  }
  for (const o of todas) {
    const a = porActivo.get(o.activo) ?? { activo: o.activo, operaciones: operacionesDe.get(o.activo)?.size ?? 0, ganancias: 0, perdidas: 0, neto: 0, noComputable: 0 };
    porActivo.set(o.activo, a);
  }
  for (const l of e.eventos) {
    const a = porActivo.get(l.activoTransmitido)!;
    if (l.noComputable) { a.noComputable += l.gananciaPerdidaEur; continue; }
    if (l.gananciaPerdidaEur >= 0) a.ganancias += l.gananciaPerdidaEur; else a.perdidas += l.gananciaPerdidaEur;
    a.neto += l.gananciaPerdidaEur;
  }
  // Ganancias, pérdidas y no computables reparten cada una su redondeo sobre su
  // propia suma; el neto sale de ganancias + pérdidas, para que cada fila cuadre
  // y un activo sin pérdidas siga con 0 (no con un céntimo de la diferencia).
  const ordenados = [...porActivo.values()].sort((x, y) => Math.abs(y.neto) - Math.abs(x.neto) || x.activo.localeCompare(y.activo));
  const activos = repartirCampo(repartirCampo(repartirCampo(ordenados, 'ganancias'), 'perdidas'), 'noComputable')
    .map(a => ({ ...a, neto: redondearEur(a.ganancias + a.perdidas) }));

  // Compensación y cuota del ejercicio, con el mismo cálculo que la pantalla.
  const { detalle, origenes } = compensarPerdidas(e.anios);
  const d = detalle.find(x => x.year === e.year);
  const base = d ? Math.max(0, baseAhorro(d)) : 0;
  const aplicadas = origenes
    .filter(o => o.year < e.year && o.original > 0.005)
    .map(o => ({
      anio: o.year, original: redondearEur(o.original), caducaEn: o.caducaEn, pendiente: o.pendiente,
      aplicadaEnEjercicio: o.aplicaciones.filter(a => a.year === e.year).reduce((s, a) => s + a.patrim + a.rend, 0),
    }))
    .filter(c => c.aplicadaEnEjercicio > 0.005 || c.pendiente > 0.005);
  const compensacion: CompensacionExport[] = repartirCampo(repartirCampo(aplicadas, 'aplicadaEnEjercicio'), 'pendiente')
    .map(({ anio, original, aplicadaEnEjercicio, pendiente, caducaEn }) => ({ anio, original, aplicadaEnEjercicio, pendiente, caducaEn }));

  // Totales sobre los valores sin redondear (#716), redondeados al final.
  const computables = e.eventos.filter(l => !l.noComputable);
  const suma = (valores: readonly number[]) => redondearEur(valores.reduce((s, v) => s + v, 0));
  const rendimientosDe = (b: Rendimiento['base']) => suma(e.rendimientos.filter(r => r.base === b).map(r => r.valorEur));
  const resumen: ResumenExport = {
    ganancias: suma(computables.map(l => Math.max(0, l.gananciaPerdidaEur))),
    perdidas: suma(computables.map(l => Math.min(0, l.gananciaPerdidaEur))),
    neto: suma(computables.map(l => l.gananciaPerdidaEur)),
    noComputable: suma(e.eventos.filter(l => l.noComputable).map(l => l.gananciaPerdidaEur)),
    rendimientosAhorro: rendimientosDe('ahorro'),
    rendimientosGeneral: rendimientosDe('general'),
    compensado: suma(aplicadas.map(c => c.aplicadaEnEjercicio)),
    baseAhorro: redondearEur(base),
    cuota: redondearEur(calcularIrpfAhorro(base, e.tipos)),
    operaciones: [...operacionesDe.values()].reduce((s, t) => s + t.size, 0),
    lotes: e.eventos.length,
    operacionesNoComputables: operacionesNoComputables.length,
    rendimientos: rendimientos.length,
  };

  return { year: e.year, resumen, compensacion, activos, operaciones, operacionesNoComputables, rendimientos, lotes, lotesNoComputables };
}

/** Fecha AAAA-MM-DD en DD/MM/AAAA. */
export const fechaEs = (iso: string) => {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
};

/** Fecha de adquisición de un lote en las exportaciones que son texto; «Sin lote» en la parte con coste 0 (#709). */
export const adquisicionEs = (iso: string) => (iso ? fechaEs(iso) : 'Sin lote');
