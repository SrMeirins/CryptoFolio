import type { EventoFiscal, Rendimiento } from '../eventosAnio';
import { baseAhorro, compensarPerdidas, type AnioFiscal } from '../compensacion';
import { calcularIrpfAhorro } from '../irpf';
import type { Escala } from '../escalasAhorro';
import type { FeePaymentEffect } from '../../history/consumptionRole';
import { rotuloTipoFiscal } from '../tipoFiscal';

// Datos de una exportación fiscal (#547), comunes a CSV, Renta Web, Excel y
// PDF: así los totales de cada formato son los mismos y coinciden con la
// pantalla. Función pura. Las operaciones se agrupan por transacción y activo
// como en la tabla de Operaciones (una venta que consume varios lotes es una
// fila, y el BNB de su comisión, otra, #669); el detalle por lote va en «Lotes FIFO».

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

const round2 = (n: number) => Math.round(n * 100) / 100;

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
  /** Resultado que computa: sin la pérdida no computable (#708). */
  resultado: number;
  /** Pérdida no computable de la operación (#708, art. 33.5 LIRPF): negativa o 0; no suma en los totales. */
  noComputable: number;
  lotes: number;
}

export interface LoteExport {
  fecha: string;
  activo: string;
  clave: string;
  descripcion: string;
  cantidad: number;
  fechaAdquisicion: string;
  wallet: string;
  valorTransmision: number;
  gastosTransmision: number;
  valorAdquisicion: number;
  gastosAdquisicion: number;
  /** Resultado que computa: 0 si la pérdida del lote no computa (#708). */
  resultado: number;
  /** Pérdida no computable del lote (#708): negativa o 0. */
  noComputable: number;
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
  operaciones: number;
  rendimientos: number;
}

export interface DatosExport {
  year: number;
  resumen: ResumenExport;
  compensacion: CompensacionExport[];
  activos: ActivoExport[];
  operaciones: OperacionExport[];
  rendimientos: RendimientoExport[];
  lotes: LoteExport[];
  /** Operaciones del ejercicio valoradas a 0 € por falta de precio (#706); el PDF lo avisa en la primera página. */
  sinPrecio?: number;
}

