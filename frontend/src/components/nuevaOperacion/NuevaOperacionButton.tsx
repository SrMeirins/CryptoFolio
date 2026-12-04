import { Plus } from 'lucide-react'
import { Button, IconButton } from '../ui'
import { useNuevaOperacionStore } from '../../store/nuevaOperacionStore'

/**
 * Botón completo de «Nueva operación» (#551): en las cabeceras de Historial e
 * Importar y en los vacíos de primer uso, con el mismo texto, icono, color
 * (morado de acento, variante `accion`), tamaño y foco. En la barra superior va
 * el icono compacto (`NuevaOperacionIcono`); la tecla N lo abre desde cualquier pantalla.
 */
export function NuevaOperacionButton({ className = '' }: { className?: string }) {
  const abrir = useNuevaOperacionStore(s => s.setOpen)
  return (
    <Button variant="accion" size="md" aria-keyshortcuts="N" aria-label="Nueva operación" onClick={() => abrir(true)}
      icon={<Plus size={16} aria-hidden="true" />} className={`shrink-0 ${className}`}>
      <span>Nueva operación</span>
      <kbd aria-hidden="true" className="max-sm:hidden rounded border border-on-accion/40 px-1.5 text-xs mono leading-5">N</kbd>
    </Button>
  )
}

/**
 * «+» de la barra superior (#551, sexta ronda): del mismo tamaño y estilo que los
 * demás iconos de la barra, en el morado de acento, con tooltip «Nueva operación (N)».
 * En móvil, la zona pulsable crece a 44 px con un pseudoelemento sin mover la barra.
 */
export function NuevaOperacionIcono() {
  const abrir = useNuevaOperacionStore(s => s.setOpen)
  return (
    <IconButton label="Nueva operación" title="Nueva operación (N)" aria-keyshortcuts="N" onClick={() => abrir(true)}
      icon={<Plus size={16} aria-hidden="true" />}
      className="relative text-accent-purple hover:text-accent-purple hover:bg-accent-purple/10 max-sm:after:absolute max-sm:after:-inset-2 max-sm:after:content-['']" />
  )
}
