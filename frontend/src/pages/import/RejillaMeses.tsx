import { etiquetaMes } from './coberturaVista'
import { NOMBRE_ESTADO, type EstadoMes, type FilaAnio } from './rejillaCobertura'

// Cobertura por meses (#549): un año por fila, un mes por casilla. El estado no
// va solo en el color: lo dice la trama (rayas, relleno, "+") y el texto para
// lector de pantalla de cada casilla; la leyenda explica las tramas.

const RAYADO = 'repeating-linear-gradient(135deg, color-mix(in srgb, var(--color-warning) 70%, transparent) 0 2px, transparent 2px 5px)'
// Nombre corto del mes en escritorio; en móvil no caben tres letras y va el número del mes (1 a 12), que no se confunde como las iniciales (J, M).
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic']

const CLASE: Record<EstadoMes, string> = {
  actividad: 'bg-brand-solid',
  cubierto: 'bg-background-tertiary border border-border',
  falta: 'border border-warning',
  nuevo: 'bg-positive',
  fuera: '',
}

function Casilla({ estado }: { estado: EstadoMes }) {
  if (estado === 'fuera') return <span className="block h-7" aria-hidden="true" />
  return (
    <span className={`relative grid place-items-center h-7 rounded-md ${CLASE[estado]}`} aria-hidden="true"
      style={estado === 'falta' ? { backgroundImage: RAYADO } : undefined}>
      {estado === 'nuevo' && <span className="text-on-positive text-sm font-bold leading-none">+</span>}
    </span>
  )
}

export function RejillaMeses({ filas, etiqueta }: { filas: FilaAnio[]; etiqueta: string }) {
  return (
    <table aria-label={etiqueta} className="w-full table-fixed border-separate [border-spacing:3px] text-sm text-fg-muted">
      <thead>
        <tr>
          <th scope="col" className="w-11"><span className="sr-only">Año</span></th>
          {MESES.map((m, i) => (
            <th key={m} scope="col" className="font-medium text-center" aria-label={etiquetaMes(`2000-${String(i + 1).padStart(2, '0')}`).split(' ')[0]}>
              <span className="hidden sm:inline">{m}</span><span className="sm:hidden">{i + 1}</span>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {filas.map(f => (
          <tr key={f.anio}>
            <th scope="row" className="w-11 text-left font-medium mono text-fg">{f.anio}</th>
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
    actividad: 'Con operaciones', cubierto: 'Sin operaciones', falta: 'Falta importar (aunque el mes tenga operaciones)', nuevo: 'Nuevo',
  }
  return (
    <ul aria-label="Leyenda" className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-fg-muted">
      {(['actividad', 'cubierto', 'falta', 'nuevo'] as const).filter(e => estados.includes(e)).map(e => (
        <li key={e} className="inline-flex items-center gap-1.5">
          <span className={`relative inline-grid place-items-center w-5 h-3.5 rounded-sm ${CLASE[e]}`} aria-hidden="true"
            style={e === 'falta' ? { backgroundImage: RAYADO } : undefined}>
            {e === 'nuevo' && <span className="text-on-positive text-sm font-bold leading-none">+</span>}
          </span>
          {textos[e]}
        </li>
      ))}
    </ul>
  )
}
