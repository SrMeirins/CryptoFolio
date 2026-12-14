/**
 * Ejecuta una acción y, si falla, lo avisa (#711): antes el error se perdía y
 * la pantalla se quedaba como si no hubiera pasado nada. Devuelve si fue bien.
 */
export async function intentar(
  fail: (title: string, error: unknown) => void,
  title: string,
  accion: () => Promise<unknown>,
): Promise<boolean> {
  try {
    await accion()
    return true
  } catch (e) {
    fail(title, e)
    return false
  }
}
