// Límites de fecha de una operación manual (#720). Deben coincidir con los del servidor
// (`FECHA_MINIMA_OPERACION` y el margen de `validarAltaManual`): el aviso y el guardado dicen lo mismo.

/** Primer día admitido: Bitcoin nace en enero de 2009. */
export const FECHA_MINIMA_OPERACION = new Date('2009-01-01T00:00:00.000Z')
/** Margen frente al reloj: «Ahora» no se rechaza por unos minutos de diferencia. */
export const MARGEN_FUTURO_MS = 5 * 60 * 1000

/** El aviso de fecha que el servidor rechazaría al guardar, o null. */
export function avisoFecha(valor: unknown, ahora = Date.now()): string | null {
  if (typeof valor !== 'string' || !valor) return null
  const t = new Date(valor).getTime()
  if (Number.isNaN(t)) return null
  if (t < FECHA_MINIMA_OPERACION.getTime()) return 'La fecha es anterior al 1 de enero de 2009: no se podrá guardar.'
  if (t > ahora + MARGEN_FUTURO_MS) return 'La fecha es futura: no se podrá guardar.'
  return null
}