export function construirExport(e: {
  year: number;
  eventos: readonly EventoFiscal[];
  rendimientos: readonly Rendimiento[];
  /** Años fiscales hasta el exportado (incluido). */
  anios: readonly AnioFiscal[];
  tipos: readonly number[] | Escala;
}): DatosExport {
  // Pérdida no computable (#708): el lote conserva sus valores, pero su
  // resultado no suma; va aparte en «No computable».
  const computa = (ev: EventoFiscal) => ev.noComputable ? 0 : ev.gananciaPerdidaEur;
  const noComputa = (ev: EventoFiscal) => ev.noComputable ? ev.gananciaPerdidaEur : 0;
  // Operaciones: una fila por transacción y activo, sumando sus lotes.
  const porTxActivo = new Map<string, OperacionExport>();
  for (const ev of e.eventos) {
    const clave = `${ev.txId}|${ev.activoTransmitido}`;
    const op = porTxActivo.get(clave);
    if (op) {
      op.cantidad += ev.cantidadTransmitida;
      op.valorTransmision += ev.valorTransmisionEur;
      op.gastosTransmision += ev.gastosTransmisionEur;
      op.valorAdquisicion += ev.valorAdquisicionEur;
      op.gastosAdquisicion += ev.gastosAdquisicionEur;
      op.resultado += computa(ev);
      op.noComputable += noComputa(ev);
      op.lotes += 1;
      op.revisar ||= ev.contrapartidaRevisar;
    } else {
      porTxActivo.set(clave, {
        fecha: ev.fecha, tipo: rotuloTipoFiscal(ev), pagoComision: ev.pagoComision, activo: ev.activoTransmitido, cantidad: ev.cantidadTransmitida, wallet: ev.wallet,
        canal: ev.canal ? CANAL[ev.canal] ?? '' : '', clave: ev.contrapartidaClave, descripcion: ev.contrapartidaDescripcion,
        revisar: ev.contrapartidaRevisar,
        valorTransmision: ev.valorTransmisionEur, gastosTransmision: ev.gastosTransmisionEur,
        valorAdquisicion: ev.valorAdquisicionEur, gastosAdquisicion: ev.gastosAdquisicionEur,
        resultado: computa(ev), noComputable: noComputa(ev), lotes: 1,
      });
    }
  }
  const operaciones = [...porTxActivo.values()].map(o => ({
    ...o,
    valorTransmision: round2(o.valorTransmision), gastosTransmision: round2(o.gastosTransmision),
    valorAdquisicion: round2(o.valorAdquisicion), gastosAdquisicion: round2(o.gastosAdquisicion), resultado: round2(o.resultado),
    noComputable: round2(o.noComputable),
  }));

  const lotes: LoteExport[] = e.eventos.map(ev => ({
    fecha: ev.fecha, activo: ev.activoTransmitido, clave: ev.contrapartidaClave, descripcion: ev.contrapartidaDescripcion, cantidad: ev.cantidadTransmitida, fechaAdquisicion: ev.fechaAdquisicion, wallet: ev.wallet,
    valorTransmision: round2(ev.valorTransmisionEur), gastosTransmision: round2(ev.gastosTransmisionEur),
    valorAdquisicion: round2(ev.valorAdquisicionEur), gastosAdquisicion: round2(ev.gastosAdquisicionEur),
    resultado: round2(computa(ev)), noComputable: round2(noComputa(ev)),
  }));

  const rendimientos: RendimientoExport[] = e.rendimientos.map(r => ({
    fecha: r.fecha, tipo: r.tipo, base: r.base === 'general' ? 'General' : 'Ahorro', activo: r.activo, cantidad: r.cantidad, wallet: r.wallet, valor: round2(r.valorEur),
    sinPrecio: r.sinPrecio,
  }));

  // Ganancias y pérdidas por lote consumido, como el resumen y el desglose de
  // la pantalla: una venta con lotes en ganancia y en pérdida suma a los dos.
  const porActivo = new Map<string, ActivoExport>();
  for (const o of operaciones) {
    const a = porActivo.get(o.activo) ?? { activo: o.activo, operaciones: 0, ganancias: 0, perdidas: 0, neto: 0, noComputable: 0 };
    a.operaciones += 1;
    porActivo.set(o.activo, a);
  }
  for (const l of e.eventos) {
    const a = porActivo.get(l.activoTransmitido)!;
    if (l.noComputable) { a.noComputable += l.gananciaPerdidaEur; continue; }
    if (l.gananciaPerdidaEur >= 0) a.ganancias += l.gananciaPerdidaEur; else a.perdidas += l.gananciaPerdidaEur;
    a.neto += l.gananciaPerdidaEur;
  }
  const activos = [...porActivo.values()]
    .map(a => ({ ...a, ganancias: round2(a.ganancias), perdidas: round2(a.perdidas), neto: round2(a.neto), noComputable: round2(a.noComputable) }))
    .sort((x, y) => Math.abs(y.neto) - Math.abs(x.neto) || x.activo.localeCompare(y.activo));

  // Compensación y cuota del ejercicio, con el mismo cálculo que la pantalla.
  const { detalle, origenes } = compensarPerdidas(e.anios);
  const d = detalle.find(x => x.year === e.year);
  const base = d ? Math.max(0, baseAhorro(d)) : 0;
  const compensacion: CompensacionExport[] = origenes
    .filter(o => o.year < e.year && o.original > 0.005)
    .map(o => {
      const apl = o.aplicaciones.filter(a => a.year === e.year).reduce((s, a) => s + a.patrim + a.rend, 0);
      return { anio: o.year, original: round2(o.original), aplicadaEnEjercicio: round2(apl), pendiente: round2(o.pendiente), caducaEn: o.caducaEn };
    })
    .filter(c => c.aplicadaEnEjercicio > 0.005 || c.pendiente > 0.005);

  const ganancias = round2(e.eventos.reduce((s, l) => s + Math.max(0, computa(l)), 0));
  const perdidas = round2(e.eventos.reduce((s, l) => s + Math.min(0, computa(l)), 0));
  const resumen: ResumenExport = {
    ganancias, perdidas, neto: round2(ganancias + perdidas),
    noComputable: round2(e.eventos.reduce((s, l) => s + noComputa(l), 0)),
    rendimientosAhorro: round2(rendimientos.filter(r => r.base === 'Ahorro').reduce((s, r) => s + r.valor, 0)),
    rendimientosGeneral: round2(rendimientos.filter(r => r.base === 'General').reduce((s, r) => s + r.valor, 0)),
    compensado: round2(compensacion.reduce((s, c) => s + c.aplicadaEnEjercicio, 0)),
    baseAhorro: round2(base),
    cuota: round2(calcularIrpfAhorro(base, e.tipos)),
    operaciones: operaciones.length,
    rendimientos: rendimientos.length,
  };

  return { year: e.year, resumen, compensacion, activos, operaciones, rendimientos, lotes };
}

/** Fecha AAAA-MM-DD en DD/MM/AAAA. */
export const fechaEs = (iso: string) => {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
};
