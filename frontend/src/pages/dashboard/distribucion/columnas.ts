// Anchos de las columnas de la lista de Distribución (#514), comunes a la
// cabecera y a las filas para que queden alineadas.
export const COLUMNAS = {
  valor: 'w-20 sm:w-24',
  peso: 'w-12',
  coste: 'hidden sm:block w-20 whitespace-nowrap',
  cambio: 'hidden min-[420px]:block w-14',
  acciones: 'w-16',
} as const
