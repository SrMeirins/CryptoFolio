import { Pool, PoolClient, QueryResultRow, types } from 'pg';

// Las columnas DATE se leen como la cadena 'YYYY-MM-DD' (#728). Por defecto
// node-postgres las convierte en un Date a medianoche local: con una zona como
// Europe/Madrid, 2024-03-10 pasaba a 2024-03-09T23:00Z y toISOString() daba el
// día anterior.
types.setTypeParser(types.builtins.DATE, (v: string) => v);

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL no está definida en las variables de entorno');
}

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,                  // Máximo de conexiones concurrentes
  idleTimeoutMillis: 30000, // Cerrar conexiones idle tras 30s
  connectionTimeoutMillis: 5000,
});

/** El COMMIT terminó en ROLLBACK: la transacción estaba abortada y no se guardó nada (#703). */
export class TransaccionDeshecha extends Error {
  constructor() {
    super('La transacción se deshizo al confirmarla: un error anterior la había abortado');
    this.name = 'TransaccionDeshecha';
  }
}

// Helper para queries simples
export const db = {
  // any como default replica la propia firma de pg (Pool.query<T = any>): los
  // ~40 call sites existentes dependen de inferencia contextual contra las
  // filas devueltas (sin pasar <T>) y romperían con un default más estricto
  // (QueryResultRow). Los call sites nuevos pueden tipar pasando <T> explícito.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  query: <T extends QueryResultRow = any>(text: string, params?: unknown[]) =>
    pool.query<T>(text, params),

  // Para transacciones SQL (no confundir con crypto transactions)
  transaction: async <T>(fn: (client: PoolClient) => Promise<T>): Promise<T> => {
    const client = await pool.connect();
    // Conexión rota (#703): se descarta del pool en vez de devolverla.
    let rota: Error | undefined;
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      // Si algo abortó la transacción y `fn` se tragó el error, Postgres
      // responde al COMMIT con un ROLLBACK sin lanzar: nada se ha guardado.
      const fin = await client.query('COMMIT');
      if (fin.command !== 'COMMIT') throw new TransaccionDeshecha();
      return result;
    } catch (err) {
      if (!(err instanceof TransaccionDeshecha)) {
        try {
          await client.query('ROLLBACK');
        } catch (errRollback) {
          // Se conserva el error original; el del ROLLBACK solo se registra.
          rota = errRollback instanceof Error ? errRollback : new Error(String(errRollback));
          console.error('[DB] Falló el ROLLBACK; se descarta la conexión:', rota.message);
        }
      }
      throw err;
    } finally {
      client.release(rota);
    }
  },
};

// Obligatorio, no solo logging: si una conexión idle del pool lanza un error
// y nadie escucha este evento, node-postgres lo propaga como excepción no
// capturada y mata el proceso entero. Este listener evita ese crash.
pool.on('error', (err) => {
  console.error('[DB POOL ERROR]', err.stack ?? err.message);
});
