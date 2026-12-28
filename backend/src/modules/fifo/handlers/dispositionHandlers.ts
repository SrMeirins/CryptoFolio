import { PoolClient } from 'pg';
import { Transaction, FifoRunResult, FIAT_NO_LOT, FIFO_SHORTFALL_EPSILON, type OpcionesMotor } from '../constants';
import { openLot, consumeLots, consumeWithoutEffect, moveLots } from '../lotPrimitives';
import { valorComisionesEnlazadas } from '../comisionesEnlazadas';
import { marcarValoracion, precioTransmision, valorarPermutaEnMomento, type Valoracion } from '../valoracion';

// ── SELL ──────────────────────────────────────────────────────────────────
export async function processSell(tx: Transaction, result: FifoRunResult, client: PoolClient): Promise<void> {
  // Venta de fiat (EUR→cripto): no hay lotes que consumir, solo abrir lote del activo recibido
  if (FIAT_NO_LOT.has(tx.asset)) {
    if (tx.cost_asset && !FIAT_NO_LOT.has(tx.cost_asset) && tx.cost_amount && tx.cost_amount > 0) {
      let costBasisEur = tx.amount;
      let netReceived = tx.cost_amount;
      // Comisión en EUR del lote abierto, para mostrarla aparte como gasto de adquisición (#543).
      let feeEur = 0;

      if (tx.fee_asset && tx.fee_amount) {
        if (tx.fee_asset === tx.cost_asset) {
          // Fee en el activo recibido: llega menos cantidad neta de la que figura en cost_amount.
          netReceived = tx.cost_amount - tx.fee_amount;
          feeEur = tx.cost_amount > 0 ? tx.amount * tx.fee_amount / tx.cost_amount : 0;
        } else if (tx.fee_asset === tx.asset) {
          // Fee en el propio fiat: coste total mayor (mismo criterio que processBuy).
          costBasisEur += tx.fee_amount;
          feeEur = tx.fee_amount;
        } else {
          // Fee en un tercer activo: disposición patrimonial propia, se consume aparte,
          // y su valor es coste de la compra (#543), como en processBuy.
          const fee = await precioTransmision(tx.fee_asset, tx, result);
          const feeProceedsEur = tx.fee_amount * fee.precio;
          await consumeLots(tx.id, tx.fee_asset, tx.wallet_id, tx.fee_amount, feeProceedsEur, tx.timestamp, result, client);
          await marcarValoracion(client, tx.id, tx.fee_asset, fee.criterio);
          costBasisEur += feeProceedsEur;
          feeEur = feeProceedsEur;
        }
      }

      // Comisiones de la orden en otra moneda (#543): coste de la compra.
      const enlazadasEur = await valorComisionesEnlazadas(tx, result);
      costBasisEur += enlazadasEur;
      feeEur += enlazadasEur;

      if (netReceived > 0) {
        const pricePerUnit = costBasisEur / netReceived;
        await openLot(tx.cost_asset, netReceived, costBasisEur, pricePerUnit, feeEur, tx.id, tx.timestamp, tx.wallet_id, client);
        result.lotsCreated++;
      }
    }
    return;
  }

  let proceedsEur: number;
  // Cómo se valoró (#599), para marcar el consumo de lo vendido.
  let valoracion: Pick<Valoracion, 'criterio'> & Partial<Valoracion>;

  if (tx.cost_asset === 'EUR') {
    proceedsEur = tx.cost_amount ?? 0;
    valoracion = { criterio: 'momento' };
  } else if (tx.cost_asset != null) {
    // Permuta: valor de mercado en el momento, por el lado más líquido (#599).
    const v = await valorarPermutaEnMomento(
      { asset: tx.asset, cantidad: tx.amount }, { asset: tx.cost_asset, cantidad: tx.cost_amount ?? 0 }, tx, result);
    proceedsEur = v.valor;
    valoracion = v;
  } else {
    const p = await precioTransmision(tx.asset, tx, result);
    proceedsEur = tx.amount * p.precio;
    valoracion = { criterio: p.criterio };
  }

  // Comisiones pagadas en un activo que no es del par (#543).
  let gastosAparteEur = 0;

  if (tx.fee_asset && tx.fee_amount) {
    if (tx.fee_asset === tx.asset || tx.fee_asset === tx.cost_asset) {
      // Fee en el activo vendido o en el recibido: reduce los proceeds de ESTA
      // venta (ya sea porque una parte de lo vendido nunca generó cash, o porque
      // llega menos del activo recibido — ese ajuste ya lo hace netReceived más abajo).
      const fee = await precioTransmision(tx.fee_asset, tx, result);
      proceedsEur -= tx.fee_amount * fee.precio;
    } else {
      // Fee en un tercer activo (ej. BNB): entregar ese BNB es una disposición
      // propia (se consumen sus lotes aparte) y, además, su valor es gasto de
      // transmisión de esta venta (#543, art. 35 LIRPF): se resta de lo obtenido.
      const fee = await precioTransmision(tx.fee_asset, tx, result);
      const feeProceedsEur = tx.fee_amount * fee.precio;
      await consumeLots(tx.id, tx.fee_asset, tx.wallet_id, tx.fee_amount, feeProceedsEur, tx.timestamp, result, client);
      await marcarValoracion(client, tx.id, tx.fee_asset, fee.criterio);
      gastosAparteEur += feeProceedsEur;
    }
  }

  // Comisiones de la orden en otra moneda (#543): también gasto de transmisión.
  gastosAparteEur += await valorComisionesEnlazadas(tx, result);

  // El lote recibido conserva el valor de lo recibido: estas comisiones se
  // pagaron con otro activo y no reducen lo que llega. La pérdida de una
  // donación no computa (#708, art. 33.5.c LIRPF); la de su comisión en otro
  // activo, que es una transmisión aparte, sí.
  await consumeLots(tx.id, tx.asset, tx.wallet_id, tx.amount, proceedsEur - gastosAparteEur, tx.timestamp, result, client,
    tx.operation_type === 'GIFT_SENT' ? 'perdida' : 'nada');
  await marcarValoracion(client, tx.id, tx.asset, valoracion.criterio,
    valoracion.valorEntregado !== undefined && valoracion.valorRecibido !== undefined
      ? { valorEntregado: valoracion.valorEntregado, valorRecibido: valoracion.valorRecibido } : undefined);

  // Abrir lote para el activo recibido si no es fiat (SELL_CRYPTO y SELL cripto→cripto/stablecoin).
  // USDT es cripto en la legislación española, igual que cualquier otro token.
  // Si el cost_asset es EUR/USD/fiat → no se crea lote (el cash no tiene coste FIFO).
  const receivedIsFiat = FIAT_NO_LOT.has(tx.cost_asset ?? '');
  if (!receivedIsFiat && tx.cost_asset && tx.cost_amount && tx.cost_amount > 0) {
    // La cantidad neta del activo recibido descuenta la fee si está en el mismo activo.
    const netReceived = (tx.fee_asset === tx.cost_asset && tx.fee_amount)
      ? tx.cost_amount - tx.fee_amount
      : tx.cost_amount;
    if (netReceived > 0) {
      // Con la comisión en lo vendido mayor que lo cobrado (#704), lo recibido
      // entra sin coste: nunca con un coste negativo.
      const costeRecibidoEur = Math.max(0, proceedsEur);
      const pricePerUnit = costeRecibidoEur / netReceived;
      await openLot(tx.cost_asset, netReceived, costeRecibidoEur, pricePerUnit, 0, tx.id, tx.timestamp, tx.wallet_id, client);
      result.lotsCreated++;
    }
  }
}

