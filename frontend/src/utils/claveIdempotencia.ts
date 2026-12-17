/**
 * Clave de idempotencia de un alta (#713): 32 caracteres hexadecimales al azar.
 * Con getRandomValues y no randomUUID, que solo existe en contextos seguros y la
 * app también se abre por http en la red local.
 */
export function nuevaClaveIdempotencia(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')
}
