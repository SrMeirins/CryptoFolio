import { useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { ChevronRight, Search } from 'lucide-react'
import type { CatalogData, OperationType } from '../../api/portfolio'
import { fieldClasses } from '../ui'
import { filtrarTipos, GRUPOS, leerRecientes, nombreFiscal, type GrupoTipo } from './tiposOperacion'

// Mismos tonos que badgeClasses (#199).
const BADGE_COLORS: Record<string, string> = {
  green: 'bg-positive/12 text-positive-ink',
  red:   'bg-negative/12 text-negative-ink',
  blue:  'bg-brand/12 text-brand-ink',
  gray:  'bg-overlay/8 text-fg-muted',
  amber: 'bg-warning/12 text-warning-ink',
}

/**
 * Paso 1 de «Nueva operación» (#551): buscador de tipos, filtros por grupo y
 * los usados hace poco. Flechas para moverse por la lista; Intro en el buscador
 * elige el primer resultado.
 */
export function TypeStep({ catalog, onSelect }: { catalog: CatalogData; onSelect: (op: OperationType) => void }) {
  const [busqueda, setBusqueda] = useState('')
  const [grupo, setGrupo] = useState<GrupoTipo | null>(null)
  const [recientes] = useState(leerRecientes)
  const lista = useRef<HTMLDivElement>(null)

  const resultados = useMemo(() => filtrarTipos(catalog.operations, busqueda, grupo), [catalog.operations, busqueda, grupo])
  const recientesVisibles = useMemo(() => {
    if (busqueda || grupo) return []
    return recientes.map(id => resultados.find(o => o.id === id)).filter((o): o is OperationType => !!o)
  }, [recientes, resultados, busqueda, grupo])

  function botones(): HTMLButtonElement[] {
    return Array.from(lista.current?.querySelectorAll<HTMLButtonElement>('button[data-tipo]') ?? [])
  }

  function enBuscador(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' && resultados[0]) { e.preventDefault(); onSelect(resultados[0]) }
    if (e.key === 'ArrowDown') { e.preventDefault(); botones()[0]?.focus() }
  }

  function enLista(e: KeyboardEvent<HTMLDivElement>) {
    const lis = botones()
    const i = lis.indexOf(document.activeElement as HTMLButtonElement)
    if (i < 0) return
    if (e.key === 'ArrowDown') { e.preventDefault(); lis[Math.min(i + 1, lis.length - 1)].focus() }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (i === 0) document.getElementById('buscar-tipo')?.focus()
      else lis[i - 1].focus()
    }
  }

  const fila = (op: OperationType, clave: string) => {
    const fiscal = nombreFiscal(op)
    return (
      <button type="button" key={clave} data-tipo={op.id} onClick={() => onSelect(op)}
        className="w-full flex items-center justify-between gap-3 px-4 py-3 hover:bg-background-tertiary/60 focus-visible:bg-background-tertiary/60 transition-colors text-left group">
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mb-0.5">
            <span className="text-sm font-medium text-fg">{op.label}</span>
            {fiscal !== op.label && <span className="text-xs px-1.5 py-0.5 rounded-full font-medium bg-accent-purple/12 text-accent-purple">{fiscal}</span>}
            <span className={`text-xs px-1.5 py-0.5 rounded-full font-medium ${BADGE_COLORS[op.badgeColor]}`}>{op.badge}</span>
          </div>
          <p className="text-xs text-fg-subtle">{op.description}</p>
        </div>
        <ChevronRight size={13} aria-hidden="true" className="text-fg-subtle group-hover:text-brand shrink-0" />
      </button>
    )
  }

  return (
    <div className="p-4 space-y-3">
      <div className="relative">
        <Search size={14} aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-fg-subtle" />
        <input id="buscar-tipo" type="search" autoFocus value={busqueda} onChange={e => setBusqueda(e.target.value)} onKeyDown={enBuscador}
          placeholder="Buscar tipo: compra, venta, staking, traspaso..." aria-label="Buscar tipo de operación"
          className={`${fieldClasses()} pl-9`} />
      </div>

      <div role="group" aria-label="Filtrar por grupo" className="flex flex-wrap gap-1.5">
        {[{ id: null, label: 'Todos' }, ...GRUPOS].map(g => (
          <button key={g.id ?? 'todos'} type="button" aria-pressed={grupo === g.id} onClick={() => setGrupo(g.id)}
            className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors ${grupo === g.id
              ? 'bg-brand-solid text-on-brand border-transparent' : 'border-border text-fg-muted hover:text-fg hover:bg-background-tertiary'}`}>
            {g.label}
          </button>
        ))}
      </div>

      <p role="status" className="sr-only">{resultados.length === 1 ? '1 tipo' : `${resultados.length} tipos`}</p>

      <div ref={lista} onKeyDown={enLista} className="space-y-3">
        {recientesVisibles.length > 0 && (
          <section aria-labelledby="tipos-recientes" className="rounded-xl border border-border overflow-hidden">
            <h3 id="tipos-recientes" className="px-4 py-2 bg-background-tertiary text-xs font-semibold uppercase tracking-wider text-fg-subtle">Recientes</h3>
            <div className="divide-y divide-border/40">{recientesVisibles.map(op => fila(op, `r-${op.id}`))}</div>
          </section>
        )}
        {resultados.length === 0 ? (
          <p className="px-1 py-6 text-center text-sm text-fg-subtle">Ningún tipo coincide con «{busqueda}». Prueba con otra palabra o quita el filtro.</p>
        ) : (
          <div className="rounded-xl border border-border overflow-hidden divide-y divide-border/40">
            {resultados.map(op => fila(op, op.id))}
          </div>
        )}
      </div>
    </div>
  )
}
