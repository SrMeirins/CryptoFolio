/** Variante del aviso de wallets del paso «Subir» (#727); null si no aplica. */
export type AvisoWallets = 'inicial' | 'retiros'

/**
 * Decide si el paso «Subir» muestra el consejo de wallets y con qué texto. Toda
 * la condición vive aquí. Sin dato (null) no se muestra: así no parpadea ni
 * afirma nada que no se haya comprobado.
 * - Con wallets propias o descartado: nada.
 * - Sin importaciones: consejo inicial.
 * - Con importaciones: solo si hay retiros pendientes de destino (#724).
 */
export function avisoWallets(o: {
  /** Número de wallets propias; null mientras no se sepa. */
  walletsPropias: number | null
  /** Número de importaciones previas; null mientras no se sepa. */
  importaciones: number | null
  /** Retiros pendientes de destino; null mientras no se sepa. */
  retirosPendientes: number | null
  descartado: boolean
}): AvisoWallets | null {
  if (o.descartado || o.walletsPropias === null || o.walletsPropias > 0 || o.importaciones === null) return null
  if (o.importaciones === 0) return 'inicial'
  return o.retirosPendientes !== null && o.retirosPendientes > 0 ? 'retiros' : null
}
