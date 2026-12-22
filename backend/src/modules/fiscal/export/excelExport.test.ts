import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { excelBuffer } from './excelExport';
import { avisoRecalculo, construirExport, TITULO_SECCION } from './datosExport';
import type { EventoFiscal } from '../eventosAnio';

// Excel del ejercicio (#547): el contenido se lee con `wb.xlsx.load` y el
// paquete se abre con unzipper (override 0.12.5 por GHSA-2756-j7rr-9464). No se
// usa el lector en streaming de exceljs: procesa las hojas sin esperar a
// `xl/workbook.xml` (workbook-reader.js:110 y :303) y el test fallaba de forma
// intermitente. Datos sintéticos.

// unzipper solo llega como dependencia de exceljs y no trae tipos: basta este contrato.
type Unzipper = { Open: { buffer(b: Uint8Array): Promise<{ files: { path: string }[] }> } };
const requerir = createRequire(__filename);
const unzipper = requerir('unzipper') as Unzipper;
const versionUnzipper = (requerir('unzipper/package.json') as { version: string }).version;

const ev: EventoFiscal = {
  fecha: '2025-03-01', fechaHora: '2025-03-01T10:00:00Z', tipo: 'SELL', activoTransmitido: 'AAA', activoRecibido: 'EUR',
  cantidadTransmitida: 1, contrapartidaClave: 'F', contrapartidaDescripcion: 'Euros', contrapartidaRevisar: false,
  valorTransmisionEur: 100, gastosTransmisionEur: 0, valorAdquisicionEur: 50, gastosAdquisicionEur: 0, gananciaPerdidaEur: 50,
  wallet: '=HIPERVINCULO("x")', txId: 't0', fechaAdquisicion: '2024-01-01', eventId: 'e0', comisionCompraEur: 0, esConvert: false, valoracion: null,
  valorEntregadoEur: null, valorRecibidoEur: null, canal: 'orden', pagoComision: null, permutaWrapStaking: false, noComputable: false, perdidaJustificada: false, sinLote: false, posiblePerdidaDiferida: false,
};

