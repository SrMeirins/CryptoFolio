import { Response } from 'express';
import PDFDocument from 'pdfkit';
import { avisoDeficit, avisoRecalculo, adquisicionEs, fechaEs, TITULO_SECCION, type DatosExport, type Seccion } from './datosExport';
import { NOTA_PAGO_COMISION, ROTULO_PAGO_COMISION } from '../tipoFiscal';
import { redondearEur } from '../../../utils/redondeo';

// Informe fiscal en PDF (#547), pensado para imprimir: A4 apaisado, fondo
// blanco, márgenes de impresión, cabecera con el ejercicio y «Página N de M»
// en cada página. Las tablas repiten su cabecera al cambiar de página y no
// parten una fila. Secciones según lo elegido en el diálogo de exportar.

const PW = 841.89, PH = 595.28;
const M = 36;
const W = PW - 2 * M;
const TOP = M + 26;           // bajo la cabecera de página
const BOTTOM = PH - M - 16;   // sobre el pie
const ROW = 15;

const C_TEXT = '#0f172a', C_MUTED = '#475569', C_LINE = '#cbd5e1', C_HEAD = '#e2e8f0', C_ALT = '#f8fafc';
const C_POS = '#047857', C_NEG = '#b91c1c';
const C_AVISO = '#92400e', C_AVISO_FONDO = '#fffbeb';

/** Número con punto de miles y coma decimal (también con 4 cifras, que es-ES no agrupa). */
function miles(n: number, decimales: number, minimo = decimales): string {
  const [ent, dec = ''] = Math.abs(n).toFixed(decimales).split('.');
  const recortado = dec.replace(/0+$/, '').padEnd(minimo, '0');
  const negativo = n < 0 && /[1-9]/.test(ent + dec)
  return `${negativo ? '-' : ''}${ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}${recortado ? `,${recortado}` : ''}`;
}
export const eur = (n: number) => `${miles(redondearEur(n), 2)} €`;
export const cant = (n: number) => miles(n, 8, 0);

type Alin = 'left' | 'right';
interface ColPdf { titulo: string; ancho: number; alin?: Alin }
type Celda = { texto: string; color?: string; negrita?: boolean };

/** Ancho útil de una celda: el de la tabla repartido por pesos, menos el relleno. */
export const anchoCelda = (cols: readonly ColPdf[], i: number) => cols[i].ancho * W / cols.reduce((s, c) => s + c.ancho, 0) - 6;

// Tipo con sitio para «Pago de comisión» entero (#669), a costa de la contraprestación.
export const COLS_OPERACIONES: readonly ColPdf[] = [
  { titulo: 'Fecha', ancho: 0.8 }, { titulo: 'Tipo', ancho: 1.1 }, { titulo: 'Activo', ancho: 0.7 }, { titulo: 'Cantidad', ancho: 1, alin: 'right' },
  { titulo: 'Wallet', ancho: 1.2 }, { titulo: 'Canal', ancho: 0.8 }, { titulo: 'Clave', ancho: 0.6 }, { titulo: 'Contraprestación', ancho: 1.1 },
  { titulo: 'V. transmisión', ancho: 1, alin: 'right' }, { titulo: 'G. transm.', ancho: 0.8, alin: 'right' },
  { titulo: 'V. adquisición', ancho: 1, alin: 'right' }, { titulo: 'G. adq.', ancho: 0.8, alin: 'right' }, { titulo: 'Resultado', ancho: 1, alin: 'right' },
];

/**
 * Nota bajo la tabla de Operaciones si alguna fila es un pago de comisión
 * (#669), con el mismo texto que el detalle del Historial; null si no hay.
 */
export function notaPagoComision(d: Pick<DatosExport, 'operaciones'>): string | null {
  if (!d.operaciones.some(o => o.pagoComision)) return null;
  // La comisión de una devolución de margen (#879) solo se explica si la hay.
  const margen = d.operaciones.some(o => o.pagoComision === 'aparte')
    ? ` En una devolución de margen, ${NOTA_PAGO_COMISION.aparte}.` : '';
  return `${ROTULO_PAGO_COMISION}: el activo entregado para pagar la comisión de una compra o una venta (por ejemplo, BNB). `
    + `En una compra, ${NOTA_PAGO_COMISION.coste}; en una venta, ${NOTA_PAGO_COMISION.obtenido}.${margen} Su resultado ya está en el total.`;
}

