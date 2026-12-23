import { describe, expect, it } from 'vitest';
import { construirExport, fechaEs } from './datosExport';
import { csvRentaWeb } from './rentaWebExport';
import type { EventoFiscal, Rendimiento } from '../eventosAnio';

// Datos de exportación (#547). Eventos sintéticos; tipos por defecto.
const TIPOS = [19, 21, 23, 27, 30];
const ev = (p: Partial<EventoFiscal>): EventoFiscal => ({
  fecha: '2025-03-01', fechaHora: '2025-03-01T10:00:00Z', tipo: 'SELL', activoTransmitido: 'AAA', activoRecibido: 'EUR',
  cantidadTransmitida: 1, contrapartidaClave: 'F', contrapartidaDescripcion: 'Euros', contrapartidaRevisar: false,
  valorTransmisionEur: 100, gastosTransmisionEur: 1, valorAdquisicionEur: 50, gastosAdquisicionEur: 0, gananciaPerdidaEur: 49,
  wallet: 'Uno', txId: 't1', fechaAdquisicion: '2024-01-01', eventId: 'e1', comisionCompraEur: 0, esConvert: false, valoracion: null,
  valorEntregadoEur: null, valorRecibidoEur: null, canal: 'orden', pagoComision: null, permutaWrapStaking: false, noComputable: false, perdidaJustificada: false, sinLote: false, posiblePerdidaDiferida: false,
  ...p,
});
const rend = (p: Partial<Rendimiento>): Rendimiento => ({
  fecha: '2025-05-01', fechaHora: '2025-05-01T00:00:00Z', tipo: 'Staking', activo: 'BBB', cantidad: 2, valorEur: 30, wallet: 'Uno',
  base: 'ahorro', txId: 'r1', operacion: 'STAKING_REWARD', ...p,
} as Rendimiento);

