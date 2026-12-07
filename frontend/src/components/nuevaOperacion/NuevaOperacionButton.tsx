import { Plus } from 'lucide-react'
import { Button, IconButton, ICONO_BARRA } from '../ui'
import { useNuevaOperacionStore } from '../../store/nuevaOperacionStore'

/**
 * Botón completo de «Nueva operación» (#551): en las cabeceras de Historial e
 * Importar y en los vacíos de primer uso, con el mismo texto, icono, color
 * (morado de acento, variante `accion`) y foco. Toma el tamaño de los botones de
 * su zona (séptima ronda): `sm` en la cabecera del Historial, como «Exportar» y
 * «Más», y `md` en la de Importar (cuyos textos no bajan de 14 px, como «Empezar de
 * nuevo») y en los vacíos, como «Importar». El borde transparente iguala la altura de los
 * botones secundarios, que llevan borde de 1 px. En móvil, «Exportar» y «Más» se
 * quedan en icono (28 px) y este conserva el texto: el padding de 5 px lo iguala. En la barra superior va el icono
 * compacto (`NuevaOperacionIcono`); la tecla N lo abre desde cualquier pantalla.
 */
export function NuevaOperacionButton({ size = 'md', className = '' }: { size?: 'sm' | 'md'; className?: string }) {
  const abrir = useNuevaOperacionStore(s => s.setOpen)
  const sm = size === 'sm'
  return (
    <Button variant="accion" size={size} aria-keyshortcuts="N" aria-label="Nueva operación" onClick={() => abrir(true)}
      icon={<Plus size={sm ? 14 : 16} aria-hidden="true" />} className={`shrink-0 border border-transparent ${sm ? 'gap-1.5 max-sm:py-[5px]' : ''} ${className}`}>
      <span>Nueva operación</span>
      <kbd aria-hidden="true" className={`max-sm:hidden rounded border border-on-accion/40 mono ${sm ? 'px-1 text-[10px] leading-3.5' : 'px-1.5 text-xs leading-5'}`}>N</kbd>
    </Button>
  )
}

/**
 * «+» de la barra superior (#551): el icono de barra común, como los demás de la
 * barra (séptima ronda); solo cambia el color, el morado de acento. Tooltip
 * «Nueva operación (N)».
 */
export function NuevaOperacionIcono() {
  const abrir = useNuevaOperacionStore(s => s.setOpen)
  return (
    <IconButton label="Nueva operación" title="Nueva operación (N)" aria-keyshortcuts="N" onClick={() => abrir(true)}
      size="barra" tone="accion" icon={<Plus size={ICONO_BARRA} aria-hidden="true" />} />
  )
}
