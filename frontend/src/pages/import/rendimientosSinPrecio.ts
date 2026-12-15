// Precios indicados en el panel de rendimientos sin precio (#707): solo se
// guardan los positivos; un rendimiento a 0 € seguiría sin precio para Fiscal.
export function preciosValidos(
  rendimientos: readonly { id: string }[], precios: Readonly<Record<string, number | null>>,
): { id: string; pricePerUnit: number }[] {
  return rendimientos.flatMap(r => {
    const p = precios[r.id]
    return p != null && Number.isFinite(p) && p > 0 ? [{ id: r.id, pricePerUnit: p }] : []
  })
}
