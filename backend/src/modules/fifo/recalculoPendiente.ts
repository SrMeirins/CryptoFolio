import type { Pool, PoolClient } from 'pg';

// Marca de «los lotes no corresponden a los datos» (#712): se pone en la misma
// transacción que sustituye los datos y la borra el motor al recalcular, así que
// sobrevive a un reinicio a medias. Va en app_config para no necesitar migración.
export const RECALCULO_PENDIENTE_KEY = 'fifo_recalculo_pendiente';

export async function marcarRecalculoPendiente(client: Pool | PoolClient): Promise<void> {
  await client.query(
    `INSERT INTO app_config (key, value) VALUES ($1, 'true') ON CONFLICT (key) DO UPDATE SET value = 'true'`,
    [RECALCULO_PENDIENTE_KEY],
  );
}