describe('construirExport', () => {
  // t1 consume dos lotes, uno en ganancia y otro en pérdida; t2 es otra venta.
  const eventos = [
    ev({ eventId: 'e1', txId: 't1', gananciaPerdidaEur: 49 }),
    ev({ eventId: 'e2', txId: 't1', gananciaPerdidaEur: -9, valorAdquisicionEur: 109, fechaAdquisicion: '2024-06-01' }),
    ev({ eventId: 'e3', txId: 't2', activoTransmitido: 'CCC', gananciaPerdidaEur: -20, canal: 'convert', contrapartidaRevisar: true }),
  ];
  const datos = construirExport({
    year: 2025, eventos, tipos: TIPOS,
    rendimientos: [rend({}), rend({ base: 'general', tipo: 'Airdrop', valorEur: 10 })],
    anios: [{ year: 2024, netoGP: -100, rendimientos: 0 }, { year: 2025, netoGP: 20, rendimientos: 30 }],
  });

  it('una fila por operación, sumando sus lotes; el detalle por lote aparte', () => {
    expect(datos.operaciones).toHaveLength(2);
    expect(datos.operaciones[0]).toMatchObject({ activo: 'AAA', cantidad: 2, lotes: 2, resultado: 40, valorAdquisicion: 159, canal: 'Orden' });
    expect(datos.operaciones[1]).toMatchObject({ activo: 'CCC', canal: 'Convert', revisar: true });
    expect(datos.lotes.map(l => [l.fechaAdquisicion, l.resultado])).toEqual([['2024-01-01', 49], ['2024-06-01', -9], ['2024-01-01', -20]]);
  });

  it('ganancias y pérdidas por lote, como la pantalla, y el neto igual a la suma', () => {
    expect(datos.resumen).toMatchObject({ ganancias: 49, perdidas: -29, neto: 20, operaciones: 2, rendimientos: 2 });
    expect(datos.activos[0]).toMatchObject({ activo: 'AAA', operaciones: 1, ganancias: 49, perdidas: -9, neto: 40 });
    expect(datos.resumen).toMatchObject({ rendimientosAhorro: 30, rendimientosGeneral: 10 });
  });

  it('compensa la pérdida de 2024 y calcula la cuota con la base resultante', () => {
    expect(datos.compensacion).toEqual([{ anio: 2024, original: 100, aplicadaEnEjercicio: expect.any(Number), pendiente: expect.any(Number), caducaEn: 2028 }]);
    const c = datos.compensacion[0];
    expect(c.aplicadaEnEjercicio + c.pendiente).toBeCloseTo(100, 2);
    expect(datos.resumen.cuota).toBeCloseTo(datos.resumen.baseAhorro * 0.19, 2);
  });

  it('el BNB de la comisión es su propia fila «Pago de comisión», con los mismos totales (#669)', () => {
    // Venta de XRP por EUR con la comisión en BNB: dos consumos de la misma transacción.
    const venta = [
      ev({ eventId: 'x1', txId: 'v1', activoTransmitido: 'XRP', cantidadTransmitida: 100, gananciaPerdidaEur: 30 }),
      ev({ eventId: 'x2', txId: 'v1', activoTransmitido: 'BNB', activoRecibido: null, cantidadTransmitida: 0.01,
        valorTransmisionEur: 6, gastosTransmisionEur: 0, valorAdquisicionEur: 4, gananciaPerdidaEur: 2, pagoComision: 'obtenido' }),
    ];
    const d = construirExport({ year: 2025, eventos: venta, tipos: TIPOS, rendimientos: [], anios: [{ year: 2025, netoGP: 32, rendimientos: 0 }] });
    expect(d.operaciones.map(o => [o.activo, o.tipo, o.cantidad, o.pagoComision])).toEqual([
      ['XRP', 'Venta', 100, null], ['BNB', 'Pago de comisión', 0.01, 'obtenido'],
    ]);
    // Las cifras son las de los lotes: agrupar por activo no cambia ganancias ni neto.
    expect(d.resumen).toMatchObject({ ganancias: 32, perdidas: 0, neto: 32 });
    expect(d.activos.map(a => [a.activo, a.neto])).toEqual([['XRP', 30], ['BNB', 2]]);
  });

  it('la pérdida no computable va aparte y no resta del neto ni de la cuota (#708)', () => {
    const eventosNc = [
      ev({ eventId: 'g1', txId: 'd1', tipo: 'GIFT_SENT', activoRecibido: null, valorTransmisionEur: 60, gastosTransmisionEur: 0, valorAdquisicionEur: 100, gananciaPerdidaEur: -40, noComputable: true }),
      ev({ eventId: 'g2', txId: 'd1', tipo: 'GIFT_SENT', activoRecibido: null, valorTransmisionEur: 60, gastosTransmisionEur: 0, valorAdquisicionEur: 50, gananciaPerdidaEur: 10 }),
      ev({ eventId: 's1', txId: 's1', valorAdquisicionEur: 104, gananciaPerdidaEur: -5 }),
    ];
    const d = construirExport({ year: 2025, eventos: eventosNc, tipos: TIPOS, rendimientos: [], anios: [{ year: 2025, netoGP: 5, rendimientos: 0 }] });
    expect(d.resumen).toMatchObject({ ganancias: 10, perdidas: -5, neto: 5, noComputable: -40, baseAhorro: 5, operaciones: 2, lotes: 3, operacionesNoComputables: 1 });
    // La donación con un lote en ganancia y otro en pérdida da dos filas: la que computa y la no computable, aparte.
    expect(d.operaciones.map(o => [o.tipo, o.resultado, o.noComputable])).toEqual([['Donación', 10, false], ['Venta', -5, false]]);
    expect(d.operacionesNoComputables.map(o => [o.resultado, o.noComputable])).toEqual([[-40, true]]);
    expect(d.lotes.map(l => [l.resultado, l.noComputable])).toEqual([[10, false], [-5, false]]);
    expect(d.lotesNoComputables.map(l => [l.resultado, l.noComputable])).toEqual([[-40, true]]);
    // Cada fila cumple (transmisión - gastos) - (adquisición + gastos) = resultado, también las no computables.
    for (const f of [...d.operaciones, ...d.operacionesNoComputables, ...d.lotes, ...d.lotesNoComputables]) {
      expect(f.resultado).toBeCloseTo((f.valorTransmision - f.gastosTransmision) - (f.valorAdquisicion + f.gastosAdquisicion), 2);
    }
    expect(d.activos[0]).toMatchObject({ operaciones: 2, ganancias: 10, perdidas: -5, neto: 5, noComputable: -40 });
  });

  it('una donación con parte computable y no computable cuenta una operación aunque ocupe dos filas (#718)', () => {
    const eventos = [
      ev({ eventId: 'g1', txId: 'd1', tipo: 'GIFT_SENT', activoRecibido: null, valorTransmisionEur: 60, gastosTransmisionEur: 0, valorAdquisicionEur: 100, gananciaPerdidaEur: -40, noComputable: true }),
      ev({ eventId: 'g2', txId: 'd1', tipo: 'GIFT_SENT', activoRecibido: null, valorTransmisionEur: 60, gastosTransmisionEur: 0, valorAdquisicionEur: 50, gananciaPerdidaEur: 10 }),
    ];
    const d = construirExport({ year: 2025, eventos, tipos: TIPOS, rendimientos: [], anios: [{ year: 2025, netoGP: 10, rendimientos: 0 }] });
    expect(d.resumen).toMatchObject({ operaciones: 1, lotes: 2 });
    expect(d.operaciones.length + d.operacionesNoComputables.length).toBe(2);
    expect(d.activos[0].operaciones).toBe(1);
  });

  it('fechas en DD/MM/AAAA', () => {
    expect(fechaEs('2025-03-01')).toBe('01/03/2025');
  });
});

