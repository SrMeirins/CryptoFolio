/**
 * Un borrado que necesita recalcular el FIFO se deshace entero si el recálculo
 * falla (#703): la API responde 200 con `success: false` y el motivo en
 * `fifoError`. Para quien llama es un fallo de la acción, no un aviso.
 */
export function exigirExito<R extends { success: boolean; fifoError?: string }>(r: R, porDefecto: string): R {
  if (!r.success) throw new Error(r.fifoError ?? porDefecto)
  return r
}
