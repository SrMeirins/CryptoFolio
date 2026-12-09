import type { TransactionDetail } from '../../../api/portfolio'
import { opMetaOf } from '../../../constants/operations'
import { formatAmount } from '../../../utils/format'
import { quantity } from './explainOperation'
import { preciseEur, signedEur } from './fifoText'
import { fiscalTotals, transmittedAsset } from './fiscalBreakdownModel'

// Cifras de la cabecera del detalle (#556): qué representa cada una en ese
// tipo de operación, con su ayuda, y la línea que las relaciona. Donde un
// concepto no aplica se dice, en lugar de mostrar una cifra que confunde.
// En un traspaso, coste y resultado son solo los de la comisión de red.

export interface Figure {
  key: 'importe' | 'coste' | 'resultado' | 'comision'
  label: string
  /** Cifra; null si el concepto no aplica a esta operación. */
  value: string | null
  /** Por qué no aplica, o un matiz de la cifra. */
  note?: string
  tip: string
  tone?: 'positive' | 'negative'
}

/** Qué es la operación a efectos del detalle: decide la cifra protagonista de la cabecera. */
export type FiguresKind = 'traspaso' | 'transmision' | 'rendimiento' | 'lote' | 'ninguno'

export interface OperationFigures {
  kind: FiguresKind
  figures: Figure[]
  /** Resultado aparte de la operación (comisión de red, pago de comisión en BNB), para un chip. */
  side?: { label: string; value: number }
  /** Relación entre las cifras («Resultado = …») o por qué no hay resultado. */
  relation: string | null
  /** Depósito que es la llegada de un traspaso registrado (#681). */
  llegada?: boolean
}

// Solo los traspasos mueven lotes: un bloqueo de staking o launchpool no (engine.ts).
const MOVES = new Set(['WITHDRAW', 'TRANSFER_INTERNAL'])
const BUYS = new Set(['BUY', 'BUY_FIAT', 'BUY_CRYPTO'])
const toneOf = (v: number) => (v >= 0.005 ? 'positive' as const : v <= -0.005 ? 'negative' as const : undefined)

type Tx = TransactionDetail['transaction']

/** Comisión de la operación en su activo, con su valor si lo hay: «0,4 XRP (0,45 €)». */
function feeText(tx: Tx): string | null {
  const own = tx.fee_asset && Number(tx.fee_amount ?? 0) > 0
  const grouped = tx.grouped_fees.length > 0
  if (!own && !grouped) return null
  const parts = own ? [quantity(tx.fee_amount, tx.fee_asset)] : []
  for (const g of tx.grouped_fees) parts.push(quantity(g.amount, g.asset))
  const eur = (tx.fee_value_eur ?? 0) + tx.grouped_fees.reduce((s, g) => s + (g.value_eur ?? 0), 0)
  // Una comisión ya en euros no repite la cifra entre paréntesis.
  const allEur = (!own || tx.fee_asset === 'EUR') && tx.grouped_fees.every(g => g.asset === 'EUR')
  return `${parts.join(' + ')}${eur > 0 && !allEur ? ` (${preciseEur(eur)})` : ''}`
}

