import { FileUp } from 'lucide-react'
import { SettingsCard } from './SettingsCard'
import { AjustesImportacion } from '../import/AjustesImportacion'

// Ajustes de Importar (#550) también en Ajustes: los mismos que en Importar, Más opciones.
export function ImportacionCard({ index = 0 }: { index?: number }) {
  return (
    <SettingsCard index={index} icon={FileUp} title="Importación"
      description="Qué hace la app antes de importar y cada cuánto te recuerda volver a hacerlo.">
      <AjustesImportacion idPrefix="ajustes-importacion" />
    </SettingsCard>
  )
}
