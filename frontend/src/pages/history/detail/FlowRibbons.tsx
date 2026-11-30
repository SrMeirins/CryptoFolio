import { useEffect, useId, useRef, useState, type RefObject } from 'react'
import { ribbonPaths, type Ribbon, type RibbonLink } from './ribbons'

// Cintas del diagrama de flujo FIFO (#556): mide las tarjetas de «Salen de» y
// «Van a» (atributos data-flow-src y data-flow-dst) y dibuja una cinta por
// enlace. Es decorativo: cada tarjeta dice en chips adónde va cada parte.
// Por debajo del ancho del diagrama en dos columnas no se pinta.

export const RIBBON_WIDTH = 64

const FILL = { tax: 'fill-warning/55', new: 'fill-info/55' } as const

function boxes(root: HTMLElement, attr: string, base: number) {
  return Object.fromEntries([...root.querySelectorAll<HTMLElement>(`[${attr}]`)].map(el => {
    const r = el.getBoundingClientRect()
    return [el.getAttribute(attr) ?? '', { top: r.top - base, height: r.height }]
  }))
}

export function FlowRibbons({ links, rootRef }: { links: readonly RibbonLink[]; rootRef: RefObject<HTMLElement> }) {
  const svgRef = useRef<SVGSVGElement>(null)
  const pattern = `trama-${useId().replace(/:/g, '')}`
  const [state, setState] = useState<{ height: number; ribbons: Ribbon[] }>({ height: 0, ribbons: [] })

  useEffect(() => {
    const root = rootRef.current
    const svg = svgRef.current
    if (!root || !svg) return
    const measure = () => {
      const r = svg.getBoundingClientRect()
      if (r.width === 0) { setState(s => (s.ribbons.length ? { height: 0, ribbons: [] } : s)); return }
      setState({ height: r.height, ribbons: ribbonPaths(boxes(root, 'data-flow-src', r.top), boxes(root, 'data-flow-dst', r.top), links, RIBBON_WIDTH) })
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(root)
    return () => ro.disconnect()
  }, [links, rootRef])

  return (
    <svg ref={svgRef} aria-hidden="true" data-cintas="" width={RIBBON_WIDTH} height={state.height || undefined}
      viewBox={`0 0 ${RIBBON_WIDTH} ${Math.max(state.height, 1)}`} preserveAspectRatio="none"
      className="hidden @md:block row-start-1 col-start-2 h-full overflow-visible text-fg">
      <defs>
        <pattern id={pattern} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="6" height="6" fill="currentColor" opacity=".1" />
          <rect width="2" height="6" fill="currentColor" opacity=".35" />
        </pattern>
      </defs>
      {state.ribbons.map(r => (
        r.fate === 'move'
          ? <path key={r.d} d={r.d} fill={`url(#${pattern})`} />
          : <path key={r.d} d={r.d} className={FILL[r.fate]} />
      ))}
    </svg>
  )
}
