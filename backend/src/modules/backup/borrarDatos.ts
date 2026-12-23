import type { PoolClient } from 'pg';
import { RECALCULO_PENDIENTE_KEY } from '../fifo/recalculoPendiente';
import { saveSnapshot } from './backupRestore';

// «Borrar todos los datos» (#723): guarda el estado actual como copia previa
// (la misma que crea restaurar, para poder «Volver al estado anterior») y
// vacía lo que genera el uso de la app. Se conservan los ajustes (app_config,
// tramos del IRPF), las claves de servicio y de las redes, y la configuración
// de wallets y redes. Todo en la transacción de `client`.

// Tablas que se vacían, de las que dependen a las que no.
const VACIAR = [
  'fifo_lot_consumptions', 'fifo_lots', 'fifo_shortfalls', 'fifo_sin_precio', 'balance_sync_log',
  'raw_transactions', 'transactions', 'csv_imports',
  'price_cache', 'price_momento', 'price_close_daily',
  'cobertura_revisiones', 'plan_ventas', 'fiscal_declaraciones',
] as const;

// Activos que trae el esquema: forman parte del catálogo, no de los datos.
const ACTIVOS_DE_SERIE = [
  'BTC', 'ETH', 'XRP', 'ADA', 'DOT', 'LINK', 'XLM', 'BNB', 'SOL',
  'HBAR', 'WIF', 'PYTH', 'ONDO', 'USDC', 'LUNC', 'EUR', 'USDT', 'BETH',
] as const;

export interface BorradoTotal { snapshotId: string }

export async function borrarTodosLosDatos(client: PoolClient): Promise<BorradoTotal> {
  const snapshotId = await saveSnapshot(client);
  for (const t of VACIAR) await client.query(`DELETE FROM ${t}`);
  // Sin operaciones, un activo dado de alta por ellas (detección de pares) no
  // tiene uso: se retira si no es del catálogo ni lo usa una alerta (#723).
  await client.query(
    `DELETE FROM asset_metadata am
     WHERE am.auto_detected AND NOT (am.symbol = ANY($1))
       AND NOT EXISTS (SELECT 1 FROM alertas a WHERE a.activo = am.symbol)`,
    [ACTIVOS_DE_SERIE],
  );
  // Sin operaciones no queda nada por recalcular (#712).
  await client.query('DELETE FROM app_config WHERE key = $1', [RECALCULO_PENDIENTE_KEY]);
  return { snapshotId };
}
