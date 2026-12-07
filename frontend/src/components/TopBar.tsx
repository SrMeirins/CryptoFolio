import { useRef, useState } from 'react'
import { Menu, SlidersHorizontal, Keyboard } from 'lucide-react'
import { StatusIndicator } from './StatusIndicator'
import { CurrencyToggle } from './CurrencyToggle'
import { ThemeToggle } from './ThemeToggle'
import { PrivacyToggle } from './PrivacyToggle'
import { NotificationsBell } from './NotificationsBell'
import { Popover, iconButtonClasses, IconButton, ICONO_BARRA } from './ui'
import { NARROW_QUERY, useMediaQuery } from '../hooks/useMediaQuery'
import { useNavStore } from '../store/navStore'
import { ShortcutsPanel } from './ShortcutsPanel'
import { useShortcutsKey } from '../hooks/useShortcutsKey'
import { useShortcutsStore } from '../store/shortcutsStore'
import { useNuevaOperacionKey } from '../hooks/useNuevaOperacionKey'
import { NuevaOperacionHost } from './NuevaOperacionHost'
import { NuevaOperacionIcono } from './nuevaOperacion/NuevaOperacionButton'

// Barra superior (#200): 64 px, igual que la cabecera de la barra lateral, para
// que sus bordes inferiores coincidan. Solo estado, moneda, tema y avisos.
// En pantallas estrechas (#499) muestra el botón del menú y agrupa moneda y
// tema en «Vista» para no cortarse. Los iconos usan la caja común de barra
// (`IconButton` tamaño `barra`, #551): 32 x 32, como el indicador de estado.
export function TopBar() {
  const narrow = useMediaQuery(NARROW_QUERY)
  const mobileOpen = useNavStore(s => s.mobileOpen)
  const setMobileOpen = useNavStore(s => s.setMobileOpen)
  const [vistaOpen, setVistaOpen] = useState(false)
  const setShortcutsOpen = useShortcutsStore(s => s.setOpen)
  useShortcutsKey()
  useNuevaOperacionKey()
  const vistaRef = useRef<HTMLButtonElement>(null)

  return (
    <div className="shrink-0 h-16 flex items-center justify-end gap-2 sm:gap-3 px-3 sm:px-5 border-b border-border bg-background-secondary min-w-0">
      {narrow && (
        <button type="button" onClick={() => setMobileOpen(true)} aria-label="Abrir el menú" aria-expanded={mobileOpen} aria-controls="menu-principal"
          className={iconButtonClasses('barra', false, 'mr-auto')}>
          <Menu size={ICONO_BARRA} aria-hidden="true" />
        </button>
      )}
      <NuevaOperacionIcono />
      <StatusIndicator />
      {narrow ? (
        <>
          <button ref={vistaRef} type="button" onClick={() => setVistaOpen(o => !o)} aria-haspopup="dialog" aria-expanded={vistaOpen}
            aria-label="Vista: moneda y tema" className={iconButtonClasses('barra', vistaOpen)}>
            <SlidersHorizontal size={ICONO_BARRA} aria-hidden="true" />
          </button>
          <Popover open={vistaOpen} onClose={() => setVistaOpen(false)} anchorRef={vistaRef} align="end"
            className="p-3 space-y-3" ariaProps={{ role: 'dialog', 'aria-label': 'Vista' }}>
            <div className="flex items-center justify-between gap-4 text-xs text-fg-muted">Moneda <CurrencyToggle /></div>
            <div className="flex items-center justify-between gap-4 text-xs text-fg-muted">Tema <ThemeToggle /></div>
          </Popover>
        </>
      ) : (
        <>
          <CurrencyToggle />
          <ThemeToggle />
        </>
      )}
      <PrivacyToggle />
      {/* Atajos de teclado (#535): también con «?» en cualquier pantalla. */}
      {/* Sin teclado físico no hace falta: en pantallas estrechas el espacio es para el menú y «Nueva operación». */}
      <span className="max-sm:hidden inline-flex"><IconButton label="Atajos de teclado" size="barra" icon={<Keyboard size={ICONO_BARRA} aria-hidden="true" />} aria-keyshortcuts="?" onClick={() => setShortcutsOpen(true)} /></span>
      <NotificationsBell />
      <ShortcutsPanel />
      <NuevaOperacionHost />
    </div>
  )
}
