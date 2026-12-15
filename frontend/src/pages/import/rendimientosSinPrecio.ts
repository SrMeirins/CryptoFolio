// Precios indicados en el panel de rendimientos sin precio (#707). Un precio 0
// es real (airdrop sin valor) y se guarda; solo el campo vacío sigue sin precio.
// Un negativo no se guarda y el campo lo marca como erróneo.

/** Si el valor escrito es un precio que no se puede guardar (negativo o no numérico). */
export function precioInvalido(p: number | null | undefined): boolean {
  return p != null && !(Number.isFinite(p) && p >= 0)
}

export function preciosValidos(
  rendimientos: readonly { id: string }[], precios: Readonly<Record<string, number | null>>,
): { id: string; pricePerUnit: number }[] {
  return rendimientos.flatMap(r => {
    const p = precios[r.id]
    return p != null && !precioInvalido(p) ? [{ id: r.id, pricePerUnit: p }] : []
  })
}
