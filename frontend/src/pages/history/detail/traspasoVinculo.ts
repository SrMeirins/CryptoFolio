import type { TransactionDetail } from '../../../api/portfolio'
import { quantity } from './explainOperation'

// Vínculo entre las dos puntas de un traspaso entre wallets propias (#693). Función pura.

export interface VinculoTraspaso {
  titulo: string
  con: NonNullable<TransactionDetail['traspaso']>['con']
  /** Wallet y cantidad de la otra punta. */
  detalle: string
  /** Comisión que no llegó sin estar apuntada, solo en la salida. */
  comision: string | null
}

export function traspasoVinculo(t: TransactionDetail['traspaso'], asset: string): VinculoTraspaso | null {
  if (!t) return null
  const llegada = t.rol === 'llegada'
  const comision = !llegada && t.comision_implicita > 0
    ? `No llegaron ${quantity(t.comision_implicita, asset)}: se trata como comisión de red.`
    : null
  return {
    titulo: llegada ? 'Salida del traslado' : 'Llegada del traslado',
    con: t.con,
    detalle: `${t.con.wallet_name}, ${quantity(t.con.amount, t.con.asset)}`,
    comision,
  }
}
