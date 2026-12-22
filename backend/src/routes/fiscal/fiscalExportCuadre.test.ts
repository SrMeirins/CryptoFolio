import { describe, expect, it, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { inflateSync } from 'zlib';
import { Pool } from 'pg';
import type { Response as RespuestaSuperagent } from 'superagent';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';
import type { ExcelJsBuffer } from '../../test/exceljs';

// Cuadre de las exportaciones con la pantalla (#716): en cada ejercicio, el
// neto, los rendimientos y la base de CSV, Renta Web, Excel y PDF son los de
// la pantalla, cada columna suma su total y cada fila de Renta Web cumple
// (transmisión - gastos) - (adquisición + gastos) = resultado. Datos
// sintéticos con importes de fracciones de céntimo, que redondeados fila a
// fila no sumaban el total.
const binario = (response: RespuestaSuperagent, callback: (e: Error | null, b: Buffer) => void) => {
  const chunks: Buffer[] = [];
  response.on('data', (chunk: Buffer) => chunks.push(chunk));
  response.on('end', () => callback(null, Buffer.concat(chunks)));
};
/** Texto del PDF: contenidos descomprimidos y cadenas hexadecimales de pdfkit. */
function textoPdf(pdf: Buffer): string {
  const bruto = pdf.toString('latin1');
  let texto = '';
  for (const m of bruto.matchAll(/stream\r?\n/g)) {
    const inicio = m.index! + m[0].length;
    try {
      const contenido = inflateSync(pdf.subarray(inicio, bruto.indexOf('endstream', inicio))).toString('latin1');
      texto += [...contenido.matchAll(/<([0-9a-fA-F]+)>/g)].map(h => Buffer.from(h[1], 'hex').toString('latin1')).join('');
    } catch { /* no es un contenido comprimido */ }
  }
  return texto;
}
const num = (s: string) => (s === '' ? 0 : Number(s.replace(',', '.')));
const r2 = (n: number) => Number(n.toFixed(2));
const sumar = (v: readonly number[]) => r2(v.reduce((s, x) => s + x, 0));
/** Importe como lo escribe el PDF, sin el símbolo (no está en latin1). */
const eurPdf = (n: number) => n.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const lineas = (texto: string) => texto.replace(/^\uFEFF/, '').split('\r\n').slice(1).filter(Boolean).map(l => l.split(';'));

let testDb: TestDatabase;
let pool: Pool;
let app: import('express').Express;

// [año, resultados de cada venta, rendimientos del ahorro]
const EJERCICIOS: [number, number[], number[]][] = [
  [2024, [-1.004, -2.004, 0.337], [0.336, 0.336]],
  [2025, Array(10).fill(1.006), Array(7).fill(1.006)],
];

describe('Cuadre de las exportaciones con la pantalla (#716)', () => {
  beforeAll(async () => {
    vi.stubEnv('PRICE_SOURCES_OFFLINE', 'true');
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = new Pool({ connectionString: testDb.connectionString });
    const walletId = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Wallet cuadre', 'hardware') RETURNING id`)).rows[0].id;
    let n = 0;
    for (const [year, ventas, rendimientos] of EJERCICIOS) {
      for (const resultado of ventas) {
        n += 1;
        const coste = 10.003;
        const buy = await pool.query(
          `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id)
           VALUES ('BUY', '2023-01-01T00:00:00Z', 'BTC', 1, 1, $1) RETURNING id`, [walletId]);
        const lot = await pool.query(
          `INSERT INTO fifo_lots (asset, quantity_original, quantity_remaining, cost_basis_eur, price_per_unit_eur, open_transaction_id, opened_at, wallet_id, is_closed)
           VALUES ('BTC', 1, 0, $1, $1, $2, '2023-01-01T00:00:00Z', $3, TRUE) RETURNING id`, [coste, buy.rows[0].id, walletId]);
        const fecha = `${year}-03-${String(1 + (n % 27)).padStart(2, '0')}T10:00:00Z`;
        const sell = await pool.query(
          `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id)
           VALUES ('SELL', $1, 'BTC', 1, 1, $2) RETURNING id`, [fecha, walletId]);
        await pool.query(
          `INSERT INTO fifo_lot_consumptions (lot_id, consuming_transaction_id, quantity_consumed, cost_basis_consumed_eur, proceeds_eur, gain_loss_eur, fiscal_event_type, consumed_at)
           VALUES ($1, $2, 1, $3, $4, $5, $6, $7)`,
          [lot.rows[0].id, sell.rows[0].id, coste, coste + resultado, resultado, resultado >= 0 ? 'GAIN' : 'LOSS', fecha]);
      }
      for (const valor of rendimientos) {
        await pool.query(
          `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id, price_per_unit)
           VALUES ('STAKING_REWARD', $1, 'ETH', 1, 1, $2, $3)`, [`${year}-05-01T10:00:00Z`, walletId, valor]);
      }
    }
    app = (await import('../../app')).default;
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it.each(EJERCICIOS.map(([y]) => y))('%i: CSV, Renta Web, Excel y PDF dan las cifras de la pantalla', async year => {
    const summary = (await request(app).get(`/api/fiscal/${year}/summary`)).body;
    const overview = (await request(app).get('/api/fiscal/overview')).body.find((o: { year: number }) => o.year === year);
    const neto = r2(summary.netoPatrimonial);
    const rendimientos = r2(summary.totalRendimientos);
    const base = r2(overview.base);

    // CSV general: la columna Resultado suma el neto y los rendimientos.
    const csv = lineas((await request(app).get(`/api/fiscal/${year}/export?format=csv`)).text);
    expect(sumar(csv.filter(c => c[9] !== '' && c[14] !== 'Sí').map(c => num(c[13])))).toBe(neto);
    expect(sumar(csv.filter(c => c[9] === '' && c[2] === 'Ahorro').map(c => num(c[13])))).toBe(rendimientos);

    // Renta Web: cada fila cumple su relación y el total es el neto.
    const rw = lineas((await request(app).get(`/api/fiscal/${year}/export?format=rentaweb`)).text).map(c => c.slice(4).map(num));
    for (const [vt, gt, va, ga, r] of rw) expect(Math.abs(Math.round((vt - gt - va - ga - r) * 100))).toBe(0);
    expect(sumar(rw.map(f => f[4]))).toBe(neto);

    // Excel: el resumen da las cifras de la pantalla.
    const xlsx = await request(app).get(`/api/fiscal/${year}/export?format=excel`).buffer().parse(binario);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx.body as unknown as ExcelJsBuffer);
    const hoja = wb.getWorksheet('Resumen')!;
    const celda = (rotulo: string) => hoja.getRows(1, hoja.rowCount)!.find(r => r.getCell(1).value === rotulo)!.getCell(2).value;
    expect(celda('Neto de ganancias y pérdidas')).toBe(neto);
    expect(celda('Rendimientos del capital mobiliario (base del ahorro)')).toBe(rendimientos);
    expect(celda('Base del ahorro')).toBe(base);

    // PDF: el resumen lleva los mismos importes.
    const pdf = await request(app).get(`/api/fiscal/${year}/export?format=pdf&secciones=resumen`).buffer().parse(binario);
    const texto = textoPdf(pdf.body as Buffer);
    expect(texto).toContain(`Neto de ganancias y pérdidas${eurPdf(neto)} `);
    expect(texto).toContain(`Rendimientos del capital mobiliario (base del ahorro)${eurPdf(rendimientos)} `);
    expect(texto).toContain(`Base del ahorro${eurPdf(base)} `);
  });

  it('2025: redondeadas fila a fila, las ventas y los rendimientos sumaban 10,10 € y 7,07 €', async () => {
    const summary = (await request(app).get('/api/fiscal/2025/summary')).body;
    expect(r2(summary.netoPatrimonial)).toBe(10.06);
    expect(r2(summary.totalRendimientos)).toBe(7.04);
  });
});
