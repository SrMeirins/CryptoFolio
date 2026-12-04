import { Download } from 'lucide-react'
import { buttonClasses } from '../../components/ui'
import type { ProgressEvent } from './types'
import { construirRegistro, descargarRegistro } from './registroImportacion'

// Descarga del registro de la importación (#550): texto plano sin datos sensibles.
export function DescargarRegistro({ log, duracionMs }: { log: ProgressEvent[]; duracionMs: number }) {
  return (
    <button type="button" className={buttonClasses('secondary', 'md')}
      onClick={() => { const ahora = new Date(); descargarRegistro(construirRegistro(log, { duracionMs, ahora }), ahora) }}>
      <Download size={13} aria-hidden="true" /> Descargar registro
    </button>
  )
}
