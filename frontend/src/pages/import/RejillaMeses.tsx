import { etiquetaMes } from './coberturaVista'
import { NOMBRE_ESTADO, type EstadoMes, type FilaAnio } from './rejillaCobertura'

// Cobertura por meses (#549): un año por fila, un mes por casilla. El estado no
// va solo en el color: lo dice la trama (rayas, relleno, "+") y el texto para
// lector de pantalla de cada casilla; la leyenda explica las tramas.

const RAYADO = 'repeating-linear-gradient(135deg, color-mix(in srgb, var(--color-warning) 70%, transparent) 0 2px, transparent 2px 5px)'
const INICIALES = ['E', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D']

const CLASE: Record<EstadoMes, string> = {
  actividad: 'bg-brand-solid',
  cubierto: 'bg-background-tertiary border border-border',
  falta: 'border border-warning',
  nuevo: 'bg-positive',
  fuera: '',
}

function Casilla({ estado }: { estado: EstadoMes }) {
  if (estado === 'fuera') return <span className="block h-6" aria-hidden="true" />
  return (
    <span className={`relative grid place-items-center h-6 rounded-md ${CLASE[estado]}`} aria-hidden="true"
      style={estado === 'falta' ? { backgroundImage: RAYADO } : undefined}>
      {estado === 'nuevo' && <span className="text-on-positive text-sm font-bold leading-none">+</span>}
    </span>
  )
}

export function RejillaMeses({ filas, etiqueta }: { filas: FilaAnio[]; etiqueta: string }) {
  return (
    <table aria-label={etiqueta} className="w-full table-fixed border-separate [border-spacing:3px] text-xs text-fg-muted">
      <thead>
        <tr>
          <th scope="col" className="w-10"><span className="sr-only">Año</span></th>
          {INICIALES.map((l, i) => <th key={i} scope="col" className="font-medium text-center" aria-label={etiquetaMes(`2000-${String(i + 1).padStart(2, '0')}`).split(' ')[0]}>{l}</th>)}
        </tr>
      </thead>
      <tbody>
        {filas.map(f => (
          <tr key={f.anio}>
            <th scope="row" className="w-10 text-left font-medium mono text-fg">{f.anio}</th>
            {f.celdas.map(c => (
              <td key={c.mes} className="p-0">
                <Casilla estado={c.estado} />
                {c.estado !== 'fuera' && <span className="sr-only">{etiquetaMes(c.mes)}: {NOMBRE_ESTADO[c.estado]}</span>}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** Leyenda de las casillas que aparecen en pantalla. */
export function LeyendaMeses({ estados }: { estados: readonly EstadoMes[] }) {
  const textos: Partial<Record<EstadoMes, string>> = {
    actividad: 'Con operaciones', cubierto: 'Sin operaciones', falta: 'Falta importar', nuevo: 'Nuevo',
  }
  return (
    <ul aria-label="Leyenda" className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-muted">
      {(['actividad', 'cubierto', 'falta', 'nuevo'] as const).filter(e => estados.includes(e)).map(e => (
        <li key={e} className="inline-flex items-center gap-1.5">
          <span className={`relative inline-grid place-items-center w-5 h-3.5 rounded-sm ${CLASE[e]}`} aria-hidden="true"
            style={e === 'falta' ? { backgroundImage: RAYADO } : undefined}>
            {e === 'nuevo' && <span className="text-on-positive text-xs font-bold leading-none">+</span>}
          </span>
          {textos[e]}
        </li>
      ))}
    </ul>
  )
}
