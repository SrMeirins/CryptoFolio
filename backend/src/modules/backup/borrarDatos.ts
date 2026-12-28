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

// Activos que trae el esquema: forman parte del catálogo, no de los datos. Un
// test los compara con los que siembra schema.sql.
export const ACTIVOS_DE_SERIE = [
  'BTC', 'ETH', 'XRP', 'ADA', 'DOT', 'LINK', 'XLM', 'BNB', 'SOL',
  'HBAR', 'WIF', 'PYTH', 'ONDO', 'USDC', 'LUNC', 'EUR', 'USDT', 'BETH',
] as const;

// Lo que entra en las copias y se vacía: si no hay nada de esto, no hay estado
// que guardar y un snapshot vacío taparía al bueno (#723).
const CON_COPIA = ['transactions', 'csv_imports', 'raw_transactions', 'cobertura_revisiones', 'plan_ventas', 'fiscal_declaraciones'] as const;

// Un activo sin uso: no es de serie, ninguna alerta ni contrato de red lo usa y no tiene ajustes
// hechos a mano (logo fijado o pares desactivados). Tras vaciar las operaciones
// ninguno está en uso; los de operaciones manuales, también los del catálogo, caen aquí.
const ACTIVO_SIN_USO = `NOT (am.symbol = ANY($1))
  AND NOT EXISTS (SELECT 1 FROM alertas a WHERE a.activo = am.symbol)
  AND NOT EXISTS (SELECT 1 FROM network_assets na WHERE na.asset = am.symbol)
  AND am.icon_id_source IS DISTINCT FROM 'manual'
  AND cardinality(am.disabled_pairs) = 0`;

// null: no había datos que guardar, así que no se creó copia previa.
export interface BorradoTotal { snapshotId: string | null }

export async function borrarTodosLosDatos(client: PoolClient): Promise<BorradoTotal> {
  let hayDatos = false;
  for (const t of CON_COPIA) {
    if (!hayDatos) hayDatos = (await client.query(`SELECT 1 FROM ${t} LIMIT 1`)).rowCount === 1;
  }
  if (!hayDatos) {
    hayDatos = (await client.query(`SELECT 1 FROM asset_metadata am WHERE ${ACTIVO_SIN_USO} LIMIT 1`, [ACTIVOS_DE_SERIE])).rowCount === 1;
  }
  const snapshotId = hayDatos ? await saveSnapshot(client, 'borrado') : null;
  for (const t of VACIAR) await client.query(`DELETE FROM ${t}`);
  const retirados = await client.query<{ symbol: string }>(
    `DELETE FROM asset_metadata am WHERE ${ACTIVO_SIN_USO} RETURNING am.symbol`, [ACTIVOS_DE_SERIE]);
  // Su logo descargado ya no sirve a nadie.
  await client.query('DELETE FROM asset_icons WHERE symbol = ANY($1)', [retirados.rows.map(r => r.symbol)]);
  // Sin operaciones no queda nada por recalcular (#712).
  await client.query('DELETE FROM app_config WHERE key = $1', [RECALCULO_PENDIENTE_KEY]);
  return { snapshotId };
}
