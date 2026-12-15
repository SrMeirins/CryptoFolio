import { useState } from 'react'
import { Notice } from '../../components/ui'
import { MONTHS_SHORT } from '../../utils/date'
import { quantity } from '../history/detail/explainOperation'
import type { FilaExcluida } from './types'

// Filas que el archivo trae y no se importan (#710): se dice por qué y cuáles son,
// para poder registrarlas a mano.
const MOTIVOS: Record<FilaExcluida['motivo'], (tipo: string) => string> = {
  tipo_desconocido: tipo => `Tipo «${tipo}» no reconocido`,
  fecha_invalida: tipo => `Fecha u hora no válidas («${tipo}»)`,
  importe_invalido: tipo => `Cantidad no válida («${tipo}»)`,
  sin_importe_cobrado: tipo => `Falta el importe cobrado o es cero («${tipo}»)`,
}

/** Filas que se listan antes de «Ver todas». */
export const FILAS_VISIBLES = 10

/** «2026-03-11 11:00:00» (hora local del archivo, sin convertir) → «11 mar 2026, 11:00». */
function fechaDeArchivo(fecha: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}:\d{2})/.exec(fecha)
  return m ? `${Number(m[3])} ${MONTHS_SHORT[Number(m[2]) - 1]} ${m[1]}, ${m[4]}` : fecha
}

function enumerar(filas: number[], resto: number): string {
  if (resto > 0) return `${filas.length === 1 ? 'fila' : 'filas'} ${filas.join(', ')} y ${resto} más`
  return filas.length === 1 ? `fila ${filas[0]}` : `filas ${filas.slice(0, -1).join(', ')} y ${filas[filas.length - 1]}`
}

/**
 * `sinResto`: el archivo no trae nada más que importar, así que no se dice que
 * «el resto» se importa (#710).
 */
export function FilasExcluidas({ filas, sinResto = false }: { filas: FilaExcluida[]; sinResto?: boolean }) {
  const [todas, setTodas] = useState(false)
  if (filas.length === 0) return null
  // Con muchas filas, solo las primeras (en el orden del archivo) hasta «Ver todas».
  const limite = todas ? filas.length : FILAS_VISIBLES
  const ocultas = filas.length - Math.min(limite, filas.length)
  const grupos = new Map<string, { filas: FilaExcluida[]; total: number }>()
  for (const [i, f] of filas.entries()) {
    const clave = JSON.stringify([f.archivo ?? '', f.motivo, f.tipo])
    const g = grupos.get(clave) ?? { filas: [], total: 0 }
    g.total++
    if (i < limite) g.filas.push(f)
    grupos.set(clave, g)
  }
  return (
    <Notice tipo="aviso" title={filas.length === 1 ? 'Una fila no se importa' : `${filas.length} filas no se importan`} titleAs="h2">
      <p className="text-sm">
        {sinResto ? 'Puedes registrarlas' : 'El resto del archivo se importa igualmente. Puedes registrar estas'} a mano con «Nueva operación» en Historial.
      </p>
      <div className="mt-2 text-sm space-y-2">
        {[...grupos].filter(([, g]) => g.filas.length > 0).map(([clave, g]) => {
          const { archivo, motivo, tipo } = g.filas[0]
          const texto = MOTIVOS[motivo](tipo)
          return (
            <div key={clave}>
              <p className="text-fg break-words">
                {archivo ? `${archivo}: ${texto.charAt(0).toLowerCase()}${texto.slice(1)}` : texto}: {enumerar(g.filas.map(f => f.fila), g.total - g.filas.length)}
              </p>
              <ul className="mt-0.5 space-y-0.5">
                {g.filas.map(f => (
                  <li key={f.fila} className="break-words">
                    {['Fila ' + f.fila, fechaDeArchivo(f.fecha), f.importe === null ? f.activo : quantity(f.importe, f.activo)].join(' · ')}
                  </li>
                ))}
              </ul>
            </div>
          )
        })}
        {ocultas > 0 && (
          <button type="button" onClick={() => setTodas(true)} className="text-brand hover:underline focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand/60 rounded">
            Ver todas ({filas.length})
          </button>
        )}
      </div>
    </Notice>
  )
}
