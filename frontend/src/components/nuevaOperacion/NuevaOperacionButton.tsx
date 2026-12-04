import { Plus } from 'lucide-react'
import { Button } from '../ui'
import { useNuevaOperacionStore } from '../../store/nuevaOperacionStore'

/**
 * Botón de «Nueva operación» (#551): en la barra superior, siempre visible, y en
 * los vacíos de primer uso; las cabeceras de Historial e Importar no lo repiten.
 * Mismo texto, icono, color (morado de acento, variante `accion`), tamaño y foco.
 * `compacto` es la variante de la barra en pantallas estrechas: solo el icono, con
 * el mismo nombre accesible y un objetivo táctil de 44 px.
 */
export function NuevaOperacionButton({ compacto = false, className = '' }: { compacto?: boolean; className?: string }) {
  const abrir = useNuevaOperacionStore(s => s.setOpen)
  return (
    <Button variant="accion" size="md" aria-keyshortcuts="N" aria-label="Nueva operación" onClick={() => abrir(true)}
      icon={<Plus size={16} aria-hidden="true" />} className={`shrink-0 ${compacto ? 'w-11 h-11 !px-0' : ''} ${className}`}>
      <span className={compacto ? 'sr-only' : ''}>Nueva operación</span>
      {!compacto && <kbd aria-hidden="true" className="max-sm:hidden rounded border border-on-accion/40 px-1.5 text-xs mono leading-5">N</kbd>}
    </Button>
  )
}
