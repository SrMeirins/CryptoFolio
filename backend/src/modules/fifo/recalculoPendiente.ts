import type { Pool, PoolClient } from 'pg';

// Marca de «los lotes no corresponden a los datos» (#712): se pone en la misma
// transacción que sustituye los datos y la quita el motor al recalcular, así que
// sobrevive a un reinicio a medias. Va en app_config para no necesitar migración.
export const RECALCULO_PENDIENTE_KEY = 'fifo_recalculo_pendiente';

// Cada escritura pone un valor nuevo (#713). El motor lee el valor al empezar,
// sin bloquear la fila, y al terminar solo la quita si sigue igual: una
// escritura confirmada durante el recálculo deja la marca puesta y no espera
// a que el motor termine para guardar la suya.
export async function marcarRecalculoPendiente(client: Pool | PoolClient): Promise<void> {
  await client.query(
    `INSERT INTO app_config (key, value) VALUES ($1, gen_random_uuid()::text)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [RECALCULO_PENDIENTE_KEY],
  );
}

/** Pool, cliente de una transacción o `db`. */
interface Consultable { query(text: string, params: unknown[]): Promise<{ rows: { value: string }[] }> }

/** Valor de la marca al empezar un recálculo; null si no está puesta. */
export async function leerMarca(client: Consultable): Promise<string | null> {
  const { rows } = await client.query('SELECT value FROM app_config WHERE key = $1', [RECALCULO_PENDIENTE_KEY]);
  return rows[0]?.value ?? null;
}

/** Quita la marca si nadie la ha vuelto a poner desde `leerMarca`. */
export async function quitarMarca(client: Pool | PoolClient, valorLeido: string | null): Promise<void> {
  if (valorLeido === null) return;
  await client.query('DELETE FROM app_config WHERE key = $1 AND value = $2', [RECALCULO_PENDIENTE_KEY, valorLeido]);
}
