import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';
import { usdPerEurSql } from './displayCurrency';

// #738: la búsqueda del día más cercano pasó de ordenar todo el histórico de
// USDT a dos búsquedas por índice. Debe dar lo mismo que la fórmula anterior,
// con huecos, empates de distancia, días fuera del rango y sin ningún precio.
const anterior = (ts: string) => {
  const day = `(${ts} AT TIME ZONE 'UTC')::date`;
  return `COALESCE(
    (SELECT 1 / pc.price_eur FROM price_cache pc
     WHERE pc.asset = 'USDT' AND pc.price_date = ${day} AND pc.price_eur > 0),
    (SELECT 1 / pc.price_eur FROM price_cache pc
     WHERE pc.asset = 'USDT' AND pc.price_eur > 0
     ORDER BY abs(pc.price_date - ${day}), pc.price_date DESC
     LIMIT 1))`;
};

let testDb: TestDatabase;
let pool: Pool;

const comparar = async () => {
  const r = await pool.query(
    `SELECT d::date::text AS dia, (${anterior('d')})::text AS antes, (${usdPerEurSql('d')})::text AS ahora
     FROM generate_series('2023-12-20T12:00:00Z'::timestamptz, '2024-02-20T12:00:00Z'::timestamptz, '1 day') d`);
  return r.rows as { dia: string; antes: string | null; ahora: string | null }[];
};

describe('usdPerEurSql: día más cercano por índice (#738)', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    pool = new Pool({ connectionString: testDb.connectionString });
  });
  afterAll(async () => {
    await pool.end();
    await testDb.teardown();
  });

  it('sin ningún precio de USDT da NULL, como antes', async () => {
    const filas = await comparar();
    expect(filas.every(f => f.antes === null && f.ahora === null)).toBe(true);
  });

  it('con huecos, empates de distancia y días fuera del rango da lo mismo que antes', async () => {
    // 2024-01-10 y 2024-01-16: el día 13 equidista (3 y 3) y gana el posterior;
    // 2024-01-20 y 2024-02-01 dejan un hueco largo; un precio no positivo se ignora.
    for (const [dia, precio] of [['2024-01-10', 0.9], ['2024-01-16', 0.8], ['2024-01-20', 0.85], ['2024-02-01', 0.95], ['2024-01-25', -1]]) {
      await pool.query(`INSERT INTO price_cache (asset, price_eur, source, price_date) VALUES ('USDT', $1, 'binance', $2)`, [precio, dia]);
    }
    const filas = await comparar();
    expect(filas.length).toBeGreaterThan(60);
    for (const f of filas) expect(f.ahora, f.dia).toBe(f.antes);
    // Anclas explícitas: antes del primero, el empate y después del último.
    const por = Object.fromEntries(filas.map(f => [f.dia, f.ahora]));
    expect(Number(por['2023-12-25'])).toBeCloseTo(1 / 0.9, 12);
    expect(Number(por['2024-01-13'])).toBeCloseTo(1 / 0.8, 12);
    expect(Number(por['2024-02-15'])).toBeCloseTo(1 / 0.95, 12);
  });
});
