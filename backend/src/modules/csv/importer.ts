import { createHash, randomUUID } from 'crypto';
import { db } from '../../db/client';
import { ValidationResult } from './validator';
import { ParsedTransaction } from './types';
import { Exchange, parseExchangeCsv, validateExchangeCsv, type OpcionesLectura } from './exchanges';
import { getHistoricalPriceEur, refreshLivePrices } from '../prices/binance';
import { requestLivePriceResync } from '../prices/liveFeed';
import { getOrDetectPairInfo } from '../prices/pairDetector';
import { enrichIncomeTransactionsWithPrices } from './importerEnrichment';
import { buildTransferDestinationMap, resolveWalletId, resolveDestinationWalletId } from './importerTransferDestinations';
import { destinosDeRetiros } from './retiradas/destinosDb';
import { aplicarComisionRetiro, conComision } from './retiradas/comision';
import { normalizarNombreArchivo } from './nombreArchivo';
import { completeOriginalRows, originalRowsByHash } from './originalRows';
import { reclassifyOrphanBuy, reclassifyOrphanBuys } from './orphanBuys';
import { aplicarResueltas, SIN_RESUELTAS, type ResueltasPreparadas } from './resueltas';
import { registrarActivoDelCatalogo } from '../prices/catalogoCoinGecko';
import { recordarCoinGeckoId } from '../prices/coingeckoIds';

export { previewCsvFile } from './importerPreview';
export type { UnknownOperationSample, DepositReview, PreviewResult } from './importerPreview';

export interface ImportResult {
  importId: string;
  totalRows: number;
  newTransactions: number;
  duplicateRows: number;
  /** Importadas editadas a mano que se han respetado (#378). */
  editedKept: number;
  /** Filas ya guardadas a las que se ha añadido su fila original (#374). */
  originalRowsCompleted: number;
  /** Compras con fiat sin pago que estaban como airdrop y pasan a compra (#435). */
  orphanBuysReclassified: number;
  ignoredRows: number;
  errors: string[];
  warnings: string[];
  validation: ValidationResult;
}

