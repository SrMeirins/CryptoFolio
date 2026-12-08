import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { excelBuffer } from './excelExport';
import { construirExport, TITULO_SECCION } from './datosExport';
import type { EventoFiscal } from '../eventosAnio';

// Excel del ejercicio (#547): el libro generado se vuelve a leer con el lector en
// streaming de exceljs, el único que usa unzipper (override 0.12.5 por
// GHSA-2756-j7rr-9464); `wb.xlsx.read` usaría JSZip. Datos sintéticos.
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

    const hojas: string[] = [];
    const textos: string[] = [];
    const filas: unknown[][] = [];
    const lector = new ExcelJS.stream.xlsx.WorkbookReader(Readable.from(buf), {});
    for await (const hoja of lector) {
      hojas.push((hoja as unknown as { name: string }).name);
      for await (const fila of hoja) {
        const valores = (fila.values as unknown[]).slice(1);
        filas.push(valores);
        textos.push(...valores.filter((v): v is string => typeof v === 'string'));
      }
    }

    expect(hojas).toEqual([TITULO_SECCION.resumen, TITULO_SECCION.operaciones]);
    expect(filas.find(f => f[0] === 'Ganancias patrimoniales')?.[1]).toBe(50);
    expect(textos).toContain(`'=HIPERVINCULO("x")`);
    expect(textos.some(t => t.startsWith('='))).toBe(false);
  });
});
