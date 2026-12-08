import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { excelBuffer } from './excelExport';
import { construirExport } from './datosExport';
import type { EventoFiscal } from '../eventosAnio';

// Excel del ejercicio (#547): el libro generado se vuelve a leer en streaming,
// que pasa por unzipper (override 0.12.5 por GHSA-2756-j7rr-9464). Datos sintéticos.
const ev: EventoFiscal = {
  fecha: '2025-03-01', fechaHora: '2025-03-01T10:00:00Z', tipo: 'SELL', activoTransmitido: 'AAA', activoRecibido: 'EUR',
  cantidadTransmitida: 1, contrapartidaClave: 'F', contrapartidaDescripcion: 'Euros', contrapartidaRevisar: false,
  valorTransmisionEur: 100, gastosTransmisionEur: 0, valorAdquisicionEur: 50, gastosAdquisicionEur: 0, gananciaPerdidaEur: 50,
  wallet: '=HIPERVINCULO("x")', txId: 't0', fechaAdquisicion: '2024-01-01', eventId: 'e0', comisionCompraEur: 0, esConvert: false, valoracion: null,
  valorEntregadoEur: null, valorRecibidoEur: null, canal: 'orden', pagoComision: null, permutaWrapStaking: false, lostSinMotivo: false, posiblePerdidaDiferida: false,
};

describe('excelExport', () => {
  it('genera un libro legible con una hoja por sección y escapa las fórmulas', async () => {
    const d = construirExport({ year: 2025, eventos: [ev], rendimientos: [], anios: [{ year: 2025, netoGP: 50, rendimientos: 0 }], tipos: [19, 21, 23, 27, 30] });
    const buf = await excelBuffer(d, ['resumen', 'operaciones']);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.read(Readable.from(buf));

    expect(wb.worksheets).toHaveLength(2);
    expect(wb.worksheets[0].getCell('B2').value).toBe(50);
    const textos = wb.worksheets[1].getSheetValues().flat().filter((v): v is string => typeof v === 'string');
    expect(textos).toContain(`'=HIPERVINCULO("x")`);
    expect(textos.some(t => t.startsWith('='))).toBe(false);
  });
});