// ── LOST ──────────────────────────────────────────────────────────────────
// Sin «pérdida justificada», la pérdida no computa (#708, art. 33.5.a LIRPF).
export async function processLost(tx: Transaction, result: FifoRunResult, client: PoolClient): Promise<void> {
  const antes = result.shortfalls.length;
  await consumeLots(tx.id, tx.asset, tx.wallet_id, tx.amount, 0, tx.timestamp, result, client, tx.perdida_justificada ? 'nada' : 'todo');
  // Una pérdida sin lotes, aunque esté justificada, no deja ganancia sin declarar (#709).
  for (const s of result.shortfalls.slice(antes)) s.efecto = 'ninguno';
}

// ── MARGIN_REPAY ──────────────────────────────────────────────────────────
// Devolver un préstamo no es disposición patrimonial (NONE): el principal se
// devuelve con unidades de la wallet del préstamo. Si el repayment supera el
// principal pendiente, el exceso son intereses pagados en cripto: una
// transmisión a valor de mercado que sigue el FIFO global (#476), con el mismo
// tratamiento que esa comisión importada como FEE_EXCHANGE en processFee (#705).
// La comisión de la devolución, si se paga en cripto, también se transmite (#879).
//
// La deuda pendiente se rastrea en `marginDebt` (mapa en memoria mantenido
// por runFifoEngine) para que la distinción principal/interés sea exacta
// independientemente de qué lote FIFO se consuma en cada momento.
export async function processMarginRepay(tx: Transaction, result: FifoRunResult, marginDebt: Map<string, number>, client: PoolClient): Promise<void> {
  if (FIAT_NO_LOT.has(tx.asset)) return;

  // La deuda se descuenta siempre, también sin lotes en la wallet (#847): si
  // no, una devolución posterior tomaría sus intereses por principal.
  const key = `${tx.asset}|${tx.wallet_id}`;
  const debtBefore = marginDebt.get(key) ?? 0;
  const principal = Math.min(tx.amount, Math.max(0, debtBefore));
  const interest = tx.amount - principal;
  marginDebt.set(key, Math.max(0, debtBefore - tx.amount));

  // Principal: sin impacto fiscal, sale de los lotes de la wallet del préstamo.
  // Lo que falte se anota como el déficit de un traspaso, sin efecto en Fiscal (#847).
  if (principal > 0) {
    const { missing, lots } = await consumeWithoutEffect(client, tx.id, tx.asset, tx.wallet_id, principal, tx.timestamp);
    result.lotsConsumed += lots;
    if (missing > FIFO_SHORTFALL_EPSILON) {
      result.shortfalls.push({ txId: tx.id, asset: tx.asset, walletId: tx.wallet_id, requested: principal, missing, efecto: 'ninguno' });
    }
  }

  // Intereses: se entregan unidades a cambio de un servicio, así que valen lo
  // que su precio de mercado en el momento, como en processFee (#705).
  // Cualquier cantidad, por pequeña que sea (como el motor anterior): el umbral
  // de déficit solo decide qué se avisa, no qué se consume.
  if (interest > 0) {
    const precio = await precioTransmision(tx.asset, tx, result);
    await consumeLots(tx.id, tx.asset, tx.wallet_id, interest, interest * precio.precio, tx.timestamp, result, client);
    await marcarValoracion(client, tx.id, tx.asset, precio.criterio);
  }

  // Comisión de la devolución (#879): pagarla con cripto es una transmisión a
  // valor de mercado, en el mismo activo o en otro, como en processFee. En
  // fiat no hay lotes que consumir.
  if (tx.fee_asset && tx.fee_amount && tx.fee_amount > 0 && !FIAT_NO_LOT.has(tx.fee_asset)) {
    const fee = await precioTransmision(tx.fee_asset, tx, result);
    await consumeLots(tx.id, tx.fee_asset, tx.wallet_id, tx.fee_amount, tx.fee_amount * fee.precio, tx.timestamp, result, client);
    await marcarValoracion(client, tx.id, tx.fee_asset, fee.criterio);
  }
}

