import { useRef, useState } from 'react'
import { Menu, SlidersHorizontal, Keyboard, Plus } from 'lucide-react'
import { StatusIndicator } from './StatusIndicator'
import { CurrencyToggle } from './CurrencyToggle'
import { ThemeToggle } from './ThemeToggle'
import { PrivacyToggle } from './PrivacyToggle'
import { NotificationsBell } from './NotificationsBell'
import { Popover, iconButtonClasses, IconButton, buttonClasses } from './ui'
import { NARROW_QUERY, useMediaQuery } from '../hooks/useMediaQuery'
import { useNavStore } from '../store/navStore'
import { ShortcutsPanel } from './ShortcutsPanel'
import { useShortcutsKey } from '../hooks/useShortcutsKey'
import { useShortcutsStore } from '../store/shortcutsStore'
import { useNuevaOperacionStore } from '../store/nuevaOperacionStore'
import { useNuevaOperacionKey } from '../hooks/useNuevaOperacionKey'
import { NuevaOperacionHost } from './NuevaOperacionHost'

// Barra superior (#200): 64 px, igual que la cabecera de la barra lateral, para
// que sus bordes inferiores coincidan. Solo estado, moneda, tema y avisos.
// En pantallas estrechas (#499) muestra el botón del menú y agrupa moneda y
// tema en «Vista» para no cortarse.
export function TopBar() {
  const narrow = useMediaQuery(NARROW_QUERY)
  const mobileOpen = useNavStore(s => s.mobileOpen)
  const setMobileOpen = useNavStore(s => s.setMobileOpen)
  const [vistaOpen, setVistaOpen] = useState(false)
  const setShortcutsOpen = useShortcutsStore(s => s.setOpen)
  useShortcutsKey()
  useNuevaOperacionKey()
  const abrirNuevaOperacion = useNuevaOperacionStore(s => s.setOpen)
  const vistaRef = useRef<HTMLButtonElement>(null)

  return (
    <div className="shrink-0 h-16 flex items-center justify-end gap-2 sm:gap-3 px-3 sm:px-5 border-b border-border bg-background-secondary min-w-0">
      {narrow && (
        <button type="button" onClick={() => setMobileOpen(true)} aria-label="Abrir el menú" aria-expanded={mobileOpen} aria-controls="menu-principal"
          className={iconButtonClasses('md', false, 'mr-auto')}>
          <Menu size={18} aria-hidden="true" />
        </button>
      )}
      <button type="button" onClick={() => abrirNuevaOperacion(true)} aria-keyshortcuts="N" aria-label="Nueva operación"
        className={buttonClasses('primary', 'sm', 'flex gap-1.5 shrink-0')}>
        <Plus size={14} aria-hidden="true" />
        <span className="max-sm:hidden">Nueva operación</span>
        <kbd aria-hidden="true" className="max-sm:hidden rounded border border-on-brand/40 px-1 text-[10px] mono leading-4">N</kbd>
      </button>
      <StatusIndicator />
      {narrow ? (
        <>
          <button ref={vistaRef} type="button" onClick={() => setVistaOpen(o => !o)} aria-haspopup="dialog" aria-expanded={vistaOpen}
            aria-label="Vista: moneda y tema" className={iconButtonClasses('md')}>
            <SlidersHorizontal size={16} aria-hidden="true" />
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
      <IconButton label="Atajos de teclado" icon={<Keyboard size={16} aria-hidden="true" />} aria-keyshortcuts="?" onClick={() => setShortcutsOpen(true)} />
      <NotificationsBell />
      <ShortcutsPanel />
      <NuevaOperacionHost />
    </div>
  )
}
