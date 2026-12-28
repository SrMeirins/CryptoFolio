import type { PoolClient } from 'pg';
import { BackupFormatError, BACKUP_SCHEMA } from './backupEnvelope';
import { BACKUP_TABLE_NAMES, countRows, readBackupData, tableColumns, type BackupCounts, type BackupData, type BackupRow, type BackupTable, type Queryable } from './backupTables';
import { clavesSegunBd, renombrarDuplicados } from '../wallets/nombres';

// Restauración de una copia (#453). Todo va en una transacción: si algo
// falla, la base queda como estaba. Antes de sustituir nada se guarda el
// estado actual en backup_snapshots para poder volver atrás.
//
// Redes y wallets del sistema se crean en cada instalación con identificadores
// propios, así que las de la copia se casan con las locales por id y, si no,
// por nombre (ambos únicos; el de las wallets, sin distinguir mayúsculas, #722);
// las referencias de la copia se traducen a los ids
// locales. Las redes locales que no están en la copia se conservan (pueden
// tener claves de API). Las wallets que no son del sistema y no están en la
// copia se borran; las del sistema no se pueden borrar.

export const SNAPSHOTS_KEPT = 3;

// Tablas que se vacían, de las que dependen a las que no. Los lotes FIFO se
// recalculan después; el registro de sincronización apunta a las direcciones.
const CLEAR_ORDER = [
  'fifo_lot_consumptions', 'fifo_lots', 'fifo_shortfalls', 'fifo_sin_precio', 'balance_sync_log',
  'raw_transactions', 'transactions', 'csv_imports', 'wallet_addresses',
  // Las alertas (#519) antes que asset_metadata, al que apuntan.
  'cobertura_revisiones', 'fiscal_declaraciones', 'irpf_escalas', 'alertas', 'asset_metadata', 'app_config',
  // Custodia de las wallets (#545) y plan de ventas (#546), que apuntan a ellas.
  'wallet_custodia', 'plan_ventas',
] as const;

// Tablas que se insertan tal cual (tras traducir ids), en orden de dependencias.
const INSERT_ORDER: readonly BackupTable[] = [
  'csv_imports', 'transactions', 'raw_transactions', 'wallet_addresses', 'wallet_custodia', 'plan_ventas',
  'asset_metadata', 'alertas', 'app_config', 'cobertura_revisiones', 'fiscal_declaraciones', 'irpf_escalas',
];

type IdMap = Map<string, string>;

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

// Columnas que ya no existen (migración que las retiró): las copias anteriores
// las traen y se descartan al restaurar en lugar de rechazar la copia.
const RETIRED_COLUMNS: Partial<Record<BackupTable, readonly string[]>> = {
  transactions: ['price_eur'], // 032 (#557): nunca tuvo datos.
};

function dropRetiredColumns(data: BackupData): BackupData {
  const out = { ...data };
  for (const [table, cols] of Object.entries(RETIRED_COLUMNS) as [BackupTable, readonly string[]][]) {
    out[table] = data[table].map(row => {
      const copy = { ...row };
      for (const c of cols) delete copy[c];
      return copy;
    });
  }
  return out;
}

/** Comprueba que las columnas de la copia existen hoy: con una versión igual o anterior, siempre. */
function checkColumns(data: BackupData, columns: Map<BackupTable, Set<string>>): void {
  for (const [table, rows] of Object.entries(data) as [BackupTable, BackupRow[]][]) {
    const known = columns.get(table);
    for (const row of rows) {
      for (const col of Object.keys(row)) {
        if (!known?.has(col)) throw new BackupFormatError(`La copia trae una columna desconocida (${table}.${col}).`, 'datos');
      }
    }
  }
}

/**
 * Inserta filas con las columnas que traen (las que falten toman su valor por
 * defecto). Los valores los convierte Postgres desde JSON a los tipos de la tabla;
 * los nombres de tabla y columna ya están validados contra el esquema real.
 */
async function insertRows(client: PoolClient, table: BackupTable, rows: BackupRow[], suffix = ''): Promise<void> {
  if (rows.length === 0) return;
  const cols = [...new Set(rows.flatMap(r => Object.keys(r)))].map(quoteIdent).join(', ');
  await client.query(
    `INSERT INTO ${quoteIdent(table)} (${cols})
     SELECT ${cols} FROM json_populate_recordset(NULL::${quoteIdent(table)}, $1::json) ${suffix}`,
    [JSON.stringify(rows)],
  );
}

function remap(rows: BackupRow[], fields: readonly string[], map: IdMap): BackupRow[] {
  return rows.map(r => {
    const out = { ...r };
    for (const f of fields) {
      const v = out[f];
      if (typeof v === 'string' && map.has(v)) out[f] = map.get(v);
    }
    return out;
  });
}

