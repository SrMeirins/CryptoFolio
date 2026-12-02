import type { PoolClient } from 'pg';
import { db } from '../../db/client';
import { ejecutarMotor } from './engine';

// Simulación del efecto fiscal de una operación nueva o editada (#551): se
// inserta en una transacción SQL, se ejecuta el motor FIFO real sobre todo el
// historial y se lee lo que ha generado esa operación; después se deshace todo.
// Así la estimación es, por construcción, la que dará el motor al guardar.

export interface ConsumoSimulado {
  loteAbiertoEn: string
  cantidad: number
  costeEur: number
  ingresosEur: number
  gananciaPerdidaEur: number
  tipoFiscal: string
}

export interface LoteSimulado {
  asset: string
  cantidad: number
  costeBaseEur: number
  precioUnidadEur: number
}

export interface EfectoSimulado {
  /** Ganancia o pérdida patrimonial de la operación (suma de sus consumos). Null si no consume lotes. */
  gananciaPerdidaEur: number | null
  ingresosEur: number
  costeEur: number
  consumos: ConsumoSimulado[]
  lotesNuevos: LoteSimulado[]
  /** Cantidad que faltaba en lotes al procesarla (déficit), por activo. */
  faltantes: { asset: string; cantidad: number }[]
  errores: string[]
}

class Deshacer extends Error {
  constructor(readonly efecto: EfectoSimulado) { super('deshacer simulación'); }
}

/**
 * @param preparar inserta la operación (y retira la original al editar) con el
 *   cliente de la transacción, y devuelve su id.
 */
export async function simularEfecto(preparar: (client: PoolClient) => Promise<string>): Promise<EfectoSimulado> {
  try {
    await db.transaction(async client => {
      // Una simulación no debe encolarse detrás de una importación ni retener la conexión: si el motor
      // está ocupado o tarda demasiado, falla y el resumen avisa de que no pudo calcularlo.
      await client.query(`SET LOCAL lock_timeout = '3s'`);
      await client.query(`SET LOCAL statement_timeout = '20s'`);
      const id = await preparar(client);
      const resultado = await ejecutarMotor(client);
      const consumos = await client.query(
        `SELECT fl.opened_at, c.quantity_consumed, c.cost_basis_consumed_eur, c.proceeds_eur,
                c.gain_loss_eur, c.fiscal_event_type
         FROM fifo_lot_consumptions c JOIN fifo_lots fl ON fl.id = c.lot_id
         WHERE c.consuming_transaction_id = $1
         ORDER BY fl.opened_at ASC`,
        [id],
      );
      const lotes = await client.query(
        `SELECT asset, quantity_original, cost_basis_eur, price_per_unit_eur
         FROM fifo_lots WHERE open_transaction_id = $1`,
        [id],
      );
      const faltantes = resultado.shortfalls.filter(s => s.txId === id).map(s => ({ asset: s.asset, cantidad: s.missing }));
      const lista: ConsumoSimulado[] = consumos.rows.map(r => ({
        loteAbiertoEn: new Date(r.opened_at as string).toISOString(),
        cantidad: Number(r.quantity_consumed),
        costeEur: Number(r.cost_basis_consumed_eur),
        ingresosEur: Number(r.proceeds_eur),
        gananciaPerdidaEur: Number(r.gain_loss_eur),
        tipoFiscal: String(r.fiscal_event_type),
      }));
      throw new Deshacer({
        gananciaPerdidaEur: lista.length ? lista.reduce((s, c) => s + c.gananciaPerdidaEur, 0) : null,
        ingresosEur: lista.reduce((s, c) => s + c.ingresosEur, 0),
        costeEur: lista.reduce((s, c) => s + c.costeEur, 0),
        consumos: lista,
        lotesNuevos: lotes.rows.map(r => ({
          asset: String(r.asset),
          cantidad: Number(r.quantity_original),
          costeBaseEur: Number(r.cost_basis_eur),
          precioUnidadEur: Number(r.price_per_unit_eur),
        })),
        faltantes,
        errores: resultado.errors.filter(e => e.includes(id)),
      });
    });
  } catch (e) {
    if (e instanceof Deshacer) return e.efecto;
    throw e;
  }
  throw new Error('La simulación no se deshizo');
}
