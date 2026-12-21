import { describe, expect, it } from 'vitest';
import { construirExport, fechaEs } from './datosExport';
import type { EventoFiscal, Rendimiento } from '../eventosAnio';

// Datos de exportación (#547). Eventos sintéticos; tipos por defecto.
const TIPOS = [19, 21, 23, 27, 30];
const ev = (p: Partial<EventoFiscal>): EventoFiscal => ({
  fecha: '2025-03-01', fechaHora: '2025-03-01T10:00:00Z', tipo: 'SELL', activoTransmitido: 'AAA', activoRecibido: 'EUR',
  cantidadTransmitida: 1, contrapartidaClave: 'F', contrapartidaDescripcion: 'Euros', contrapartidaRevisar: false,
  valorTransmisionEur: 100, gastosTransmisionEur: 1, valorAdquisicionEur: 50, gastosAdquisicionEur: 0, gananciaPerdidaEur: 49,
  wallet: 'Uno', txId: 't1', fechaAdquisicion: '2024-01-01', eventId: 'e1', comisionCompraEur: 0, esConvert: false, valoracion: null,
  valorEntregadoEur: null, valorRecibidoEur: null, canal: 'orden', pagoComision: null, permutaWrapStaking: false, noComputable: false, perdidaJustificada: false, posiblePerdidaDiferida: false,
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
    expect(d.resumen).toMatchObject({ ganancias: 10, perdidas: -5, neto: 5, noComputable: -40, baseAhorro: 5, operaciones: 3, operacionesNoComputables: 1 });
    // La donación con un lote en ganancia y otro en pérdida da dos filas: la que computa y la no computable, aparte.
    expect(d.operaciones.map(o => [o.tipo, o.resultado, o.noComputable])).toEqual([['Donación', 10, false], ['Venta', -5, false]]);
    expect(d.operacionesNoComputables.map(o => [o.resultado, o.noComputable])).toEqual([[-40, true]]);
    expect(d.lotes.map(l => [l.resultado, l.noComputable])).toEqual([[10, false], [-5, false]]);
    expect(d.lotesNoComputables.map(l => [l.resultado, l.noComputable])).toEqual([[-40, true]]);
    // Cada fila cumple (transmisión - gastos) - (adquisición + gastos) = resultado, también las no computables.
    for (const f of [...d.operaciones, ...d.operacionesNoComputables, ...d.lotes, ...d.lotesNoComputables]) {
      expect(f.resultado).toBeCloseTo((f.valorTransmision - f.gastosTransmision) - (f.valorAdquisicion + f.gastosAdquisicion), 2);
    }
    expect(d.activos[0]).toMatchObject({ operaciones: 3, ganancias: 10, perdidas: -5, neto: 5, noComputable: -40 });
  });

  it('fechas en DD/MM/AAAA', () => {
    expect(fechaEs('2025-03-01')).toBe('01/03/2025');
  });
});