// Redondeo (#716): los totales salen de los valores sin redondear, como la
// pantalla; las filas reparten la diferencia y cada una cumple su relación.
describe('construirExport: redondeo y cuadre (#716)', () => {
  const suma = (v: readonly number[]) => Math.round(v.reduce((s, x) => s + x, 0) * 100) / 100;
  const cumple = (f: { valorTransmision: number; gastosTransmision: number; valorAdquisicion: number; gastosAdquisicion: number; resultado: number }) =>
    Math.round((f.valorTransmision - f.gastosTransmision - f.valorAdquisicion - f.gastosAdquisicion - f.resultado) * 100) === 0;
  // Diez ventas de 1,006 € de resultado: redondeadas fila a fila sumaban 10,10 €.
  const eventos = Array.from({ length: 10 }, (_, i) => ev({
    eventId: `e${i}`, txId: `t${i}`, valorTransmisionEur: 2.003, gastosTransmisionEur: 0.001, valorAdquisicionEur: 0.996, gastosAdquisicionEur: 0, gananciaPerdidaEur: 1.006,
  }));
  const rendimientos = Array.from({ length: 10 }, (_, i) => rend({ txId: `r${i}`, valorEur: 1.006 }));
  const d = construirExport({ year: 2025, eventos, rendimientos, tipos: TIPOS, anios: [{ year: 2025, netoGP: 10.06, rendimientos: 10.06 }] });

  it('el neto y los rendimientos son la suma sin redondear, redondeada al final', () => {
    expect(d.resumen).toMatchObject({ ganancias: 10.06, neto: 10.06, rendimientosAhorro: 10.06, baseAhorro: 20.12 });
    expect(d.resumen.neto + d.resumen.rendimientosAhorro - d.resumen.compensado).toBeCloseTo(d.resumen.baseAhorro, 10);
  });

  it('cada columna suma su total y cada fila cumple su relación', () => {
    expect(suma(d.operaciones.map(o => o.resultado))).toBe(d.resumen.neto);
    expect(suma(d.lotes.map(l => l.resultado))).toBe(d.resumen.neto);
    expect(suma(d.rendimientos.map(r => r.valor))).toBe(d.resumen.rendimientosAhorro);
    expect(suma(d.activos.map(a => a.ganancias))).toBe(d.resumen.ganancias);
    for (const f of [...d.operaciones, ...d.lotes]) expect(cumple(f)).toBe(true);
    for (const a of d.activos) expect(a.ganancias + a.perdidas).toBeCloseTo(a.neto, 10);
  });

  it('Renta WEB: cada fila cumple la relación y el total es el neto de la pantalla', () => {
    const filas = csvRentaWeb(d).split('\r\n').slice(1).map(l => l.split(';').slice(4).map(x => Number(x.replace(',', '.'))));
    expect(filas).toHaveLength(10);
    for (const [vt, gt, va, ga, r] of filas) expect(Math.abs(Math.round((vt - gt - va - ga - r) * 100))).toBe(0);
    expect(suma(filas.map(f => f[4]))).toBe(d.resumen.neto);
  });

  it('por activo, ganancias y pérdidas suman su total y un activo sin pérdidas tiene 0', () => {
    const c = construirExport({ year: 2025, rendimientos: [], tipos: TIPOS, anios: [{ year: 2025, netoGP: 6.004, rendimientos: 0 }], eventos: [
      ev({ eventId: 'a1', txId: 'a1', activoTransmitido: 'AAA', valorTransmisionEur: 5.004, gastosTransmisionEur: 0, valorAdquisicionEur: 0, gananciaPerdidaEur: 5.004 }),
      ev({ eventId: 'a2', txId: 'a2', activoTransmitido: 'AAA', valorTransmisionEur: 0, gastosTransmisionEur: 0, valorAdquisicionEur: 0.004, gananciaPerdidaEur: -0.004 }),
      ev({ eventId: 'b1', txId: 'b1', activoTransmitido: 'BBB', valorTransmisionEur: 1.004, gastosTransmisionEur: 0, valorAdquisicionEur: 0, gananciaPerdidaEur: 1.004 }),
    ] });
    expect(c.activos.find(a => a.activo === 'BBB')).toMatchObject({ perdidas: 0, ganancias: c.activos.find(a => a.activo === 'BBB')!.neto });
    expect(suma(c.activos.map(a => a.ganancias))).toBe(c.resumen.ganancias);
    expect(suma(c.activos.map(a => a.perdidas))).toBe(c.resumen.perdidas);
    for (const a of c.activos) expect(a.ganancias + a.perdidas).toBeCloseTo(a.neto, 10);
  });

  it('un lote con coste 0 no queda con adquisición negativa (#709)', () => {
    const sinLote = Array.from({ length: 4 }, (_, i) => ev({
      eventId: `s${i}`, txId: `s${i}`, valorTransmisionEur: 0.004, gastosTransmisionEur: 0, valorAdquisicionEur: 0, gastosAdquisicionEur: 0, gananciaPerdidaEur: 0.004, sinLote: true, fechaAdquisicion: '',
    }));
    const c = construirExport({ year: 2025, eventos: sinLote, rendimientos: [], tipos: TIPOS, anios: [{ year: 2025, netoGP: 0.016, rendimientos: 0 }] });
    expect(suma(c.lotes.map(l => l.resultado))).toBe(0.02);
    for (const l of c.lotes) {
      expect(l.valorAdquisicion).toBeGreaterThanOrEqual(0);
      expect(cumple(l)).toBe(true);
    }
  });

  it('un descuadre de los datos, mayor que el redondeo, no se reparte ni se oculta', () => {
    const malo = construirExport({ year: 2025, rendimientos: [], tipos: TIPOS, anios: [{ year: 2025, netoGP: -9, rendimientos: 0 }],
      eventos: [ev({ valorAdquisicionEur: 109, gananciaPerdidaEur: -9 })] });
    expect(malo.lotes[0]).toMatchObject({ valorTransmision: 100, gastosTransmision: 1, valorAdquisicion: 109, resultado: -9 });
  });

  it('la compensación aplicada suma el compensado del resumen', () => {
    const anios = [{ year: 2023, netoGP: -1.004, rendimientos: 0 }, { year: 2024, netoGP: -2.004, rendimientos: 0 }, { year: 2025, netoGP: 10.06, rendimientos: 0 }];
    const c = construirExport({ year: 2025, eventos, rendimientos: [], tipos: TIPOS, anios });
    expect(c.resumen.compensado).toBe(3.01);
    expect(suma(c.compensacion.map(x => x.aplicadaEnEjercicio))).toBe(c.resumen.compensado);
  });
});
