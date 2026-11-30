// Puerto del Vite de las e2e (#656). Cada worktree usa el suyo mediante E2E_PORT:
// con uno fijo, el primer Vite levantado sirve a todos y las pruebas de un
// worker acaban contra el backend de otro.
export const PUERTO_E2E_DEFECTO = 4173

/** Lee E2E_PORT; sin valor usa el de siempre y un valor inválido falla en voz alta. */
export function puertoE2E(valor: string | undefined): number {
  if (valor === undefined || valor.trim() === '') return PUERTO_E2E_DEFECTO
  if (!/^\d+$/.test(valor.trim())) throw new Error(`E2E_PORT no es un puerto válido: «${valor}»`)
  const puerto = Number(valor.trim())
  if (puerto < 1 || puerto > 65535) throw new Error(`E2E_PORT fuera de rango (1-65535): ${puerto}`)
  return puerto
}
