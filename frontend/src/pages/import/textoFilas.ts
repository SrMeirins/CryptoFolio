/** «1 fila» o «N filas», con el separador de miles. */
export function textoFilas(n: number): string {
  return n === 1 ? '1 fila' : `${new Intl.NumberFormat('es-ES').format(n)} filas`
}
