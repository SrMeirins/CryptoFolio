import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { createTestDatabase, TestDatabase } from '../../../test/setup-test-db';

// Registro de historiales de retiradas atómico (#659): con BD real. Datos sintéticos.
const RET = 'Time,Coin,Network,Amount,Fee,Address,TXID,Status';
const bueno = Buffer.from([RET, '2024-05-10 10:00:00,XRP,XRP,10,0.2,rSintetica1,,Completed'].join('\n'));
const malo = Buffer.from('a,b\n1,2');

let testDb: TestDatabase;
let db: typeof import('../../../db/client').db;
let registrarRetiradas: typeof import('./registro').registrarRetiradas;

describe('registrarRetiradas dentro de una transacción (#659)', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    ({ db } = await import('../../../db/client'));
    ({ registrarRetiradas } = await import('./registro'));
  });
  afterAll(async () => { if (testDb) await testDb.teardown(); });

  const cuenta = async () => parseInt((await db.query('SELECT COUNT(*) FROM csv_imports')).rows[0].count);

  it('si un historial falla, no queda registrado ninguno', async () => {
    await expect(db.transaction(c => registrarRetiradas(c, [
      { filename: 'ok.csv', buffer: bueno }, { filename: 'mal.csv', buffer: malo },
    ]))).rejects.toThrow();
    expect(await cuenta()).toBe(0);
  });

  it('si todo va bien, se registran todos y el nombre se guarda normalizado', async () => {
    const r = await db.transaction(c => registrarRetiradas(c, [{ filename: '../../<b>x\u0000.csv', buffer: bueno }]));
    expect(r.registradas).toBe(1);
    const fila = (await db.query('SELECT filename FROM csv_imports')).rows[0];
    expect(fila.filename).toBe('<b>x.csv');
  });
});
