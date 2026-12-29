import type { AjustePrecarga } from '../../fifo/engine';
import type { PoolClient } from 'pg';
import { z } from 'zod';

// Destino de un retiro ya guardado (#330, #724): una wallet propia o uno de los
// destinos especiales. Lo comparten la revisión de retiros de la importación y
// la acción «Asignar destino» del Historial.

export const DESTINOS_ESPECIALES = ['__external__', '__gift__', '__lost__'] as const;
export const destinoSchema = z.union([z.enum(DESTINOS_ESPECIALES), z.uuid()]);
export type DestinoRetiro = z.infer<typeof destinoSchema>;

export class DestinoInvalido extends Error {}

/** Comprueba que las wallets de destino son propias (nunca un exchange ni del sistema). */
export async function validarDestinosPropios(client: PoolClient, destinos: readonly string[]): Promise<void> {
  const walletIds = [...new Set(destinos.filter(d => !(DESTINOS_ESPECIALES as readonly string[]).includes(d)))];
  if (walletIds.length === 0) return;
  const ok = await client.query(`SELECT id FROM wallets WHERE id = ANY($1) AND is_system = FALSE AND type <> 'exchange'`, [walletIds]);
  if (ok.rows.length !== walletIds.length) throw new DestinoInvalido('Algún destino no es una wallet propia');
}

/** Id de la wallet «Wallets externas», si existe. */
export async function walletExterna(client: PoolClient): Promise<string | null> {
  return (await client.query(`SELECT id FROM wallets WHERE name = 'Wallets externas' LIMIT 1`)).rows[0]?.id ?? null;
}

/**
 * El mismo destino aplicado a las operaciones de la precarga del motor (#737),
 * para pedir antes los precios que necesitará el retiro con su nuevo destino.
 */
export function ajusteDestino(id: string, dest: string, externa: string | null): AjustePrecarga {
  return transactions => {
    const t = transactions.find(x => x.id === id);
    if (!t) return;
    t.destination_pending = false;
    if (dest === '__gift__' || dest === '__lost__') {
      t.operation_type = dest === '__gift__' ? 'GIFT_SENT' : 'LOST';
      t.destination_wallet_id = null;
    } else {
      t.destination_wallet_id = dest === '__external__' ? externa : dest;
    }
  };
}

/** Escribe el destino de un retiro: regalo o pérdida cambian el tipo; el resto lo deja como retiro con ese destino. */
export async function escribirDestino(client: PoolClient, id: string, dest: string, externa: string | null): Promise<void> {
  if (dest === '__gift__' || dest === '__lost__') {
    await client.query(
      `UPDATE transactions SET operation_type = $1::operation_type, destination_wallet_id = NULL, destination_pending = FALSE,
         -- «Pérdida justificada» (#708): solo si ya era una pérdida y lo sigue siendo.
         perdida_justificada = perdida_justificada AND operation_type = 'LOST' AND $1::operation_type = 'LOST'
       WHERE id = $2`,
      [dest === '__gift__' ? 'GIFT_SENT' : 'LOST', id],
    );
    return;
  }
  const wallet = dest === '__external__' ? externa : dest;
  await client.query(
    `UPDATE transactions SET operation_type = 'WITHDRAW', destination_wallet_id = $1, destination_pending = $2, perdida_justificada = FALSE WHERE id = $3`,
    [wallet, wallet === null, id],
  );
}