export async function importCsvFile(
  fileBuffer: Buffer,
  filename: string,
  withdrawalDestinations: Record<string, string> = {},
  depositCosts: Record<string, number> = {},
  onProgress?: (done: number, total: number, asset?: string, operation?: string) => void,
  onStatus?: (message: string, progress?: number, total?: number) => void,
  exchange: Exchange = 'binance',
  retiradasBuffers: readonly Buffer[] = [],
  lectura: OpcionesLectura = {},
  resueltas: ResueltasPreparadas = SIN_RESUELTAS,
): Promise<ImportResult> {
  const validation = validateExchangeCsv(exchange, fileBuffer);
  if (!validation.valid) {
    throw new Error(validation.errors.join(' | '));
  }

  onStatus?.('Parseando CSV...');
  const fileHash = createHash('sha256').update(fileBuffer).digest('hex');
  const parseResult = await parseExchangeCsv(exchange, fileBuffer, lectura);

  // Modo degradado: un grupo no reconocido (ej. Binance renombra una
  // operación) no debe bloquear el CSV entero — se importa lo que sí se
  // reconoce y se reporta el resto como error visible en el resultado, en
  // vez de descartar también las transacciones ya correctamente parseadas.
  if (parseResult.errors.length > 0) {
    onStatus?.(
      `⚠ ${parseResult.errors.length} fila(s) no reconocidas — se excluyen, el resto del CSV se importa igualmente.`
    );
  }

  onStatus?.(`CSV parseado: ${parseResult.transactions.length} transacciones encontradas`);

  const existing = await db.query(
    'SELECT id, filename FROM csv_imports WHERE file_hash = $1',
    [fileHash]
  );
  const originals = originalRowsByHash(parseResult.rawRows);
  if (existing.rows.length > 0) {
    // El mismo archivo no vuelve a importar nada, pero completa las filas
    // originales de una importación anterior a #374.
    const completed = await completeOriginalRows(db, originals);
    // … y reclasifica sus compras huérfanas guardadas como airdrop (#435).
    const reclassified = await reclassifyOrphanBuys(db, parseResult.transactions);
    if (completed > 0 || reclassified > 0) {
      if (completed > 0) onStatus?.(`Archivo ya importado: ${completed} filas originales completadas`);
      if (reclassified > 0) onStatus?.(`${reclassified} compras sin pago en el CSV pasan de airdrop a compra`);
      return {
        importId: existing.rows[0].id, totalRows: parseResult.stats.totalRows, newTransactions: 0,
        duplicateRows: parseResult.transactions.length, editedKept: 0, originalRowsCompleted: completed,
        orphanBuysReclassified: reclassified,
        ignoredRows: parseResult.stats.ignoredRows, errors: [], warnings: validation.warnings, validation,
      };
    }
    throw new Error(
      `Este CSV exacto ya fue importado (${existing.rows[0].filename}). ` +
      `Si quieres importar un rango solapado, el sistema detectará automáticamente las filas nuevas.`
    );
  }

  // Lo catalogado en el asistente de la revisión (#829) se importa con el tipo elegido.
  const catalogadas = aplicarResueltas(parseResult, resueltas);
  await enrichIncomeTransactionsWithPrices(parseResult.transactions.filter(tx => !catalogadas.has(tx.rawRowHashes[0])), onStatus);

  // Mapa de destino de transferencias internas — solo aplica a Binance:
  // es el único exchange con TRANSFER_INTERNAL (Bitvavo es cuenta única,
  // sin sub-wallets; su rawRows queda vacío y el mapa resultante también).
  const transferDestByHash = buildTransferDestinationMap(parseResult.rawRows);

  // Dirección, red y hash on-chain de los retiros (#320), para guardarlos con cada transacción.
  const { destinos } = await destinosDeRetiros(exchange, parseResult, retiradasBuffers);

  onStatus?.('Iniciando transacción en base de datos...');
  let idsCatalogoEscritos: { symbol: string; id: string }[] = [];
  const result = await db.transaction(async (client) => {
    // Cargar todas las wallets de sistema para asignar wallet_id correctamente
    const walletsRes = await client.query(
      `SELECT id, name, type FROM wallets WHERE is_system = TRUE`
    );
    if (walletsRes.rows.length === 0) throw new Error('No hay wallets configuradas en el sistema');

    const walletIdByName: Record<string, string> = {};
    for (const row of walletsRes.rows as { id: string; name: string }[]) {
      walletIdByName[row.name] = row.id;
    }

    const importRes = await client.query(
      `INSERT INTO csv_imports (filename, file_hash, row_count, skipped_count, exchange, desfase_horas)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id`,
      [normalizarNombreArchivo(filename), fileHash, parseResult.stats.totalRows, parseResult.stats.ignoredRows, exchange, lectura.desfaseHoras ?? 0]
    );
    const importId: string = importRes.rows[0].id;

    onStatus?.('Cargando hashes existentes para detección de duplicados...');
    // Batch check duplicados — también recuperamos transaction_id + op_type para detectar
    // registros que existían con una clasificación antigua y que ahora deben actualizarse
    // (p.ej. Asset Recovery importado como WITHDRAW antes de que añadiéramos el mapeo a LOST).
    const allTxHashes = parseResult.transactions.flatMap(tx => tx.rawRowHashes);
    const existingInDb = allTxHashes.length > 0
      ? await client.query(
          `SELECT rt.row_hash, t.id AS transaction_id, t.operation_type, t.destination_pending,
                  t.original_import IS NOT NULL AS editada
           FROM raw_transactions rt
           JOIN transactions t ON t.id = rt.transaction_id
           WHERE rt.row_hash = ANY($1)`,
          [allTxHashes]
        )
      : { rows: [] as { row_hash: string; transaction_id: string; operation_type: string; destination_pending: boolean; editada: boolean }[] };
    const existingHashSet = new Set(existingInDb.rows.map((r) => r.row_hash));
    // Mapa hash → {transaction_id, operation_type} para detectar cambios de clasificación
    const existingHashMeta = new Map(existingInDb.rows.map((r) => [r.row_hash, r]));
    onStatus?.(`${existingHashSet.size} duplicados detectados. Insertando transacciones nuevas...`);

    let newTransactions = 0;
    let duplicateRows = 0;
    // Importadas editadas a mano que el importador habría cambiado y respeta (#378).
    let editedKept = 0;
    const totalTx = parseResult.transactions.length;
    let processed = 0;

    // ── Preparación (sin DB): clasificar cada tx y resolver metadatos síncronos ──
    // Los STAKING/LAUNCHPOOL_UNLOCK necesitan una SELECT por cada uno para encontrar
    // su LOCK (que debe estar ya insertado), así que se separan para un segundo paso.
    interface InsertRow {
      id: string;
      tx: ParsedTransaction;
      walletId: string;
      destinationWalletId: string | null;
      effectiveOpType: string;
      depositPriceOverride: number | null;
      linkedTxId: string | null;
    }

    const normalRows: InsertRow[] = [];
    const unlockRows: InsertRow[] = [];
    // Registros existentes que deben actualizarse porque su clasificación cambió
    // (p.ej. WITHDRAW con destination_pending que ahora el parser clasifica como LOST)
    const upgradeRows: { transactionId: string; newOpType: string }[] = [];
    // Retiros ya importados sin dirección que ahora la traen (p. ej. al añadir el historial de retiradas).
    const destinoRows: { transactionId: string; key: string }[] = [];
    // Compras con fiat sin su pago importadas antes como airdrop (#435): pasan a compra.
    const orphanBuyRows: { transactionId: string; notes: string | undefined }[] = [];

    for (const tx of parseResult.transactions) {
      processed++;
      if (tx.rawRowHashes.some(h => existingHashSet.has(h))) {
        duplicateRows++;
        // Detectar si la clasificación ha mejorado (e.g. WITHDRAW → LOST)
        const existingHash = tx.rawRowHashes.find(h => existingHashSet.has(h));
        if (existingHash) {
          const meta = existingHashMeta.get(existingHash);
          const completaDestino = !!meta && destinos.has(existingHash);
          const reclasifica = !!meta && meta.destination_pending && meta.operation_type === 'WITHDRAW'
            && (tx.operationType === 'LOST' || tx.operationType === 'GIFT_SENT');
          const compraHuerfana = !!meta && !!tx.orphanFiatBuy && meta.operation_type === 'AIRDROP';
          // Una importada editada a mano no se toca (#378).
          if (meta?.editada) {
            if (completaDestino || reclasifica || compraHuerfana) editedKept++;
          } else if (meta) {
            if (completaDestino) destinoRows.push({ transactionId: meta.transaction_id, key: existingHash });
            if (reclasifica) upgradeRows.push({ transactionId: meta.transaction_id, newOpType: tx.operationType });
            if (compraHuerfana) orphanBuyRows.push({ transactionId: meta.transaction_id, notes: tx.notes });
          }
        }
        onProgress?.(processed, totalTx, tx.asset, tx.operationType);
        continue;
      }

      const id = randomUUID();
      const elegida = catalogadas.get(tx.rawRowHashes[0]);
      if (elegida) {
        // Catalogada en el asistente: wallet, destino y tipo son los elegidos y ya validados (#829).
        normalRows.push({ id, tx, walletId: elegida.fila.walletId, destinationWalletId: elegida.fila.destinationWalletId, effectiveOpType: elegida.fila.operationType, depositPriceOverride: null, linkedTxId: null });
        onProgress?.(processed, totalTx, tx.asset, elegida.fila.operationType);
        continue;
      }
      const walletId = resolveWalletId(tx.account, walletIdByName);
      let destinationWalletId: string | null = null;
      let effectiveOpType = tx.operationType;

      if (tx.operationType === 'TRANSFER_INTERNAL') {
        destinationWalletId = resolveDestinationWalletId(tx.notes, tx.account, tx.rawRowHashes[0], transferDestByHash, walletIdByName);
      } else if (tx.operationType === 'WITHDRAW') {
        const txKey = tx.rawRowHashes[0] ?? tx.asset;
        const dest  = withdrawalDestinations[txKey] ?? withdrawalDestinations[tx.asset];
        if (dest === '__lost__') {
          effectiveOpType = 'LOST';
        } else if (dest === '__gift__') {
          effectiveOpType = 'GIFT_SENT';
        } else if (dest === '__external__') {
          const extWallet = walletsRes.rows.find((r: { name: string }) => r.name === 'Wallets externas');
          destinationWalletId = extWallet?.id ?? null;
        } else {
          destinationWalletId = dest ?? null;
        }
      }

      let depositPriceOverride = tx.needsCostReview
        ? (depositCosts[tx.rawRowHashes[0]] ?? null)
        : null;
      // Compra huérfana sin coste indicado (#435): el precio de mercado del día, como propuso la revisión.
      if (tx.orphanFiatBuy && depositPriceOverride === null) {
        try { depositPriceOverride = (await getHistoricalPriceEur(tx.asset, tx.timestamp)) || null; } catch { /* sin precio */ }
      }

      // Comisión de red del historial de retiradas de Binance (#335): llega a destino
      // el importe sin ella y la comisión es una disposición en el FIFO, como en Bitvavo.
      const txFinal = effectiveOpType === 'WITHDRAW' ? conComision(tx, destinos.get(tx.rawRowHashes[0])?.fee ?? null) : tx;
      const row: InsertRow = { id, tx: txFinal, walletId, destinationWalletId, effectiveOpType, depositPriceOverride, linkedTxId: null };

      if (tx.operationType === 'STAKING_UNLOCK' || tx.operationType === 'LAUNCHPOOL_UNLOCK') {
        unlockRows.push(row);
      } else {
        normalRows.push(row);
      }

      onProgress?.(processed, totalTx, tx.asset, effectiveOpType);
    }

    // Activos elegidos en el catálogo (#677) y hash on-chain de lo catalogado: en la misma transacción.
    const idsCatalogo: { symbol: string; id: string }[] = [];
    for (const r of catalogadas.values()) {
      if (r.activoCatalogo && await registrarActivoDelCatalogo(client, r.fila.asset, r.activoCatalogo)) idsCatalogo.push({ symbol: r.fila.asset, id: r.activoCatalogo.id });
    }
    idsCatalogoEscritos = idsCatalogo;

    // Comisiones en una segunda moneda (#543): se enlazan a su compra o venta,
    // tanto si esta entra en esta importación como si ya estaba en la base.
    const idPorHash = new Map(normalRows.map(r => [r.tx.rawRowHashes[0], r.id]));
    for (const row of normalRows) {
      const de = row.tx.comisionDe;
      if (de) row.linkedTxId = idPorHash.get(de) ?? existingHashMeta.get(de)?.transaction_id ?? null;
    }

    // ── Paso A: batch INSERT de todas las transacciones normales ──────────────
    // Una sola query por chunk de 500 en lugar de una por tx → ~100x más rápido
    if (normalRows.length > 0) {
      onStatus?.(`Insertando ${normalRows.length} transacciones en batch...`);
      const CHUNK = 500;
      for (let i = 0; i < normalRows.length; i += CHUNK) {
        const chunk = normalRows.slice(i, i + CHUNK);
        const params: unknown[] = [];
        const valueClauses: string[] = [];
        for (const row of chunk) {
          const { id, tx, walletId, destinationWalletId, effectiveOpType, depositPriceOverride, linkedTxId } = row;
          // Solo una retirada sin destino queda pendiente de asignarlo; LOST y
          // GIFT_SENT no tienen destino por definición (#257).
          const destPending = effectiveOpType === 'WITHDRAW' && !destinationWalletId;
          const finalPricePerUnit = depositPriceOverride ?? tx.pricePerUnit ?? null;
          const finalCostAmount = depositPriceOverride
            ? tx.amount * depositPriceOverride
            : (tx.costAmount ?? null);
          const destino = destinos.get(tx.rawRowHashes[0]);
          const b = params.length;
          params.push(
            id, importId, effectiveOpType, tx.timestamp,
            tx.asset, tx.amount, tx.amountNet,
            tx.costAsset ?? null, finalCostAmount, finalPricePerUnit,
            tx.feeAsset ?? null, tx.feeAmount ?? null,
            walletId, tx.account, tx.notes ?? null,
            destinationWalletId, destPending,
            destino?.address ?? null, destino?.networkId ?? null, destino?.txHash ?? null,
            tx.includedFeeAsset ?? null, tx.includedFeeAmount ?? null, linkedTxId,
            // Depósito de cripto externo (#721): la marca, no la nota (editable), lo deja pendiente de coste.
            tx.needsCostReview === true && tx.operationType === 'DEPOSIT_CRYPTO',
          );
          valueClauses.push(
            `($${b+1},$${b+2},$${b+3}::operation_type,$${b+4},$${b+5},$${b+6},$${b+7},$${b+8},$${b+9},$${b+10},$${b+11},$${b+12},$${b+13},$${b+14},$${b+15},false,$${b+16},$${b+17},$${b+23}::uuid,$${b+18},$${b+19},$${b+20},$${b+21},$${b+22},$${b+24})`
          );
        }
        await client.query(
          `INSERT INTO transactions
           (id,import_id,operation_type,timestamp,asset,amount,amount_net,
            cost_asset,cost_amount,price_per_unit,fee_asset,fee_amount,
            wallet_id,account,notes,manually_added,destination_wallet_id,destination_pending,linked_tx_id,
            counterparty_address,counterparty_network_id,tx_hash,included_fee_asset,included_fee_amount,deposito_externo)
           VALUES ${valueClauses.join(',')}`,
          params
        );
        newTransactions += chunk.length;
      }
      for (const row of normalRows) {
        const catalogada = catalogadas.get(row.tx.rawRowHashes[0])?.fila;
        if (catalogada?.txHash) await client.query('UPDATE transactions SET tx_hash = $1 WHERE id = $2', [catalogada.txHash, row.id]);
        // «Pérdida justificada» (#708) marcada al catalogar la fila como pérdida.
        if (catalogada?.perdidaJustificada) await client.query(`UPDATE transactions SET perdida_justificada = TRUE WHERE id = $1 AND operation_type = 'LOST'`, [row.id]);
      }
    }

    // ── Paso B: STAKING/LAUNCHPOOL_UNLOCK — buscar LOCK + INSERT individual ───
    // No usamos notes para el match: Binance renombra productos a mitad de ciclo
    // (ej. "Staking Purchase" redimido como "Simple Earn Locked Redemption").
    // FIFO puro (timestamp ASC) es correcto.
    for (const row of unlockRows) {
      const isLaunchpool = row.effectiveOpType === 'LAUNCHPOOL_UNLOCK';
      const lockType   = isLaunchpool ? 'LAUNCHPOOL_LOCK'  : 'STAKING_LOCK';
      const unlockType = row.effectiveOpType;
      const matchRes = await client.query(
        `SELECT id FROM transactions
         WHERE operation_type = $1 AND wallet_id = $2 AND asset = $3
           AND id NOT IN (
             SELECT linked_tx_id FROM transactions
             WHERE linked_tx_id IS NOT NULL AND operation_type = $4
           )
         ORDER BY timestamp ASC LIMIT 1`,
        [lockType, row.walletId, row.tx.asset, unlockType]
      );
      row.linkedTxId = matchRes.rows[0]?.id ?? null;

      const { id, tx, walletId, destinationWalletId, effectiveOpType, depositPriceOverride, linkedTxId } = row;
      const finalPricePerUnit = depositPriceOverride ?? tx.pricePerUnit ?? null;
      const finalCostAmount = depositPriceOverride ? tx.amount * depositPriceOverride : (tx.costAmount ?? null);
      await client.query(
        `INSERT INTO transactions
         (id,import_id,operation_type,timestamp,asset,amount,amount_net,
          cost_asset,cost_amount,price_per_unit,fee_asset,fee_amount,
          wallet_id,account,notes,manually_added,destination_wallet_id,destination_pending,linked_tx_id)
         VALUES ($1,$2,$3::operation_type,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,false,$16,$17,$18)`,
        [id, importId, effectiveOpType, tx.timestamp,
         tx.asset, tx.amount, tx.amountNet,
         tx.costAsset ?? null, finalCostAmount, finalPricePerUnit,
         tx.feeAsset ?? null, tx.feeAmount ?? null,
         walletId, tx.account, tx.notes ?? null,
         destinationWalletId, false, linkedTxId]
      );
      newTransactions++;
    }

    // ── Paso D: actualizar registros reclasificados ───────────────────────────
    // Registros que existían como WITHDRAW pendiente y el parser ahora reconoce como LOST.
    if (upgradeRows.length > 0) {
      onStatus?.(`Actualizando ${upgradeRows.length} registros reclasificados...`);
      for (const { transactionId, newOpType } of upgradeRows) {
        await client.query(
          `UPDATE transactions
           SET operation_type = $1::operation_type,
               destination_wallet_id = NULL,
               destination_pending = FALSE
           WHERE id = $2`,
          [newOpType, transactionId]
        );
      }
    }

    // Compras huérfanas importadas antes como airdrop (#435): pasan a compra con EUR.
    // Su coste es el indicado en la revisión (ya aplicado por id) o, si no, el
    // valor de mercado con el que se importaron.
    let orphanBuysReclassified = 0;
    for (const { transactionId, notes } of orphanBuyRows) {
      if (await reclassifyOrphanBuy(client, transactionId, notes ?? null)) orphanBuysReclassified++;
    }
    if (orphanBuysReclassified > 0) onStatus?.(`${orphanBuysReclassified} compras sin pago en el CSV pasan de airdrop a compra`);

    // Completa la dirección de retiros ya importados sin ella (#320); nunca pisa una existente.
    for (const { transactionId, key } of destinoRows) {
      const d = destinos.get(key);
      if (!d) continue;
      await aplicarComisionRetiro(client, transactionId, d.fee);
      await client.query(
        `UPDATE transactions
         SET counterparty_address = COALESCE(counterparty_address, $1),
             counterparty_network_id = COALESCE(counterparty_network_id, $2),
             tx_hash = COALESCE(tx_hash, $3)
         WHERE id = $4`,
        [d.address, d.networkId, d.txHash, transactionId]
      );
    }

    // ── Paso C: batch INSERT de raw_transactions para todas ──────────────────
    const allRows = [...normalRows, ...unlockRows];
    if (allRows.length > 0) {
      onStatus?.(`Guardando ${allRows.length} hashes en raw_transactions...`);
      const CHUNK = 500;
      const allHashes = allRows.flatMap(row =>
        row.tx.rawRowHashes.map(hash => ({ hash, row }))
      );
      for (let i = 0; i < allHashes.length; i += CHUNK) {
        const chunk = allHashes.slice(i, i + CHUNK);
        const params: unknown[] = [];
        const valueClauses: string[] = [];
        for (const { hash, row } of chunk) {
          const { id, tx } = row;
          const b = params.length;
          const original = originals.get(hash);
          params.push(importId, tx.timestamp, tx.account, tx.operationType, tx.asset, tx.amount, tx.notes ?? '', hash, id,
            original ? JSON.stringify(original) : null);
          valueClauses.push(`($${b+1},'',$${b+2},$${b+3},$${b+4},$${b+5},$${b+6},$${b+7},$${b+8},$${b+9},$${b+10}::jsonb)`);
        }
        await client.query(
          `INSERT INTO raw_transactions
           (import_id,user_id,time,account,operation,coin,change,remark,row_hash,transaction_id,original_row)
           VALUES ${valueClauses.join(',')}
           ON CONFLICT (row_hash) DO NOTHING`,
          params
        );
      }
    }

    // Filas que ya estaban (exportación solapada): se completa su original (#374).
    const originalRowsCompleted = existingHashSet.size > 0
      ? await completeOriginalRows(client, new Map([...originals].filter(([h]) => existingHashSet.has(h))))
      : 0;

    await client.query(
      `UPDATE csv_imports SET row_count = $1, skipped_count = $2 WHERE id = $3`,
      [
        parseResult.stats.totalRows,
        parseResult.stats.ignoredRows + duplicateRows,
        importId,
      ]
    );

    return {
      importId,
      totalRows: parseResult.stats.totalRows,
      newTransactions,
      duplicateRows,
      editedKept,
      originalRowsCompleted,
      orphanBuysReclassified,
      ignoredRows: parseResult.stats.ignoredRows,
      errors: parseResult.errors.map((e) => e.message),
      warnings: validation.warnings,
      validation,
    };
  });

  for (const a of idsCatalogoEscritos) recordarCoinGeckoId(a.symbol, a.id);

  // Auto-detectar pares de precio para TODOS los activos del CSV, no solo los de income.
  // Esto garantiza que cualquier activo nuevo (comprado, recibido, etc.) quede en
  // asset_metadata con sus pares de Binance y con precio en tiempo real disponible
  // sin necesitar reiniciar el backend.
  const allAssets = [...new Set(
    parseResult.transactions
      .map(tx => tx.asset)
      .filter(a => a && a !== 'EUR')
  )];
  if (allAssets.length > 0) {
    // getOrDetectPairInfo inserta en asset_metadata si no existe y actualiza pares.
    // refreshLivePrices carga el precio actual en el liveCache del proceso.
    await Promise.allSettled(allAssets.map(a => getOrDetectPairInfo(a)));
    await refreshLivePrices(allAssets);
    // Suscribir en el WebSocket los pares de los activos nuevos (#149)
    requestLivePriceResync();
  }

  return result;
}