/**
 * Nota bajo Operaciones y Lotes FIFO si hay pérdidas no computables (#708);
 * null si no hay.
 */
export function notaNoComputable(d: Pick<DatosExport, 'resumen'>): string | null {
  if (!d.resumen.operacionesNoComputables) return null;
  return `Pérdidas no computables: ${eur(d.resumen.noComputable)}. Son las de donaciones y las de pérdidas sin justificar `
    + '(art. 33.5 LIRPF): van en esta tabla aparte, con su resultado, y no restan del neto, la compensación ni la cuota.';
}

/**
 * Aviso de la primera página (#706) si hay operaciones valoradas a 0 € por
 * falta de precio de mercado; null si no hay ninguna.
 */
export function avisoSinPrecioPdf(n: number | undefined): string | null {
  if (!n || n <= 0) return null;
  const ops = n === 1 ? '1 operación se ha valorado' : `${miles(n, 0)} operaciones se han valorado`;
  return `Aviso: ${ops} a 0 € porque no había precio de mercado, así que las cifras de este informe son provisionales. `
    + 'Puedes verlas en CryptoFolio, en Fiscal, y volver a calcular cuando haya precio o indicarlo en cada operación.';
}

export function pdfBuffer(d: DatosExport, secciones: readonly Seccion[], generado: string): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: M, bufferPages: true, info: { Title: `Informe fiscal ${d.year}`, Creator: 'CryptoFolio' } });
  const trozos: Buffer[] = [];
  doc.on('data', (b: Buffer) => trozos.push(b));
  const fin = new Promise<Buffer>(resolve => doc.on('end', () => resolve(Buffer.concat(trozos))));

  let y = TOP;
  const nuevaPagina = () => { doc.addPage(); y = TOP; };
  const espacio = (h: number) => { if (y + h > BOTTOM) nuevaPagina(); };

  // El título reserva sitio para la cabecera de su tabla y dos filas: nunca queda huérfano al pie.
  const tituloSeccion = (t: string) => {
    espacio(30 + (ROW + 2) + ROW * 2);
    y += 6;
    doc.font('Helvetica-Bold').fontSize(12).fillColor(C_TEXT).text(t, M, y, { width: W });
    y += 18;
    doc.moveTo(M, y).lineTo(M + W, y).lineWidth(0.6).strokeColor(C_LINE).stroke();
    y += 6;
  };

  const tabla = (cols: readonly ColPdf[], filas: Celda[][], total?: Celda[]) => {
    const escala = W / cols.reduce((s, c) => s + c.ancho, 0);
    const anchos = cols.map(c => c.ancho * escala);
    const fuenteDe = (c: Celda, negrita: boolean) => (c.negrita || negrita ? 'Helvetica-Bold' : 'Helvetica');
    // Una celda que no cabe en su ancho se parte en varias líneas y la fila crece: nunca se corta con «…» (#859).
    // Una fila de una sola celda (p. ej. «Sin datos») ocupa todo el ancho de la tabla.
    const anchosDe = (celdas: Celda[]) => (celdas.length === 1 ? [W] : anchos);
    const altoFila = (celdas: Celda[], negrita = false, minimo = ROW) => {
      const ws = anchosDe(celdas);
      return Math.max(minimo, ...celdas.map((c, i) => doc.font(fuenteDe(c, negrita)).fontSize(7.5).heightOfString(c.texto, { width: ws[i] - 6 }) + 7));
    };
    const cabeceraCeldas: Celda[] = cols.map(c => ({ texto: c.titulo, negrita: true }));
    const cabecera = () => {
      const alto = altoFila(cabeceraCeldas, true, ROW + 2);
      doc.rect(M, y, W, alto).fill(C_HEAD);
      let x = M;
      cols.forEach((c, i) => {
        doc.font('Helvetica-Bold').fontSize(7.5).fillColor(C_TEXT).text(c.titulo, x + 3, y + 4, { width: anchos[i] - 6, align: c.alin ?? 'left' });
        x += anchos[i];
      });
      y += alto;
    };
    const fila = (celdas: Celda[], fondo?: string, negrita = false) => {
      const alto = altoFila(celdas, negrita);
      if (y + alto > BOTTOM) { nuevaPagina(); cabecera(); }
      if (fondo) doc.rect(M, y, W, alto).fill(fondo);
      const ws = anchosDe(celdas);
      let x = M;
      celdas.forEach((c, i) => {
        doc.font(fuenteDe(c, negrita)).fontSize(7.5).fillColor(c.color ?? C_TEXT)
          .text(c.texto, x + 3, y + 4, { width: ws[i] - 6, align: celdas.length === 1 ? 'left' : cols[i].alin ?? 'left' });
        x += ws[i];
      });
      y += alto;
    };
    espacio(ROW * 3);
    cabecera();
    if (filas.length === 0) fila([{ texto: 'Sin datos en este ejercicio.', color: C_MUTED }]);
    filas.forEach((f, i) => fila(f, i % 2 === 1 ? C_ALT : undefined));
    if (total) {
      if (y + altoFila(total, true) > BOTTOM) { nuevaPagina(); cabecera(); }
      doc.moveTo(M, y).lineTo(M + W, y).lineWidth(0.6).strokeColor(C_LINE).stroke();
      fila(total, undefined, true);
    }
    y += 8;
  };
  const nota = (texto: string | null) => {
    if (!texto) return;
    espacio(ROW * 2);
    doc.font('Helvetica').fontSize(7.5).fillColor(C_MUTED).text(texto, M, y, { width: W });
    y = doc.y + 8;
  };
  const subtitulo = (t: string) => {
    espacio(20 + (ROW + 2) + ROW * 2);
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor(C_TEXT).text(t, M, y, { width: W });
    y += 16;
  };
  const imp = (n: number): Celda => ({ texto: eur(n), color: n < 0 ? C_NEG : n > 0 ? C_POS : C_TEXT });
  const r = d.resumen;

  // Portada breve
  doc.font('Helvetica-Bold').fontSize(20).fillColor(C_TEXT).text(`Informe fiscal ${d.year}`, M, y);
  y += 28;
  doc.font('Helvetica').fontSize(9).fillColor(C_MUTED)
    .text(`Ganancias y pérdidas patrimoniales y rendimientos de criptomonedas. Generado el ${generado}. Método FIFO.`, M, y, { width: W });
  y += 22;

  // Recálculo pendiente (#713), operaciones sin precio (#706) y con lotes insuficientes (#709): avisos destacados antes de cualquier cifra.
  for (const aviso of [avisoRecalculo(d.recalculo), avisoSinPrecioPdf(d.sinPrecio), avisoDeficit(d.deficits)]) {
    if (!aviso) continue;
    doc.font('Helvetica-Bold').fontSize(9);
    const alto = doc.heightOfString(aviso, { width: W - 16 }) + 12;
    doc.rect(M, y, W, alto).lineWidth(0.8).fillAndStroke(C_AVISO_FONDO, C_AVISO);
    doc.fillColor(C_AVISO).text(aviso, M + 8, y + 6, { width: W - 16 });
    y += alto + 12;
  }

  for (const s of secciones) {
    tituloSeccion(TITULO_SECCION[s]);
    if (s === 'resumen') {
      tabla([{ titulo: 'Concepto', ancho: 3 }, { titulo: 'Importe', ancho: 1, alin: 'right' }], [
        [{ texto: 'Ganancias patrimoniales' }, imp(r.ganancias)],
        [{ texto: 'Pérdidas patrimoniales' }, imp(r.perdidas)],
        [{ texto: 'Neto de ganancias y pérdidas', negrita: true }, { ...imp(r.neto), negrita: true }],
        ...(r.noComputable ? [[{ texto: 'Pérdidas no computables (no restan)' }, imp(r.noComputable)]] : []),
        [{ texto: 'Rendimientos del capital mobiliario (base del ahorro)' }, imp(r.rendimientosAhorro)],
        [{ texto: 'Rentas de la base general (informativo)' }, imp(r.rendimientosGeneral)],
        [{ texto: 'Pérdidas de años anteriores compensadas' }, imp(r.compensado)],
        [{ texto: 'Base del ahorro', negrita: true }, { texto: eur(r.baseAhorro), negrita: true }],
        [{ texto: 'Cuota estimada del ahorro', negrita: true }, { texto: eur(r.cuota), negrita: true }],
        [{ texto: 'Operaciones, lotes consumidos y cobros de rendimientos' }, { texto: `${r.operaciones}, ${r.lotes} y ${r.rendimientos}` }],
      ]);
    } else if (s === 'compensacion') {
      tabla([
        { titulo: 'Año de la pérdida', ancho: 1 }, { titulo: 'Pérdida original', ancho: 1, alin: 'right' },
        { titulo: `Aplicada en ${d.year}`, ancho: 1, alin: 'right' }, { titulo: `Pendiente tras ${d.year}`, ancho: 1, alin: 'right' },
        { titulo: 'Caduca el 31/12 de', ancho: 1, alin: 'right' },
      ], d.compensacion.map(c => [{ texto: String(c.anio) }, { texto: eur(c.original) }, { texto: eur(c.aplicadaEnEjercicio) }, { texto: eur(c.pendiente) }, { texto: String(c.caducaEn) }]),
      [{ texto: 'Total' }, { texto: '' }, { texto: eur(r.compensado) }, { texto: eur(d.compensacion.reduce((t, c) => t + c.pendiente, 0)) }, { texto: '' }]);
    } else if (s === 'activos') {
      tabla([
        { titulo: 'Activo', ancho: 1.2 }, { titulo: 'Operaciones', ancho: 1, alin: 'right' }, { titulo: 'Ganancias', ancho: 1.4, alin: 'right' },
        { titulo: 'Pérdidas', ancho: 1.4, alin: 'right' }, { titulo: 'Neto', ancho: 1.4, alin: 'right' }, { titulo: 'No computable', ancho: 1.4, alin: 'right' },
      ], d.activos.map(a => [{ texto: a.activo }, { texto: String(a.operaciones) }, imp(a.ganancias), imp(a.perdidas), imp(a.neto), imp(a.noComputable)]),
      [{ texto: 'Total' }, { texto: String(r.operaciones) }, imp(r.ganancias), imp(r.perdidas), imp(r.neto), imp(r.noComputable)]);
    } else if (s === 'operaciones') {
      const filasOp = (ops: DatosExport['operaciones']) => ops.map(o => [
        { texto: fechaEs(o.fecha) }, { texto: o.tipo }, { texto: o.activo }, { texto: cant(o.cantidad) }, { texto: o.wallet }, { texto: o.canal },
        { texto: o.revisar ? 'Revisar' : o.clave, color: o.revisar ? C_NEG : undefined }, { texto: o.descripcion },
        { texto: eur(o.valorTransmision) }, { texto: eur(o.gastosTransmision) }, { texto: eur(o.valorAdquisicion) }, { texto: eur(o.gastosAdquisicion) }, imp(o.resultado),
      ]);
      tabla(COLS_OPERACIONES, filasOp(d.operaciones), [{ texto: 'Total' }, ...Array(11).fill({ texto: '' }), imp(r.neto)]);
      nota(notaPagoComision(d));
      // Pérdidas no computables (#708): tabla aparte, fuera del total.
      if (d.operacionesNoComputables.length > 0) {
        subtitulo('Operaciones no computables (art. 33.5 LIRPF)');
        tabla(COLS_OPERACIONES, filasOp(d.operacionesNoComputables), [{ texto: 'Total no computable' }, ...Array(11).fill({ texto: '' }), imp(r.noComputable)]);
        nota(notaNoComputable(d));
      }
    } else if (s === 'rendimientos') {
      tabla([
        { titulo: 'Fecha', ancho: 0.8 }, { titulo: 'Tipo', ancho: 1.2 }, { titulo: 'Base', ancho: 0.7 }, { titulo: 'Activo', ancho: 0.8 },
        { titulo: 'Cantidad', ancho: 1.1, alin: 'right' }, { titulo: 'Wallet', ancho: 1.4 }, { titulo: 'Valor', ancho: 1, alin: 'right' },
      ], d.rendimientos.map(x => [{ texto: fechaEs(x.fecha) }, { texto: x.tipo }, { texto: x.base }, { texto: x.activo }, { texto: cant(x.cantidad) }, { texto: x.wallet }, { texto: x.sinPrecio ? 'Sin precio' : eur(x.valor) }]),
      [{ texto: 'Total' }, ...Array(5).fill({ texto: '' }), { texto: eur(r.rendimientosAhorro + r.rendimientosGeneral) }]);
    } else {
      const colsLotes: ColPdf[] = [
        { titulo: 'Transmisión', ancho: 0.8 }, { titulo: 'Activo', ancho: 0.7 }, { titulo: 'Cantidad', ancho: 1, alin: 'right' }, { titulo: 'Adquisición', ancho: 0.8 },
        { titulo: 'Wallet', ancho: 1.2 }, { titulo: 'V. transmisión', ancho: 1, alin: 'right' }, { titulo: 'G. transm.', ancho: 0.8, alin: 'right' },
        { titulo: 'V. adquisición', ancho: 1, alin: 'right' }, { titulo: 'G. adq.', ancho: 0.8, alin: 'right' }, { titulo: 'Resultado', ancho: 1, alin: 'right' },
      ];
      const filasLotes = (lotes: DatosExport['lotes']) => lotes.map(l => [
        { texto: fechaEs(l.fecha) }, { texto: l.activo }, { texto: cant(l.cantidad) }, { texto: adquisicionEs(l.fechaAdquisicion) }, { texto: l.wallet },
        { texto: eur(l.valorTransmision) }, { texto: eur(l.gastosTransmision) }, { texto: eur(l.valorAdquisicion) }, { texto: eur(l.gastosAdquisicion) }, imp(l.resultado),
      ]);
      tabla(colsLotes, filasLotes(d.lotes), [{ texto: 'Total' }, ...Array(8).fill({ texto: '' }), imp(r.neto)]);
      if (d.lotesNoComputables.length > 0) {
        subtitulo('Lotes no computables (art. 33.5 LIRPF)');
        tabla(colsLotes, filasLotes(d.lotesNoComputables), [{ texto: 'Total no computable' }, ...Array(8).fill({ texto: '' }), imp(r.noComputable)]);
        nota(notaNoComputable(d));
      }
    }
  }

  // Cabecera y pie en todas las páginas, ya que se sabe cuántas hay.
  const { start, count } = doc.bufferedPageRange();
  for (let i = start; i < start + count; i++) {
    doc.switchToPage(i);
    // Sin margen inferior al escribir el pie: si no, pdfkit abriría una página nueva.
    doc.page.margins.bottom = 0;
    doc.font('Helvetica').fontSize(7.5).fillColor(C_MUTED)
      .text(`CryptoFolio · Informe fiscal ${d.year}`, M, M - 4, { width: W / 2, lineBreak: false })
      .text(`Página ${i - start + 1} de ${count}`, M + W / 2, PH - M - 4, { width: W / 2, align: 'right', lineBreak: false })
      .text('Estimación orientativa: revisa los datos antes de presentar la declaración.', M, PH - M - 4, { width: W / 2, lineBreak: false });
    doc.moveTo(M, M + 10).lineTo(M + W, M + 10).lineWidth(0.5).strokeColor(C_LINE).stroke();
  }
  doc.end();
  return fin;
}

export async function writePdfExport(res: Response, d: DatosExport, secciones: readonly Seccion[], generado: string): Promise<void> {
  const buf = await pdfBuffer(d, secciones, generado);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="fiscal_${d.year}.pdf"`);
  res.send(buf);
}
