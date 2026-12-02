import { useEffect } from 'react'
import { useNuevaOperacionStore } from '../store/nuevaOperacionStore'
import { isTypingTarget } from '../utils/fiscalHeader'

/** Tecla «N» (#505, #551): abre «Nueva operación» en cualquier pantalla, salvo al escribir o con un diálogo abierto. */
export function esAtajoNuevaOperacion(e: Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'defaultPrevented'>, activo: Element | null, dialogoAbierto: boolean): boolean {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || dialogoAbierto) return false
  if (e.key !== 'n' && e.key !== 'N') return false
  return !isTypingTarget(activo) && !activo?.closest('[role="menu"], [role="listbox"], [role="tablist"]')
}

export function useNuevaOperacionKey(): void {
  const setOpen = useNuevaOperacionStore(s => s.setOpen)
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const dialogo = !!document.querySelector('[role="dialog"][aria-modal="true"]')
      if (!esAtajoNuevaOperacion(e, document.activeElement, dialogo)) return
      e.preventDefault()
      setOpen(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setOpen])
}