// ── TRANSFER / WITHDRAW ───────────────────────────────────────────────────
// Si destination_pending=true o no hay destination_wallet_id, los lotes se
// quedan en el wallet origen hasta que el usuario asigne el destino.
// Devuelve las unidades que no se pudieron mover por falta de lotes (#681).
export async function processTransfer(tx: Transaction, result: FifoRunResult, client: PoolClient, opciones?: OpcionesMotor): Promise<number> {
  // Transferencia interna de fiat entre sub-cuentas: sin lotes que mover, sin ruido
  if (FIAT_NO_LOT.has(tx.asset)) return 0;

  if (tx.destination_pending || !tx.destination_wallet_id) {
    result.pendingWithdrawals++;
    return 0;
  }

  // Fee de retiro cobrada en el mismo activo (ej. fee de red al retirar a wallet externa):
  // es una disposición patrimonial real — parte del activo nunca llega a la wallet destino,
  // se "vende" a precio de mercado para pagar la red. Se consume ANTES de mover el resto,
  // igual que el fee-en-activo-distinto de processBuy. tx.amount ya viene neto de fee
  // (ver parser Bitvavo/Binance), así que aquí solo consumimos y contabilizamos el G/P.
  // Con el criterio «Sumar al coste» (#532) y destino propio registrado, la
  // comisión no es transmisión: sus unidades salen sin efecto fiscal y su coste
  // pasa a las unidades que llegan. La transferencia interna sigue el mismo
  // criterio (#679): su `amount` también es lo que llega al destino.
  let extraCostEur = 0;
  if (tx.fee_asset === tx.asset && tx.fee_amount) {
    const alCoste = opciones?.comisionRed === 'coste' && tx.destination_wallet_id !== opciones.walletExterna;
    if (alCoste) {
      const fee = await consumeWithoutEffect(client, tx.id, tx.asset, tx.wallet_id, tx.fee_amount, tx.timestamp);
      extraCostEur = fee.costEur;
      if (fee.missing > FIFO_SHORTFALL_EPSILON) {
        result.shortfalls.push({ txId: tx.id, asset: tx.asset, walletId: tx.wallet_id, requested: tx.fee_amount, missing: fee.missing });
      }
    } else {
      const fee = await precioTransmision(tx.asset, tx, result);
      const feeProceedsEur = tx.fee_amount * fee.precio;
      await consumeLots(tx.id, tx.asset, tx.wallet_id, tx.fee_amount, feeProceedsEur, tx.timestamp, result, client);
      await marcarValoracion(client, tx.id, tx.asset, fee.criterio);
    }
  } else if (tx.fee_asset && tx.fee_amount && !FIAT_NO_LOT.has(tx.fee_asset)) {
    // Comisión en otro activo, de una transferencia interna (#679) o de una
    // retirada (#690): entregar ese activo es una transmisión propia, como en
    // processFee, con cualquier criterio.
    const fee = await precioTransmision(tx.fee_asset, tx, result);
    await consumeLots(tx.id, tx.fee_asset, tx.wallet_id, tx.fee_amount, tx.fee_amount * fee.precio, tx.timestamp, result, client);
    await marcarValoracion(client, tx.id, tx.fee_asset, fee.criterio);
  }

  // Traslado sin efecto fiscal: el lote conserva su fecha de adquisición (#174, #476).
  const quantityToMove = await moveLots(client, {
    txId: tx.id, asset: tx.asset, fromWalletId: tx.wallet_id, toWalletId: tx.destination_wallet_id,
    quantity: tx.amount, timestamp: tx.timestamp, extraCostEur,
  });

  // WITHDRAW externo: cualquier shortfall es un error real (el dinero salió y los lotes deben existir).
  // TRANSFER_INTERNAL: sin impacto fiscal — el shortfall puede deberse a saldo pre-importación
  // o a artefactos de ordering; no afecta al cálculo de G/P.
  if (quantityToMove > FIFO_SHORTFALL_EPSILON && tx.operation_type === 'WITHDRAW') {
    result.errors.push(`TRANSFER sin lotes suficientes para ${tx.asset} tx=${tx.id} (faltan ${quantityToMove.toFixed(6)})`);
  }
  // Para el saldo corrido (#380) cuenta también en una transferencia interna:
  // sin efecto fiscal, pero la wallet de origen no tenía esa cantidad.
  if (quantityToMove > FIFO_SHORTFALL_EPSILON) {
    result.shortfalls.push({ txId: tx.id, asset: tx.asset, walletId: tx.wallet_id, requested: tx.amount, missing: quantityToMove });
  }
  return Math.max(0, quantityToMove);
}

// ── FEE ───────────────────────────────────────────────────────────────────
export async function processFee(tx: Transaction, result: FifoRunResult, client: PoolClient): Promise<void> {
  const feeAsset = tx.fee_asset ?? tx.asset;
  const feeAmount = tx.fee_amount ?? tx.amount;

  if (!feeAsset || feeAmount <= 0) return;

  const precio = await precioTransmision(feeAsset, tx, result);
  const proceedsEur = feeAmount * precio.precio;

  await consumeLots(tx.id, feeAsset, tx.wallet_id, feeAmount, proceedsEur, tx.timestamp, result, client);
  await marcarValoracion(client, tx.id, feeAsset, precio.criterio);
}
