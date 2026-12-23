import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

const TABULABLE_SELECTOR = [
  'a[href]', 'area[href]', 'button', 'input', 'select', 'textarea', 'summary', 'iframe',
  '[contenteditable]', '[tabindex]',
].join(', ')

function oculto(el: HTMLElement): boolean {
  if (el.closest('[hidden], [inert]')) return true
  if (el instanceof HTMLInputElement && el.type === 'hidden') return true
  // Dentro de un <details> cerrado solo se alcanza su primer <summary>.
  const cerrado = el.closest('details:not([open])')
  if (cerrado && !(el.tagName === 'SUMMARY' && el.parentElement === cerrado)) return true
  for (let n: HTMLElement | null = el; n; n = n.parentElement) {
    const estilo = getComputedStyle(n)
    if (estilo.display === 'none' || estilo.visibility === 'hidden' || estilo.visibility === 'collapse') return true
  }
  return false
}

/**
 * Elementos que el Tab alcanza hoy dentro de `raiz`, en orden del documento:
 * sin deshabilitados, inertes, ocultos ni con tabindex negativo; con `summary`,
 * `contenteditable` e `iframe`. Se recalcula en cada Tab: el diálogo cambia de
 * contenido (pasos, botones que se habilitan) mientras está abierto.
 */
export function tabulables(raiz: HTMLElement): HTMLElement[] {
  return Array.from(raiz.querySelectorAll<HTMLElement>(TABULABLE_SELECTOR)).filter(el => {
    if (el.matches(':disabled')) return false
    const ti = el.getAttribute('tabindex')
    if (ti !== null && Number(ti) < 0) return false
    if (el.getAttribute('contenteditable') === 'false') return false
    return !oculto(el)
  })
}

// Diálogos abiertos, el último es el activo: con uno anidado, el exterior no reclama el foco.
const abiertos: HTMLElement[] = []
// Cuántos diálogos mantienen inerte cada elemento del fondo: se restaura al cerrar el último.
const inertes = new Map<Element, { cuenta: number; teniaInert: boolean }>()

// Limitación aceptada: una región «status» o «alert» anidada dentro de la página (no hermana directa del
// diálogo ni de sus ancestros) queda inerte con el diálogo abierto, como el resto del fondo. Las regiones
// que se anuncian mientras hay un modal viven en el propio diálogo o en el contenedor de avisos.
// Lo que no se vuelve inerte: regiones vivas (el lector sigue oyendo los avisos), el contenedor de toasts
// (`data-sin-inert`) y los desplegables que el diálogo pinta en un portal de <body> (`data-modal-portal`).
const VIVOS = '[aria-live], [role="status"], [role="alert"], [data-sin-inert], [data-modal-portal], script, style'
/** Piezas ajenas al árbol del diálogo que forman parte de él: los desplegables en portal y los avisos. */
const PORTAL = '[data-modal-portal], [data-sin-inert]'

/** Marca como inerte todo lo que rodea al diálogo (hermanos de él y de sus ancestros). Devuelve el deshacer. */
function aislarFondo(dialogo: HTMLElement): () => void {
  const marcados: Element[] = []
  for (let nodo: HTMLElement | null = dialogo; nodo && nodo !== document.body; nodo = nodo.parentElement) {
    for (const hermano of Array.from(nodo.parentElement?.children ?? [])) {
      if (hermano === nodo || hermano.matches(VIVOS) || hermano.contains(dialogo)) continue
      const previo = inertes.get(hermano)
      if (previo) previo.cuenta++
      else {
        inertes.set(hermano, { cuenta: 1, teniaInert: hermano.hasAttribute('inert') })
        hermano.setAttribute('inert', '')
      }
      marcados.push(hermano)
    }
  }
  return () => {
    for (const el of marcados) {
      const estado = inertes.get(el)
      if (!estado || --estado.cuenta > 0) continue
      inertes.delete(el)
      if (!estado.teniaInert) el.removeAttribute('inert')
    }
  }
}

/**
 * Comportamiento de accesibilidad común a todos los modales de la app:
 * Escape cierra, el fondo queda inerte, Tab/Shift+Tab quedan atrapados dentro
 * del diálogo (se calculan los tabulables reales en cada pulsación y un
 * `focusin` devuelve el foco si algo lo saca), el foco entra a
 * `initialFocusRef` (o al primer tabulable del diálogo si no se pasa) al abrir,
 * y se restaura al elemento que lo tenía antes al cerrar. Devuelve el ref que
 * hay que poner en el contenedor del diálogo.
 *
 * `onClose` se guarda en un ref (igual que `useClickOutside`) para que el
 * efecto se ejecute solo al montar, no en cada render por una nueva
 * identidad de función — habitual cuando el padre pasa un `onClose` inline.
 */
export function useModalA11y<T extends HTMLElement = HTMLDivElement>(
  onClose: () => void,
  initialFocusRef?: RefObject<HTMLElement | null>,
): RefObject<T> {
  const dialogRef = useRef<T>(null)
  const onCloseRef = useRef(onClose)
  // Se actualiza tras cada render (no durante él: React prohíbe escribir refs en render).
  useLayoutEffect(() => { onCloseRef.current = onClose })

  useEffect(() => {
    const dialogo = dialogRef.current
    const previouslyFocused = document.activeElement as HTMLElement | null
    const deshacerFondo = dialogo ? aislarFondo(dialogo) : () => {}
    if (dialogo) abiertos.push(dialogo)

    const initial = initialFocusRef?.current ?? (dialogo ? tabulables(dialogo)[0] : undefined)
    initial?.focus()

    function activo() { return abiertos[abiertos.length - 1] === dialogo }

    function onKeyDown(e: KeyboardEvent) {
      if (!activo()) return
      if (e.key === 'Escape') {
        e.preventDefault()
        onCloseRef.current()
        return
      }
      if (e.key !== 'Tab' || !dialogo) return
      const lista = tabulables(dialogo)
      if (lista.length === 0) { e.preventDefault(); return }
      const first = lista[0]
      const last  = lista[lista.length - 1]
      const actual = document.activeElement
      // El foco está en un desplegable en portal: gestiona su propio Tab (cierra la lista y devuelve el foco).
      if (actual instanceof Element && actual.closest(PORTAL) && !dialogo.contains(actual)) return
      const dentro = actual instanceof HTMLElement && dialogo.contains(actual)
      const enLista = dentro && lista.includes(actual)
      if (e.shiftKey && (!enLista || actual === first)) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && (!enLista || actual === last)) {
        e.preventDefault()
        first.focus()
      }
    }

    // Red de seguridad: si algo saca el foco (clic en el fondo, foco programático), vuelve al diálogo.
    function onFocusIn(e: FocusEvent) {
      if (!dialogo || !activo()) return
      const objetivo = e.target as Node | null
      if (objetivo && dialogo.contains(objetivo)) return
      if (objetivo instanceof Element && objetivo.closest(PORTAL)) return
      const lista = tabulables(dialogo)
      lista[0]?.focus()
    }

    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('focusin', onFocusIn)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('focusin', onFocusIn)
      if (dialogo) { const i = abiertos.lastIndexOf(dialogo); if (i >= 0) abiertos.splice(i, 1) }
      deshacerFondo()
      previouslyFocused?.focus()
    }
  }, [initialFocusRef])

  return dialogRef
}
