import { Notice } from '../../components/ui'
import { MONTHS_SHORT } from '../../utils/date'
import { quantity } from '../history/detail/explainOperation'
import type { FilaExcluida } from './types'

// Filas que el archivo trae y no se importan (#710): se dice por qué y cuáles son,
// para poder registrarlas a mano. El resto del archivo se importa igual.
const MOTIVOS: Record<FilaExcluida['motivo'], (tipo: string) => string> = {
  tipo_desconocido: tipo => `Tipo «${tipo}» no reconocido`,
  fecha_invalida: tipo => `Fecha u hora no válidas («${tipo}»)`,
  importe_invalido: tipo => `Cantidad no válida («${tipo}»)`,
  sin_importe_cobrado: tipo => `Falta el importe cobrado («${tipo}»)`,
}

/** «2026-03-11 11:00:00» (hora local del archivo, sin convertir) → «11 mar 2026, 11:00». */
function fechaDeArchivo(fecha: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}:\d{2})/.exec(fecha)
  return m ? `${Number(m[3])} ${MONTHS_SHORT[Number(m[2]) - 1]} ${m[1]}, ${m[4]}` : fecha
}

function enumerar(filas: number[]): string {
  if (filas.length === 1) return `fila ${filas[0]}`
  return `filas ${filas.slice(0, -1).join(', ')} y ${filas[filas.length - 1]}`
}

export function FilasExcluidas({ filas }: { filas: FilaExcluida[] }) {
  if (filas.length === 0) return null
  const grupos = new Map<string, FilaExcluida[]>()
  for (const f of filas) {
    const clave = JSON.stringify([f.archivo ?? '', f.motivo, f.tipo])
    grupos.set(clave, [...(grupos.get(clave) ?? []), f])
  }
  return (
    <Notice tipo="aviso" title={filas.length === 1 ? 'Una fila no se importa' : `${filas.length} filas no se importan`} titleAs="h2">
      <p className="text-sm">El resto del archivo se importa igualmente. Puedes registrar estas a mano con «Nueva operación» en Historial.</p>
      <div className="mt-2 max-h-56 overflow-y-auto text-sm space-y-2 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand/60 rounded"
        tabIndex={0} role="region" aria-label="Filas que no se importan">
        {[...grupos].map(([clave, grupo]) => {
          const { archivo, motivo, tipo } = grupo[0]
          const texto = MOTIVOS[motivo](tipo)
          return (
            <div key={clave}>
              <p className="text-fg break-words">
                {archivo ? `${archivo}: ${texto.charAt(0).toLowerCase()}${texto.slice(1)}` : texto}: {enumerar(grupo.map(f => f.fila))}
              </p>
              <ul className="mt-0.5 space-y-0.5">
                {grupo.map(f => (
                  <li key={f.fila} className="break-words">
                    {['Fila ' + f.fila, fechaDeArchivo(f.fecha), f.importe === null ? f.activo : quantity(f.importe, f.activo)].join(' · ')}
                  </li>
                ))}
              </ul>
            </div>
          )
        })}
      </div>
    </Notice>
  )
}