describe('excelExport', () => {
  it('genera un libro legible con una hoja por sección y escapa las fórmulas', async () => {
    const d = construirExport({ year: 2025, eventos: [ev], rendimientos: [], anios: [{ year: 2025, netoGP: 50, rendimientos: 0 }], tipos: [19, 21, 23, 27, 30] });
    const buf = await excelBuffer(d, ['resumen', 'operaciones']);

    expect(versionUnzipper).toBe('0.12.5');
    const { files } = await unzipper.Open.buffer(buf);
    const rutas = files.map(f => f.path);
    expect(rutas).toContain('xl/workbook.xml');
    expect(rutas.filter(r => /^xl\/worksheets\/sheet\d+\.xml$/.test(r))).toHaveLength(2);

    const wb = new ExcelJS.Workbook();
    // exceljs declara su propio `Buffer` que no acepta el de Node 20+.
    await wb.xlsx.load(buf as unknown as Parameters<typeof wb.xlsx.load>[0]);
    const hojas = wb.worksheets.map(h => h.name);
    const filas = wb.worksheets.flatMap(h => {
      const out: unknown[][] = [];
      h.eachRow(fila => { out.push((fila.values as unknown[]).slice(1)); });
      return out;
    });
    const textos = filas.flat().filter((v): v is string => typeof v === 'string');

    expect(hojas).toEqual([TITULO_SECCION.resumen, TITULO_SECCION.operaciones]);
    expect(filas.find(f => f[0] === 'Ganancias patrimoniales')?.[1]).toBe(50);
    expect(textos).toContain(`'=HIPERVINCULO("x")`);
    expect(textos.some(t => t.startsWith('='))).toBe(false);
  });

  it('las pérdidas no computables van en hojas aparte, marcadas y fuera del total (#708)', async () => {
    const nc = { ...ev, eventId: 'nc', txId: 'nc', tipo: 'GIFT_SENT', valorTransmisionEur: 60, gastosTransmisionEur: 0, valorAdquisicionEur: 100, gastosAdquisicionEur: 0, gananciaPerdidaEur: -40, noComputable: true };
    const d = construirExport({ year: 2025, eventos: [ev, nc], rendimientos: [], anios: [{ year: 2025, netoGP: 50, rendimientos: 0 }], tipos: [19, 21, 23, 27, 30] });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await excelBuffer(d, ['operaciones', 'lotes']) as unknown as Parameters<typeof wb.xlsx.load>[0]);
    expect(wb.worksheets.map(h => h.name)).toEqual([TITULO_SECCION.operaciones, 'Operaciones no computables', TITULO_SECCION.lotes, 'Lotes no computables']);
    const ultimas = (nombre: string, fila: number) => (wb.getWorksheet(nombre)!.getRow(fila).values as unknown[]).slice(-2);
    // Fila marcada con su resultado real, y el total de la hoja principal solo con lo que computa.
    expect(ultimas('Operaciones no computables', 2)).toEqual([-40, 'Sí']);
    expect(ultimas('Lotes no computables', 2)).toEqual([-40, 'Sí']);
    expect((wb.getWorksheet(TITULO_SECCION.operaciones)!.getRow(3).values as unknown[]).at(-1)).toBe(50);
    // Con cifras provisionales, el aviso va delante y no quita ninguna hoja (#713).
    const prov = new ExcelJS.Workbook();
    await prov.xlsx.load(await excelBuffer({ ...d, recalculo: 'fallido' }, ['operaciones', 'lotes']) as unknown as Parameters<typeof prov.xlsx.load>[0]);
    expect(prov.worksheets.map(h => h.name)).toEqual(['Aviso', TITULO_SECCION.operaciones, 'Operaciones no computables', TITULO_SECCION.lotes, 'Lotes no computables']);
  });

  it('con cifras provisionales la primera hoja es «Aviso»; sin ellas no existe (#713)', async () => {
    const d = construirExport({ year: 2025, eventos: [ev], rendimientos: [], anios: [{ year: 2025, netoGP: 50, rendimientos: 0 }], tipos: [19, 21, 23, 27, 30] });
    const abrir = async (recalculo?: 'en-curso' | 'fallido') => {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(await excelBuffer({ ...d, recalculo }, ['resumen']) as never);
      return wb.worksheets;
    };
    for (const estado of ['en-curso', 'fallido'] as const) {
      const hojas = await abrir(estado);
      expect(hojas.map(h => h.name)).toEqual(['Aviso', TITULO_SECCION.resumen]);
      expect(hojas[0].getCell('A1').value).toBe(avisoRecalculo(estado));
    }
    expect((await abrir()).map(h => h.name)).toEqual([TITULO_SECCION.resumen]);
  });

  it('con lotes insuficientes, la primera hoja es «Aviso»; sin ellos no existe (#709)', async () => {
    const d = construirExport({ year: 2025, eventos: [ev], rendimientos: [], anios: [{ year: 2025, netoGP: 50, rendimientos: 0 }], tipos: [19, 21, 23, 27, 30] });
    const hojas = async (deficits?: { total: number; costeCero: number }) => {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(await excelBuffer({ ...d, deficits }, ['resumen']) as never);
      return wb.worksheets;
    };
    const con = await hojas({ total: 2, costeCero: 0 });
    expect(con.map(h => h.name)).toEqual(['Aviso', 'Resumen']);
    expect(String(con[0].getCell('A1').value)).toMatch(/^Aviso: 2 operaciones con lotes insuficientes .*infravalorado/);
    for (const sin of [undefined, { total: 0, costeCero: 0 }]) expect((await hojas(sin)).map(h => h.name)).toEqual(['Resumen']);
  });
});
