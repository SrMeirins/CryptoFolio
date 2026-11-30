import type { TransactionDetail } from '../../../api/portfolio'
import { opMetaOf } from '../../../constants/operations'
import { formatAmount } from '../../../utils/format'
import { quantity } from './explainOperation'
import { preciseEur, signedEur } from './fifoText'
import { fiscalTotals } from './fiscalBreakdown'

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

export interface OperationFigures {
  figures: Figure[]
  /** Relación entre las cifras («Resultado = …») o por qué no hay resultado. */
  relation: string | null
}

const MOVES = new Set(['WITHDRAW', 'TRANSFER_INTERNAL', 'STAKING_LOCK', 'STAKING_UNLOCK', 'LAUNCHPOOL_LOCK', 'LAUNCHPOOL_UNLOCK'])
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
  return `${parts.join(' + ')}${eur > 0 ? ` (${preciseEur(eur)})` : ''}`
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
    const feeFig: Figure = {
      key: 'comision', label: 'Comisión de red', value: fee, note: fee ? undefined : 'Sin comisión',
      tip: 'Lo que cobra la red por el envío. Si se paga con el mismo activo, entregar esas unidades es una transmisión: su valor es el valor transmitido.',
    }
    if (!totals) {
      const toCost = fee && data.fifo.consumed.length > 0
      return {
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

  // Venta, permuta, pérdida, donación o comisión suelta: hay transmisión.
  if (totals) {
    const value = totals.transmission - totals.transmissionFees
    const cost = totals.acquisition + totals.acquisitionFees
    const assets = new Set(data.fiscal.map(r => r.asset))
    return {
      figures: [
        amount,
        { key: 'coste', label: 'Coste de adquisición', value: preciseEur(cost),
          note: assets.size > 1 ? `Incluye ${[...assets].filter(a => a !== tx.asset).join(', ')} de la comisión` : undefined,
          tip: 'Lo que costaron en su día, con sus gastos de compra, las unidades que entrega esta operación (FIFO: primero las más antiguas).' },
        { key: 'resultado', label: 'Resultado', value: signedEur(totals.result), tone: toneOf(totals.result),
          tip: 'Ganancia o pérdida patrimonial: el valor transmitido menos el coste de adquisición. Es la cifra de Fiscal.' },
        feeFig,
      ],
      relation: `Resultado = valor transmitido (${preciseEur(value)}, ya descontados los gastos) - coste de adquisición (${preciseEur(cost)}) = ${signedEur(totals.result)}.`,
    }
  }

  const openedCost = data.fifo.opened.reduce((s, l) => s + (l.price_per_unit_eur ?? 0) * (l.quantity_original ?? 0), 0)
  const income = opMetaOf(tx).group === 'income'
  if (income && data.fifo.opened.length > 0) {
    return {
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
    return {
      figures: [
        amount,
        { key: 'coste', label: 'Coste del lote', value: preciseEur(openedCost),
          tip: BUYS.has(op) ? 'Lo que pagaste más la comisión. Será el coste de adquisición cuando vendas.' : 'Coste con el que entra el lote en el FIFO.' },
        { key: 'resultado', label: 'Resultado', value: null, note: 'No aplica', tip: 'Comprar no tiene ganancia ni pérdida: se calcula cuando vendas esas unidades.' },
        feeFig,
      ],
      relation: BUYS.has(op) ? 'Sin resultado hasta que vendas: el coste del lote incluye la comisión.' : null,
    }
  }
  return {
    figures: [
      amount,
      { key: 'coste', label: 'Coste', value: null, note: 'No aplica', tip: 'Esta operación no abre ni consume lotes FIFO.' },
      { key: 'resultado', label: 'Resultado', value: null, note: 'No aplica', tip: 'Esta operación no tiene ganancia ni pérdida.' },
      feeFig,
    ],
    relation: null,
  }
}
