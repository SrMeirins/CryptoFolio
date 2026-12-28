/** Variante del aviso de wallets del paso «Subir» (#727); null si no aplica. */
export type AvisoWallets = 'inicial' | 'conImportaciones'

/**
 * Decide si el paso «Subir» muestra el consejo de wallets y con qué texto.
 * Se oculta mientras no se sepa el estado, si ya hay wallets propias o si el
 * usuario lo descartó; con importaciones previas ya no dice «antes de importar».
 */
export function avisoWallets(o: {
  walletsCargadas: boolean
  walletsPropias: number
  importaciones: number
  descartado: boolean
}): AvisoWallets | null {
  if (!o.walletsCargadas || o.descartado || o.walletsPropias > 0) return null
  return o.importaciones > 0 ? 'conImportaciones' : 'inicial'
}
