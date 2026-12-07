import { Plus } from 'lucide-react'
import { Button, IconButton } from '../ui'
import { useNuevaOperacionStore } from '../../store/nuevaOperacionStore'

/**
 * Botón completo de «Nueva operación» (#551): en las cabeceras de Historial e
 * Importar y en los vacíos de primer uso, con el mismo texto, icono, color
 * (morado de acento, variante `accion`) y foco. Toma el tamaño de los botones de
 * su zona (séptima ronda): `sm` en las cabeceras, como «Exportar» y «Más», y `md`
 * en los vacíos, como «Importar». El borde transparente iguala la altura de los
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
 * «+» de la barra superior (#551): con la caja del botón de privacidad, su vecino
 * con borde (séptima ronda): 32 x 32, radio de 8 px, borde de 1 px e icono de 15,
 * en el morado de acento y con tooltip «Nueva operación (N)». En móvil, la zona
 * pulsable crece a 44 px con un pseudoelemento sin mover la barra.
 */
export function NuevaOperacionIcono() {
  const abrir = useNuevaOperacionStore(s => s.setOpen)
  return (
    <IconButton label="Nueva operación" title="Nueva operación (N)" aria-keyshortcuts="N" onClick={() => abrir(true)}
      icon={<Plus size={15} aria-hidden="true" />}
      className="relative size-8 p-0 border border-accent-purple/40 text-accent-purple hover:text-accent-purple hover:bg-accent-purple/10 max-sm:after:absolute max-sm:after:-inset-1.5 max-sm:after:content-['']" />
  )
}
