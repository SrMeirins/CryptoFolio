// Atajos de teclado de la app (#535): un único registro para el panel de
// atajos. Si se añade o cambia un atajo, se actualiza aquí en el mismo cambio.

export type Atajo = readonly [teclas: readonly string[], que: string]

export interface GrupoAtajos { titulo: string; atajos: readonly Atajo[] }

export const ATAJOS_GENERALES: GrupoAtajos = {
  titulo: 'En toda la aplicación',
  atajos: [
    [['?'], 'Mostrar los atajos de teclado'],
    [['N'], 'Nueva operación'],
    [['Intro'], 'En Nueva operación, con el buscador de tipos, elegir el primer resultado'],
    [['Flecha abajo', 'Flecha arriba'], 'En Nueva operación, moverse entre los tipos de la lista'],
    [['Control + Intro'], 'En Nueva operación, revisar y guardar desde los detalles'],
    [['Esc'], 'Cerrar un diálogo, un panel o un menú'],
    [['Tab'], 'Ir al siguiente control; con Mayúsculas, al anterior'],
    [['Alt + Flecha izquierda', 'Alt + Flecha derecha'], 'En un gráfico enfocado (evolución, precio de un activo, P&L por periodo), leer el punto anterior o siguiente'],
    [['Alt + Inicio', 'Alt + Fin'], 'En un gráfico enfocado, ir al primer o último punto'],
    [['Flecha izquierda', 'Flecha derecha'], 'Entre los marcadores de depósitos y retiradas del gráfico de evolución (una sola parada de Tab)'],
  ],
}

/** Atajos propios de cada pantalla, por ruta: un grupo o varios (Historial, #552). */
export const ATAJOS_PANTALLA: Readonly<Record<string, GrupoAtajos | readonly GrupoAtajos[]>> = {
  '/portfolio': {
    titulo: 'Portfolio',
    atajos: [
      [['/'], 'Ir a la búsqueda'],
      [['Flecha arriba', 'Flecha abajo'], 'Moverse entre las posiciones de la tabla'],
      [['Inicio', 'Fin'], 'Primera o última posición'],
      [['S'], 'Simular la venta de la posición enfocada'],
      [['Intro'], 'Abrir el detalle de la posición enfocada'],
    ],
  },
  '/fiscal': {
    titulo: 'Fiscal',
    atajos: [
      [['1', '2', '3', '4'], 'Ir a Resumen, Operaciones, Modelo 721 o Planificar'],
      [['Flecha izquierda', 'Flecha derecha'], 'Ejercicio anterior o siguiente'],
      [['A'], 'En Planificar, añadir al plan la sugerencia enfocada'],
      [['Supr'], 'En el plan, quitar la venta enfocada'],
      [['P'], 'En Planificar, abrir o cerrar el plan'],
    ],
  },
  // Historial (#552): agrupados por tarea.
  '/history': [
    {
      titulo: 'Historial: buscar y filtrar',
      atajos: [
        [['/'], 'Ir a la búsqueda'],
        [['Flecha izquierda', 'Flecha derecha'], 'Año anterior o siguiente'],
      ],
    },
    {
      titulo: 'Historial: vistas guardadas',
      atajos: [
        [['Flecha izquierda', 'Flecha derecha'], 'Con el foco en las pestañas, ir a la vista anterior o siguiente y aplicarla'],
        [['Inicio', 'Fin'], 'Primera vista («Todas») o última'],
      ],
    },
    {
      titulo: 'Historial: tabla y detalle',
      atajos: [
        [['Flecha arriba', 'Flecha abajo'], 'Moverse entre filas de la tabla'],
        [['Inicio', 'Fin'], 'Primera o última fila de la página'],
        [['Intro'], 'Abrir el detalle de la fila'],
        [['Flecha izquierda', 'Flecha derecha'], 'Con el detalle abierto, transacción anterior o siguiente'],
      ],
    },
  ],
}

/** Grupos que se muestran en una ruta: los de la pantalla, si los hay, y los generales. */
export function atajosDe(pathname: string): GrupoAtajos[] {
  const propio = ATAJOS_PANTALLA[pathname]
  if (!propio) return [ATAJOS_GENERALES]
  return [...(Array.isArray(propio) ? propio : [propio as GrupoAtajos]), ATAJOS_GENERALES]
}
