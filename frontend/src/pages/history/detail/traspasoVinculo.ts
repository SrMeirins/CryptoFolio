import type { TransactionDetail } from '../../../api/portfolio'
import { quantity } from './explainOperation'

// Vínculo entre las dos puntas de un traspaso entre wallets propias (#693). Función pura.
// La comisión implícita ya la dicen la frase, las cifras y la ayuda del detalle: aquí solo el enlace.

export interface VinculoTraspaso {
  titulo: string
  con: NonNullable<TransactionDetail['traspaso']>['con']
  /** Wallet y cantidad de la otra punta. */
  detalle: string
}

export function traspasoVinculo(t: TransactionDetail['traspaso']): VinculoTraspaso | null {
  if (!t) return null
  return {
    titulo: t.rol === 'llegada' ? 'Salida del traspaso' : 'Llegada del traspaso',
    con: t.con,
    detalle: `${t.con.wallet_name}, ${quantity(t.con.amount, t.con.asset)}`,
  }
}
