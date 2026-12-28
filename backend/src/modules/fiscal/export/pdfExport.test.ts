import { describe, expect, it } from 'vitest';
import PDFDocument from 'pdfkit';
import { inflateSync } from 'zlib';
import { anchoCelda, avisoSinPrecioPdf, cant, COLS_OPERACIONES, eur, notaNoComputable, notaPagoComision, pdfBuffer } from './pdfExport';
import { avisoDeficit, avisoRecalculo, construirExport } from './datosExport';
import { csvGeneral } from './csvExport';
import type { EventoFiscal, Rendimiento } from '../eventosAnio';

// PDF imprimible (#547): formato de importes y paginación de un ejercicio largo. Datos sintéticos.
const ev = (i: number): EventoFiscal => ({
  fecha: '2025-03-01', fechaHora: '2025-03-01T10:00:00Z', tipo: 'SELL', activoTransmitido: 'AAA', activoRecibido: 'EUR',
  cantidadTransmitida: 1, contrapartidaClave: 'F', contrapartidaDescripcion: 'Euros', contrapartidaRevisar: false,
  valorTransmisionEur: 100, gastosTransmisionEur: 0, valorAdquisicionEur: 50, gastosAdquisicionEur: 0, gananciaPerdidaEur: 50,
  wallet: 'Uno', txId: `t${i}`, fechaAdquisicion: '2024-01-01', eventId: `e${i}`, comisionCompraEur: 0, esConvert: false, valoracion: null,
  valorEntregadoEur: null, valorRecibidoEur: null, canal: 'orden', pagoComision: null, permutaWrapStaking: false, noComputable: false, perdidaJustificada: false, sinLote: false, posiblePerdidaDiferida: false,
});
/** Texto de cada página: se descomprimen sus contenidos y se leen las cadenas hexadecimales de pdfkit. */
function textoPaginas(pdf: Buffer): string[] {
  const bruto = pdf.toString('latin1');
  const textos: string[] = [];
  for (const m of bruto.matchAll(/stream\r?\n/g)) {
    const inicio = m.index! + m[0].length;
    const fin = bruto.indexOf('endstream', inicio);
    let contenido: string;
    try { contenido = inflateSync(pdf.subarray(inicio, fin)).toString('latin1'); } catch { continue; }
    const hex = [...contenido.matchAll(/<([0-9a-fA-F]+)>/g)].map(h => Buffer.from(h[1], 'hex').toString('latin1')).join('');
    if (hex.includes('Página ')) textos.push(hex);
  }
  return textos;
}
/** Cada texto de cada página con su y (en la página, de arriba abajo), según el Tm que escribe pdfkit. */
function textosConY(pdf: Buffer): { y: number; texto: string }[][] {
  const bruto = pdf.toString('latin1');
  const paginasT: { y: number; texto: string }[][] = [];
  for (const m of bruto.matchAll(/stream\r?\n/g)) {
    const inicio = m.index! + m[0].length;
    let contenido: string;
    try { contenido = inflateSync(pdf.subarray(inicio, bruto.indexOf('endstream', inicio))).toString('latin1'); } catch { continue; }
    if (!contenido.includes(' Tm')) continue;
    const textos = [...contenido.matchAll(/1 0 0 1 [\d.]+ ([\d.]+) Tm\s*\/F\d+ [\d.]+ Tf\s*\[([^\]]*)\] TJ/g)].map(t => ({
      y: 595.28 - Number(t[1]),
      texto: [...t[2].matchAll(/<([0-9a-fA-F]+)>/g)].map(h => Buffer.from(h[1], 'hex').toString('latin1')).join(''),
    }));
    paginasT.push(textos);
  }
  return paginasT;
}
const PH_PAG = 595.28, TOP_PAG = 0;
const paginas = (pdf: Buffer) => (pdf.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length;

describe('pdfExport', () => {
  it('importes con punto de miles (también de 4 cifras) y coma decimal, sin -0,00', () => {
    expect(eur(1234.5)).toBe('1.234,50 €');
    expect(eur(-1234567.891)).toBe('-1.234.567,89 €');
    expect(eur(-0.001)).toBe('0,00 €');
    expect(cant(0.123)).toBe('0,123');
    expect(cant(1234)).toBe('1.234');
  });

  it('un ejercicio largo ocupa varias páginas, sin páginas de más', async () => {
    const corto = construirExport({ year: 2025, eventos: [ev(0)], rendimientos: [], anios: [{ year: 2025, netoGP: 50, rendimientos: 0 }], tipos: [19, 21, 23, 27, 30] });
    const largo = construirExport({ year: 2025, eventos: Array.from({ length: 120 }, (_, i) => ev(i)), rendimientos: [], anios: [{ year: 2025, netoGP: 6000, rendimientos: 0 }], tipos: [19, 21, 23, 27, 30] });
    const p1 = paginas(await pdfBuffer(corto, ['resumen', 'operaciones'], '13/11/2026'));
    const p2 = paginas(await pdfBuffer(largo, ['resumen', 'operaciones'], '13/11/2026'));
    expect(p1).toBe(1);
    // ~30 filas por página: 120 operaciones y el resumen caben en 5 páginas como mucho.
    expect(p2).toBeGreaterThanOrEqual(4);
    expect(p2).toBeLessThanOrEqual(6);
  });

  it('una comisión en BNB sale como «Pago de comisión» con la nota del detalle (#669)', async () => {
    const venta = { ...ev(0), activoTransmitido: 'XRP' };
    const bnb = { ...ev(0), eventId: 'b0', activoTransmitido: 'BNB', activoRecibido: null, gananciaPerdidaEur: 2, pagoComision: 'obtenido' as const };
    const d = construirExport({ year: 2025, eventos: [venta, bnb], rendimientos: [], anios: [{ year: 2025, netoGP: 52, rendimientos: 0 }], tipos: [19, 21, 23, 27, 30] });
    expect(d.operaciones.map(o => o.tipo)).toEqual(['Venta', 'Pago de comisión']);
    expect(notaPagoComision(d)).toBe('Pago de comisión: el activo entregado para pagar la comisión de una compra o una venta (por ejemplo, BNB). '
      + 'En una compra, su valor ya se suma al coste; en una venta, se resta de lo obtenido. Su resultado ya está en el total.');
    expect(paginas(await pdfBuffer(d, ['operaciones'], '13/11/2026'))).toBe(1);
  });

  it('la comisión de una devolución de margen en otro activo sale como «Pago de comisión» y la nota la explica (#879)', () => {
    const bnb = { ...ev(0), tipo: 'MARGIN_REPAY', activoTransmitido: 'BNB', activoRecibido: null, pagoComision: 'aparte' as const };
    const d = construirExport({ year: 2025, eventos: [bnb], rendimientos: [], anios: [{ year: 2025, netoGP: 50, rendimientos: 0 }], tipos: [19, 21, 23, 27, 30] });
    expect(d.operaciones.map(o => o.tipo)).toEqual(['Pago de comisión']);
    expect(notaPagoComision(d)).toContain('En una devolución de margen, es una transmisión aparte de lo devuelto.');
  });

  it('«Pago de comisión» cabe entero en la columna Tipo, sin puntos suspensivos (#669)', () => {
    const doc = new PDFDocument();
    doc.font('Helvetica').fontSize(7.5);
    const tipo = COLS_OPERACIONES.findIndex(c => c.titulo === 'Tipo');
    expect(doc.widthOfString('Pago de comisión')).toBeLessThanOrEqual(anchoCelda(COLS_OPERACIONES, tipo));
  });

  it('ningún texto de la tabla se corta con puntos suspensivos: «Moneda de curso legal» sale entero (#859)', async () => {
    const largo = { ...ev(0), contrapartidaDescripcion: 'Moneda de curso legal', wallet: 'Cartera principal de largo plazo' };
    const d = construirExport({ year: 2025, eventos: [largo], rendimientos: [], anios: [{ year: 2025, netoGP: 50, rendimientos: 0 }], tipos: [19, 21, 23, 27, 30] });
    const [pagina] = textoPaginas(await pdfBuffer(d, ['operaciones'], '13/11/2026'));
    // Al partirse en líneas, el texto sale en trozos: se compara sin espacios.
    const plano = pagina.replace(/\s+/g, '');
    expect(plano).toContain('Monedadecursolegal');
    expect(plano).toContain('Carteraprincipaldelargoplazo');
    expect(pagina).not.toMatch(/…|\x85|\.\.\./);
  });

  it('paginación con descripciones largas: cabecera repetida, nada fuera de la página y sin puntos suspensivos (#859)', async () => {
    const larga = 'Descripción muy larga de la contraprestación que obliga a partir la celda en varias líneas dentro de la columna';
    const eventos = Array.from({ length: 80 }, (_, i) => ({ ...ev(i), contrapartidaDescripcion: `${larga} ${i}` }));
    const d = construirExport({ year: 2025, eventos, rendimientos: [], anios: [{ year: 2025, netoGP: 4000, rendimientos: 0 }], tipos: [19, 21, 23, 27, 30] });
    const pdf = await pdfBuffer(d, ['operaciones'], '13/11/2026');
    const pags = textosConY(pdf);
    expect(pags.length).toBeGreaterThan(1);
    for (const pag of pags) {
      expect(pag.some(t => t.texto === 'Resultado')).toBe(true);
      // El texto de las filas va por encima del pie (y = PH - M - 4) y de la cabecera de página.
      for (const t of pag.filter(t => t.y > TOP_PAG && t.y < PH_PAG - 40)) expect(t.y).toBeLessThanOrEqual(PH_PAG - 36 - 16);
      expect(pag.some(t => /…|\x85/.test(t.texto))).toBe(false);
    }
    expect(pags.flat().filter(t => t.texto.startsWith('Descripci')).length).toBe(80);
  });

  it('un ejercicio sin datos pone «Sin datos en este ejercicio.» en una sola línea a todo el ancho (#859)', async () => {
    const d = construirExport({ year: 2025, eventos: [], rendimientos: [], anios: [], tipos: [19, 21, 23, 27, 30] });
    const pags = textosConY(await pdfBuffer(d, ['operaciones', 'rendimientos', 'lotes'], '13/11/2026'));
    const sin = pags.flat().filter(t => t.texto.startsWith('Sin datos'));
    expect(sin).toHaveLength(3);
    for (const t of sin) expect(t.texto).toBe('Sin datos en este ejercicio.');
  });

  it('un total cuyo rótulo se parte en dos líneas no queda solo ni se corta (#859)', async () => {
    const noComp = (i: number) => ({ ...ev(i), noComputable: true, gananciaPerdidaEur: -10 });
    // Se barren recuentos de filas para que el total caiga justo en el borde de alguna página.
    for (let n = 20; n <= 34; n++) {
      const d = construirExport({ year: 2025, eventos: Array.from({ length: n }, (_, i) => noComp(i)), rendimientos: [], anios: [{ year: 2025, netoGP: 0, rendimientos: 0 }], tipos: [19, 21, 23, 27, 30] });
      const pags = textosConY(await pdfBuffer(d, ['operaciones'], '13/11/2026'));
      const total = pags.map((p, k) => ({ k, t: p.filter(x => x.texto.startsWith('Total')) })).filter(x => x.t.length > 0);
      expect(total.length).toBeGreaterThan(0);
      const ultima = pags[pags.length - 1];
      // El total comparte página con filas de datos o con la cabecera repetida, nunca va suelto.
      expect(ultima.some(t => t.texto === 'Resultado')).toBe(true);
      expect(ultima.filter(t => t.texto === 'Total' || t.texto.startsWith('Total n')).length).toBeGreaterThan(0);
      for (const p of pags) expect(p.some(t => /…|\x85/.test(t.texto))).toBe(false);
    }
  });

  it('sin pagos de comisión no hay nota', () => {
    const d = construirExport({ year: 2025, eventos: [ev(0)], rendimientos: [], anios: [{ year: 2025, netoGP: 50, rendimientos: 0 }], tipos: [19, 21, 23, 27, 30] });
    expect(notaPagoComision(d)).toBeNull();
  });

  it('avisa en la primera página de las operaciones con lotes insuficientes (#709)', async () => {
    expect(avisoDeficit(undefined)).toBeNull();
    expect(avisoDeficit({ total: 0, costeCero: 0 })).toBeNull();
    expect(avisoDeficit({ total: 1, costeCero: 0 })).toMatch(/^Aviso: 1 operación con lotes insuficientes en el ejercicio: el resultado puede estar infravalorado/);
    expect(avisoDeficit({ total: 3, costeCero: 1 })).toContain('En 1 de ellas se ha computado con coste 0');
    const prudente = avisoDeficit({ total: 2, costeCero: 2 });
    expect(prudente).toContain('computado con coste 0 (opción prudente), así que el resultado puede estar sobrevalorado');
    expect(prudente).not.toContain('infravalorado');
    const d = construirExport({ year: 2025, eventos: [], rendimientos: [], anios: [], tipos: [19, 21, 23, 27, 30] });
    const paginas = textoPaginas(await pdfBuffer({ ...d, sinPrecio: 1, deficits: { total: 2, costeCero: 0 } }, ['resumen'], '13/11/2026'));
    expect(paginas[0]).toContain('2 operaciones con lotes insuficientes');
    expect(paginas[0]).toContain('1 operación se ha valorado a 0');
  });

  it('avisa en la primera página de las operaciones sin precio, sin bloquear la exportación (#706)', async () => {
    expect(avisoSinPrecioPdf(0)).toBeNull();
    expect(avisoSinPrecioPdf(undefined)).toBeNull();
    expect(avisoSinPrecioPdf(1)).toMatch(/^Aviso: 1 operación se ha valorado a 0 € porque no había precio de mercado/);
    expect(avisoSinPrecioPdf(1234)).toMatch(/^Aviso: 1\.234 operaciones se han valorado a 0 €/);

    const d = construirExport({ year: 2025, eventos: Array.from({ length: 60 }, (_, i) => ev(i)), rendimientos: [], anios: [{ year: 2025, netoGP: 3000, rendimientos: 0 }], tipos: [19, 21, 23, 27, 30] });
    const con = textoPaginas(await pdfBuffer({ ...d, sinPrecio: 3 }, ['resumen', 'operaciones'], '13/11/2026'));
    expect(con.length).toBeGreaterThan(1);
    expect(con[0]).toContain('Página 1 de');
    expect(con[0]).toContain('3 operaciones se han valorado a 0');
    expect(con.slice(1).some(t => t.includes('se han valorado a 0'))).toBe(false);

    const sin = textoPaginas(await pdfBuffer(d, ['resumen', 'operaciones'], '13/11/2026'));
    expect(sin.some(t => t.includes('valorado a 0'))).toBe(false);
  });

  it('avisa en la primera página de un recálculo en curso o fallido, junto al de precios (#713)', async () => {
    expect(avisoRecalculo(undefined)).toBeNull();
    expect(avisoRecalculo('en-curso')).toMatch(/recálculo en curso.*no son definitivas/);
    expect(avisoRecalculo('fallido')).toMatch(/no se completó.*no son definitivas/);
    const d = construirExport({ year: 2025, eventos: Array.from({ length: 60 }, (_, i) => ev(i)), rendimientos: [], anios: [{ year: 2025, netoGP: 3000, rendimientos: 0 }], tipos: [19, 21, 23, 27, 30] });
    const con = textoPaginas(await pdfBuffer({ ...d, recalculo: 'fallido', sinPrecio: 3 }, ['resumen', 'operaciones'], '13/11/2026'));
    expect(con[0]).toContain('no son definitivas');
    expect(con[0]).toContain('3 operaciones se han valorado a 0');
    expect(con.slice(1).some(t => t.includes('no son definitivas'))).toBe(false);
    const sin = textoPaginas(await pdfBuffer(d, ['resumen', 'operaciones'], '13/11/2026'));
    expect(sin.some(t => t.includes('no son definitivas'))).toBe(false);
  });

  it('un rendimiento sin precio sale como «Sin precio», no a 0 €, y no suma (#707)', async () => {
    const rend = (p: Partial<Rendimiento>): Rendimiento => ({
      fecha: '2025-05-01', fechaHora: '2025-05-01T00:00:00Z', tipo: 'Staking', activo: 'BBB', cantidad: 2, valorEur: 30, wallet: 'Uno',
      base: 'ahorro', txId: 'r1', operacion: 'STAKING_REWARD', precioEur: 15, sinPrecio: false, estado: null, ...p,
    } as Rendimiento);
    const d = construirExport({
      year: 2025, eventos: [], tipos: [19, 21, 23, 27, 30], anios: [{ year: 2025, netoGP: 0, rendimientos: 30 }],
      rendimientos: [rend({}), rend({ txId: 'r2', activo: 'ZZZ', valorEur: 0, precioEur: null, sinPrecio: true })],
    });
    expect(d.resumen.rendimientosAhorro).toBe(30);
    const texto = textoPaginas(await pdfBuffer(d, ['rendimientos'], '15/12/2026')).join(' ');
    expect(texto).toContain('Sin precio');
    const filaZzz = csvGeneral(d).split('\r\n').find(l => l.includes(';ZZZ;'));
    expect(filaZzz?.endsWith(';')).toBe(true);
  });
});

describe('notaNoComputable (#708)', () => {
  it('explica las pérdidas no computables con su total y no sale si no hay', () => {
    const r = { noComputable: -40, operacionesNoComputables: 1 } as Parameters<typeof notaNoComputable>[0]['resumen'];
    expect(notaNoComputable({ resumen: r })).toContain(`Pérdidas no computables: ${eur(-40)}`);
    // Una pérdida sin justificar de coste 0 también se explica: sale en su tabla.
    expect(notaNoComputable({ resumen: { ...r, noComputable: 0 } })).toContain('0,00');
    expect(notaNoComputable({ resumen: { ...r, noComputable: 0, operacionesNoComputables: 0 } })).toBeNull();
  });

  it('«Por activo» lleva su columna, por fila y en el total', async () => {
    const nc: EventoFiscal = { ...ev(2), activoTransmitido: 'CCC', tipo: 'LOST', gananciaPerdidaEur: -41.5, noComputable: true };
    const d = construirExport({ year: 2025, eventos: [ev(1), nc], rendimientos: [], anios: [], tipos: [19, 21, 23, 27, 30] });
    const texto = textoPaginas(await pdfBuffer(d, ['activos'], '15/12/2026')).join(' ');
    expect(texto).toContain('No computable');
    expect(texto.match(/-41,50/g)).toHaveLength(2);
  });

  it('las lista en una tabla aparte, y sin ellas no hay tabla', async () => {
    const nc: EventoFiscal = { ...ev(2), tipo: 'GIFT_SENT', gananciaPerdidaEur: -40, noComputable: true };
    const pdf = async (eventos: EventoFiscal[]) => textoPaginas(await pdfBuffer(
      construirExport({ year: 2025, eventos, rendimientos: [], anios: [], tipos: [19, 21, 23, 27, 30] }), ['operaciones', 'lotes'], '15/12/2026')).join(' ');
    const con = await pdf([ev(1), nc]);
    expect(con).toContain('Operaciones no computables');
    expect(con).toContain('Lotes no computables');
    expect(await pdf([ev(1)])).not.toContain('no computables');
  });
});