/**
 * Casa las filas de la copia con las locales por id o por nombre, actualiza
 * las casadas con `updatable` e inserta las nuevas. Devuelve la traducción de
 * ids y los ids locales casados.
 */
async function mergeByIdOrName(client: PoolClient, table: 'networks' | 'wallets', rows: BackupRow[],
  updatable: (local: { is_system?: boolean }) => readonly string[], beforeUpdate?: (matched: Set<string>) => Promise<void>,
  claveNombre: (name: string) => string = name => name,
): Promise<{ map: IdMap; matched: Set<string> }> {
  const local = (await client.query<{ id: string; name: string; is_system?: boolean }>(
    `SELECT * FROM ${quoteIdent(table)}`)).rows;
  const byId = new Map(local.map(l => [l.id, l]));
  const clave = (name: unknown) => claveNombre(String(name));
  const byName = new Map(local.map(l => [clave(l.name), l]));
  const map: IdMap = new Map();
  const matched = new Set<string>();
  const updates: { local: typeof local[number]; row: BackupRow }[] = [];
  const inserts: BackupRow[] = [];
  for (const row of rows) {
    const hit = byId.get(String(row.id)) ?? byName.get(clave(row.name));
    if (hit && !matched.has(hit.id)) {
      map.set(String(row.id), hit.id);
      matched.add(hit.id);
      updates.push({ local: hit, row });
    } else {
      inserts.push(row);
    }
  }
  await beforeUpdate?.(matched);
  for (const { local: l, row } of updates) {
    const cols = updatable(l).filter(c => c in row);
    if (cols.length === 0) continue;
    await client.query(
      `UPDATE ${quoteIdent(table)} SET ${cols.map((c, i) => `${quoteIdent(c)} = $${i + 2}`).join(', ')} WHERE id = $1`,
      [l.id, ...cols.map(c => row[c])],
    );
  }
  await insertRows(client, table, inserts);
  return { map, matched };
}

// Primera versión de datos con las retiradas manuales sin destino ya marcadas como
// pendientes (migración 033, #680).
const SCHEMA_RETIRADAS_PENDIENTES = 33;
// Primera versión con la marca de depósito de cripto externo (migración 040, #721).
const SCHEMA_DEPOSITO_EXTERNO = 40;

/**
 * Sustituye los datos por los de la copia, dentro de la transacción de `client`.
 * `schema`: la versión de datos de la copia; si es anterior a la 033 o a la 040,
 * se aplica tras restaurar la misma marca que esas migraciones (#680, #721).
 */
export async function replaceData(client: PoolClient, partial: Partial<BackupData>, schema: number = BACKUP_SCHEMA): Promise<void> {
  // Una copia previa de una versión anterior puede no tener las tablas nuevas.
  const data = dropRetiredColumns(Object.fromEntries(BACKUP_TABLE_NAMES.map(t => [t, partial[t] ?? []])) as BackupData);
  checkColumns(data, await tableColumns(client));
  for (const t of CLEAR_ORDER) await client.query(`DELETE FROM ${t}`);

  // Redes: se fusionan; los contratos de tokens, por red y activo.
  const nets = await mergeByIdOrName(client, 'networks', data.networks,
    () => ['name', 'native_asset', 'explorer_url', 'explorer_tx_url']);
  // Sin id: si la red ya tiene ese contrato, se actualiza el local.
  const assets = remap(data.network_assets, ['network_id'], nets.map).map(r => { const out = { ...r }; delete out.id; return out });
  await insertRows(client, 'network_assets', assets,
    'ON CONFLICT (network_id, asset) DO UPDATE SET contract_address = EXCLUDED.contract_address');

  // Una copia anterior a la 039 puede repetir un nombre con distinta caja
  // (#722): se renombran como en la migración y se avisa en la campana.
  // Las claves, con la lower() de la BD, que es la que aplica el índice.
  const claveBd = await clavesSegunBd(client, [
    ...data.wallets.map(w => String(w.name)),
    ...(await client.query<{ name: string }>('SELECT name FROM wallets')).rows.map(w => w.name),
  ]);
  const { filas: walletsCopia, renombrados } = renombrarDuplicados(data.wallets, claveBd);
  // Wallets: las del sistema conservan su tipo; las que sobran se borran
  // antes de renombrar, para no chocar con sus nombres.
  const wallets = await mergeByIdOrName(client, 'wallets', walletsCopia,
    l => (l.is_system ? ['name', 'is_default', 'notes'] : ['name', 'type', 'is_default', 'color', 'notes']),
    async matched => {
      await client.query('DELETE FROM wallets WHERE NOT is_system AND NOT (id = ANY($1::uuid[]))', [[...matched]]);
    }, claveBd);

  // Los avisos de las wallets que la copia deja con otro nombre ya no aplican.
  await client.query(
    'DELETE FROM wallets_renombradas r USING wallets w WHERE w.id = r.wallet_id AND w.name <> r.nombre_nuevo');
  for (const r of renombrados) {
    await client.query(
      `INSERT INTO wallets_renombradas (wallet_id, nombre_anterior, nombre_nuevo) VALUES ($1, $2, $3)
       ON CONFLICT (wallet_id) DO UPDATE SET nombre_anterior = EXCLUDED.nombre_anterior, nombre_nuevo = EXCLUDED.nombre_nuevo`,
      [wallets.map.get(r.id) ?? r.id, r.anterior, r.nuevo]);
  }

  const rows: Partial<Record<BackupTable, BackupRow[]>> = {
    transactions: remap(remap(data.transactions, ['wallet_id', 'destination_wallet_id'], wallets.map), ['counterparty_network_id'], nets.map),
    wallet_addresses: remap(remap(data.wallet_addresses, ['wallet_id'], wallets.map), ['network_id'], nets.map),
    wallet_custodia: remap(data.wallet_custodia, ['wallet_id'], wallets.map),
    plan_ventas: remap(data.plan_ventas, ['wallet_id'], wallets.map),
  };
  for (const t of INSERT_ORDER) await insertRows(client, t, rows[t] ?? data[t]);
  if (schema < SCHEMA_RETIRADAS_PENDIENTES) {
    await client.query(
      `UPDATE transactions SET destination_pending = TRUE, updated_at = NOW()
       WHERE operation_type = 'WITHDRAW' AND manually_added = TRUE
         AND destination_wallet_id IS NULL AND destination_pending = FALSE`);
  }
  if (schema < SCHEMA_DEPOSITO_EXTERNO) {
    await client.query(
      `UPDATE transactions SET deposito_externo = TRUE
       WHERE NOT manually_added AND NOT deposito_externo
         AND COALESCE(original_import->>'operation_type', operation_type::text) = 'DEPOSIT_CRYPTO'`);
  }
}