export function operationFigures(data: TransactionDetail): OperationFigures {
  const tx = data.transaction
  const op = tx.operation_type
  const fee = feeText(tx)
  const totals = fiscalTotals(data.fiscal)
  const amount: Figure = {
    key: 'importe', label: MOVES.has(op) ? 'Cantidad traspasada' : 'Cantidad',
    value: `${formatAmount(tx.amount, 8)} ${tx.asset}`,
    tip: MOVES.has(op) ? 'Unidades que salen de la wallet de origen hacia la de destino.' : 'Unidades del activo de la operación.',
  }

  // Traspaso entre wallets: lo traspasado no tiene efecto; la comisión de red, sí.
  if (MOVES.has(op)) {
    // Sin comisión apuntada, lo que no llegó a la otra wallet es la comisión de red (#681).
    const implicit = Number(tx.comision_implicita ?? 0)
    const implicitText = implicit > 0 ? quantity(implicit, tx.asset) : null
    const feeFig: Figure = {
      key: 'comision', label: 'Comisión de red',
      value: implicitText && fee ? `${fee} + ${implicitText}` : fee ?? implicitText,
      note: implicitText ? 'Incluye lo que no llegó a la otra wallet' : fee ? undefined : 'Sin comisión',
      tip: 'Lo que cobra la red por el envío. Si se paga con el mismo activo, entregar esas unidades es una transmisión: su valor es el valor transmitido. Si la salida no la traía apuntada, es la diferencia con lo que llegó.',
    }
    if (!totals) {
      const toCost = fee && data.fifo.consumed.length > 0
      return {
        kind: 'traspaso',
        figures: [
          amount,
          { key: 'coste', label: 'Coste', value: null, note: 'No aplica', tip: 'Un traspaso entre tus wallets no cambia el coste: cada unidad llega con la fecha y el coste de su compra.' },
          { key: 'resultado', label: 'Resultado', value: null, note: 'No aplica', tip: 'Un traspaso entre tus wallets no tiene ganancia ni pérdida.' },
          feeFig,
        ],
        relation: toCost
          ? 'Sin efecto fiscal: la comisión de red se suma al coste de lo que llega (criterio «Sumar al coste» de Ajustes).'
          : 'Sin efecto fiscal: las unidades llegan con su fecha y su coste.',
      }
    }
    const value = totals.transmission - totals.transmissionFees
    const cost = totals.acquisition + totals.acquisitionFees
    return {
      kind: 'traspaso',
      side: { label: 'Comisión de red', value: totals.result },
      figures: [
        amount,
        { key: 'coste', label: 'Coste de la comisión', value: preciseEur(cost),
          tip: 'Lo que costaron en su día las unidades entregadas para pagar la comisión de red. Lo traspasado conserva su coste y no cuenta aquí.' },
        { key: 'resultado', label: 'Resultado de la comisión', value: signedEur(totals.result), tone: toneOf(totals.result),
          tip: 'Ganancia o pérdida de entregar las unidades de la comisión de red. Lo traspasado no tiene efecto fiscal.' },
        feeFig,
      ],
      relation: `Resultado = valor de la comisión de red (${preciseEur(value)}) - su coste de adquisición (${preciseEur(cost)}) = ${signedEur(totals.result)}. Lo traspasado no tiene efecto fiscal.`,
    }
  }

  const feeFig: Figure = {
    key: 'comision', label: 'Comisión', value: fee, note: fee ? undefined : 'Sin comisión',
    tip: 'Gastos de la operación. En una venta restan del valor transmitido; en una compra se suman al coste del lote.',
  }

  // Llegada de un traspaso registrado (#681): los lotes los mueve la salida.
  const llegada = op === 'DEPOSIT_CRYPTO' && !!tx.traspaso_salida_id
  if (llegada && data.fifo.opened.length === 0) {
    return {
      kind: 'traspaso',
      llegada: true,
      figures: [
        { ...amount, label: 'Cantidad que llega', tip: 'Unidades que llegan a esta wallet desde la de origen.' },
        { key: 'coste', label: 'Coste', value: null, note: 'No aplica', tip: 'Las unidades llegan con la fecha y el coste de su compra: los mueve la salida del traspaso.' },
        { key: 'resultado', label: 'Resultado', value: null, note: 'No aplica', tip: 'Un traspaso entre tus wallets no tiene ganancia ni pérdida.' },
        feeFig,
      ],
      relation: 'Sin efecto fiscal: es la llegada de un traspaso y los lotes los mueve su salida, con su fecha y su coste.',
    }
  }

  // Lo que entrega la operación y, aparte, el pago de una comisión en otro
  // activo (BNB): su resultado no es el de la operación (#556).
  const given = transmittedAsset(tx)
  const own = fiscalTotals(data.fiscal.filter(r => r.asset === given))
  const feeRows = data.fiscal.filter(r => r.asset !== given)
  const feeTotals = fiscalTotals(feeRows)
  const feeAssets = [...new Set(feeRows.map(r => r.asset))].join(', ')
  const feeNote = feeTotals ? `Aparte, el pago de comisión en ${feeAssets}: ${signedEur(feeTotals.result)}` : undefined

  // Venta, permuta, pérdida, donación o comisión suelta: hay transmisión.
  if (own) {
    const value = own.transmission - own.transmissionFees
    const cost = own.acquisition + own.acquisitionFees
    return {
      kind: 'transmision',
      side: feeTotals ? { label: `Pago de comisión en ${feeAssets}`, value: feeTotals.result } : undefined,
      figures: [
        amount,
        { key: 'coste', label: 'Coste de adquisición', value: preciseEur(cost),
          tip: 'Lo que costaron en su día, con sus gastos de compra, las unidades que entrega esta operación (FIFO: primero las más antiguas).' },
        { key: 'resultado', label: 'Resultado', value: signedEur(own.result), tone: toneOf(own.result), note: feeNote,
          tip: 'Ganancia o pérdida patrimonial: el valor transmitido menos el coste de adquisición. Es la cifra de Fiscal.' },
        feeFig,
      ],
      relation: `Resultado = valor transmitido (${preciseEur(value)}, ya descontados los gastos) - coste de adquisición (${preciseEur(cost)}) = ${signedEur(own.result)}.${feeTotals ? ` El pago de comisión en ${feeAssets} tiene su propio resultado (${signedEur(feeTotals.result)}): lo ves en el cálculo fiscal.` : ''}`,
    }
  }

  const openedCost = data.fifo.opened.reduce((s, l) => s + (l.price_per_unit_eur ?? 0) * (l.quantity_original ?? 0), 0)
  const income = opMetaOf(tx).group === 'income'
  if (income && data.fifo.opened.length > 0) {
    return {
      kind: 'rendimiento',
      figures: [
        amount,
        { key: 'coste', label: 'Valor al recibirlo', value: preciseEur(openedCost), tip: 'Valor de mercado del día en que lo recibiste. Es el coste del lote cuando lo vendas.' },
        { key: 'resultado', label: 'Rendimiento', value: preciseEur(openedCost), tip: 'Un rendimiento no es una ganancia patrimonial: su valor cuenta como rendimiento en Fiscal.' },
        feeFig,
      ],
      relation: 'El valor al recibirlo cuenta como rendimiento y pasa a ser el coste de esas unidades.',
    }
  }
  if (data.fifo.opened.length > 0) {
    const lotCost: Figure = { key: 'coste', label: 'Coste del lote', value: preciseEur(openedCost),
      tip: BUYS.has(op) ? 'Lo que pagaste más la comisión. Será el coste de adquisición cuando vendas.' : 'Coste con el que entra el lote en el FIFO.' }
    // Compra con la comisión en BNB: lo único con resultado es ese pago.
    if (feeTotals) {
      const value = feeTotals.transmission - feeTotals.transmissionFees
      const cost = feeTotals.acquisition + feeTotals.acquisitionFees
      return {
        kind: 'lote',
        side: { label: `Pago de comisión en ${feeAssets}`, value: feeTotals.result },
        figures: [
          amount, lotCost,
          { key: 'resultado', label: 'Resultado del pago de comisión', value: signedEur(feeTotals.result), tone: toneOf(feeTotals.result),
            tip: `Entregar ${feeAssets} para pagar la comisión es una transmisión con su ganancia o pérdida. La compra en sí no tiene resultado hasta que vendas.` },
          feeFig,
        ],
        relation: `Resultado del pago de comisión = valor del ${feeAssets} entregado (${preciseEur(value)}) - su coste de adquisición (${preciseEur(cost)}) = ${signedEur(feeTotals.result)}. La compra no tiene resultado hasta que vendas; el valor de la comisión ya se suma al coste del lote.`,
      }
    }
    return {
      kind: 'lote',
      llegada: llegada || undefined,
      figures: [
        amount, lotCost,
        { key: 'resultado', label: 'Resultado', value: null, note: 'No aplica', tip: 'Comprar no tiene ganancia ni pérdida: se calcula cuando vendas esas unidades.' },
        feeFig,
      ],
      relation: BUYS.has(op) ? `Sin resultado hasta que vendas${fee ? ': el coste del lote incluye la comisión' : ''}.` : null,
    }
  }
  return {
    kind: 'ninguno',
    figures: [
      amount,
      { key: 'coste', label: 'Coste', value: null, note: 'No aplica', tip: 'Esta operación no abre ni consume lotes FIFO.' },
      { key: 'resultado', label: 'Resultado', value: null, note: 'No aplica', tip: 'Esta operación no tiene ganancia ni pérdida.' },
      feeFig,
    ],
    relation: null,
  }
}
