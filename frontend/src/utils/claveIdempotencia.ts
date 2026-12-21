/**
 * Clave de idempotencia de un alta (#713): 32 caracteres hexadecimales al azar.
 * Con getRandomValues y no randomUUID, que solo existe en contextos seguros y la
 * app también se abre por http en la red local.
 */
export function nuevaClaveIdempotencia(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Claves de los envíos de un mismo alta (#713): los mismos datos llevan siempre la
 * misma clave, aunque entre medias se vuelva al formulario, y unos distintos, otra.
 * Tras guardar se olvidan: repetir la operación a propósito es otro alta.
 */
export class ClavesDeAlta {
  private claves = new Map<string, string>()

  de(datos: unknown): string {
    const json = JSON.stringify(datos)
    const clave = this.claves.get(json) ?? nuevaClaveIdempotencia()
    this.claves.set(json, clave)
    return clave
  }

  olvidar(): void { this.claves.clear() }
}