/** Qué generó la copia previa (#864); null en las anteriores a la migración 042. */
export type OrigenCopiaPrevia = 'restauracion' | 'zona-horaria' | 'borrado';
export interface SnapshotInfo { id: string; created_at: string; schema: number; counts: BackupCounts; origen: OrigenCopiaPrevia | null }

/** Guarda el estado actual y deja solo las copias previas más recientes. */
export async function saveSnapshot(client: PoolClient, origen: OrigenCopiaPrevia): Promise<string> {
  const current = await readBackupData(client);
  const { rows } = await client.query<{ id: string }>(
    'INSERT INTO backup_snapshots (schema, counts, data, origen) VALUES ($1, $2, $3, $4) RETURNING id',
    [BACKUP_SCHEMA, JSON.stringify(countRows(current)), JSON.stringify(current), origen],
  );
  await client.query(
    `DELETE FROM backup_snapshots WHERE id NOT IN (SELECT id FROM backup_snapshots ORDER BY created_at DESC LIMIT $1)`,
    [SNAPSHOTS_KEPT],
  );
  return rows[0].id;
}

export async function listSnapshots(client: Queryable): Promise<SnapshotInfo[]> {
  const { rows } = await client.query<SnapshotInfo>(
    'SELECT id, created_at, schema, counts, origen FROM backup_snapshots ORDER BY created_at DESC');
  return rows;
}

/** Restaura una copia: guarda el estado actual y sustituye los datos. */
export async function restoreBackup(client: PoolClient, data: BackupData, schema: number = BACKUP_SCHEMA): Promise<{ snapshotId: string }> {
  const snapshotId = await saveSnapshot(client, 'restauracion');
  await replaceData(client, data, schema);
  return { snapshotId };
}

/** Vuelve al estado de una copia previa y la retira. Devuelve false si no existe. */
export async function revertSnapshot(client: PoolClient, id: string): Promise<boolean> {
  const { rows } = await client.query<{ data: Partial<BackupData>; schema: number }>('SELECT data, schema FROM backup_snapshots WHERE id = $1', [id]);
  if (!rows[0]) return false;
  await replaceData(client, rows[0].data, rows[0].schema);
  await client.query('DELETE FROM backup_snapshots WHERE id = $1', [id]);
  return true;
}

/** Elimina una copia previa de la base de datos. False si no existe. */
export async function deleteSnapshot(client: Queryable, id: string): Promise<boolean> {
  const { rowCount } = await client.query('DELETE FROM backup_snapshots WHERE id = $1', [id]);
  return rowCount === 1;
}

/** Elimina todas las copias previas y devuelve cuántas había. */
export async function deleteAllSnapshots(client: Queryable): Promise<number> {
  const { rowCount } = await client.query('DELETE FROM backup_snapshots');
  return rowCount ?? 0;
}
