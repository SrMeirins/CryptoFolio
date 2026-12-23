import { useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { ArrowLeftRight, Coins, Search, TrendingDown, TrendingUp, type LucideIcon } from 'lucide-react'
import type { CatalogData, OperationType } from '../../api/portfolio'
import { fieldClasses } from '../ui'
import { InfoTooltip } from '../InfoTooltip'
import { filtrarTipos, grupoDe, GRUPOS, leerRecientes, nombreFiscal, type GrupoTipo } from './tiposOperacion'

// Icono y tono de cada grupo: lo mismo en el paso 1 que en el resto del diálogo.
const ESTILO_GRUPO: Record<GrupoTipo, { icono: LucideIcon; tono: string }> = {
  compras: { icono: TrendingUp, tono: 'bg-positive/12 text-positive-ink' },
  ventas: { icono: TrendingDown, tono: 'bg-negative/12 text-negative-ink' },
  movimientos: { icono: ArrowLeftRight, tono: 'bg-brand/12 text-brand-ink' },
  ingresos: { icono: Coins, tono: 'bg-accent-purple/12 text-accent-purple' },
}

/** Efecto fiscal del tipo sin siglas ni abreviaturas («G/P Patrimonial»). */
const SIN_SIGLAS: Record<string, string> = {
  'G/P Patrimonial': 'Ganancia o pérdida patrimonial',
  'Rendimiento Cap. Mob.': 'Rendimiento del capital mobiliario',
  'Base general': 'Base general: ganancia no derivada de transmisión',
  'Gasto Deducible': 'Gasto deducible',
  'Pérdida Patrimonial': 'Pérdida patrimonial',
}
/** Tipos que no se ofrecen para una operación nueva, solo al catalogar una de un CSV. */
const SOLO_AL_CATALOGAR = new Set(['IGNORED'])

function efectoBreve(op: OperationType): string {
  return SIN_SIGLAS[op.badge] ?? op.badge
}

/**
 * Paso 1 de «Nueva operación» (#551): tipos agrupados en tarjetas con icono y
 * nombre, buscador y filtros por grupo. La explicación de cada tipo va en su
 * «?», no a la vista. Flechas para moverse; Intro en el buscador elige el primero.
 */
export function TypeStep({ catalog, onSelect, soloTiposPropios = false }: {
  catalog: CatalogData; onSelect: (op: OperationType) => void
  /** Al catalogar una operación de un CSV solo valen los tipos de la base de datos (sin «Traspaso», #676). */
  soloTiposPropios?: boolean
}) {
  const [busqueda, setBusqueda] = useState('')
  const [grupo, setGrupo] = useState<GrupoTipo | null>(null)
  const [recientes] = useState(leerRecientes)
  const lista = useRef<HTMLDivElement>(null)

  // «Ignorar» solo tiene sentido al catalogar una fila de un CSV: una operación nueva que no cuenta no se registra (#551).
  const tipos = useMemo(() => (soloTiposPropios ? catalog.operations.filter(o => !o.savedAs) : catalog.operations.filter(o => !SOLO_AL_CATALOGAR.has(o.id))), [catalog.operations, soloTiposPropios])
  const resultados = useMemo(() => filtrarTipos(tipos, busqueda, grupo), [tipos, busqueda, grupo])
  const recientesVisibles = useMemo(() => {
    if (busqueda || grupo) return []
    return recientes.map(id => resultados.find(o => o.id === id)).filter((o): o is OperationType => !!o)
  }, [recientes, resultados, busqueda, grupo])
  // Con búsqueda o filtro la lista es plana; sin ellos, por grupos.
  const porGrupo = useMemo(() => GRUPOS.map(g => ({ ...g, tipos: resultados.filter(o => grupoDe(o) === g.id) })).filter(g => g.tipos.length > 0), [resultados])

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
    const sube = e.key === 'ArrowUp' || e.key === 'ArrowLeft'
    const baja = e.key === 'ArrowDown' || e.key === 'ArrowRight'
    if (baja) { e.preventDefault(); lis[Math.min(i + 1, lis.length - 1)].focus() }
    if (sube) {
      e.preventDefault()
      if (i === 0) document.getElementById('buscar-tipo')?.focus()
      else lis[i - 1].focus()
    }
  }

  const tarjeta = (op: OperationType, clave: string) => {
    const { icono: Icono, tono } = ESTILO_GRUPO[grupoDe(op)]
    const fiscal = nombreFiscal(op)
    return (
      <div key={clave} className="relative">
        <button type="button" data-tipo={op.id} onClick={() => onSelect(op)}
          className="w-full flex items-center gap-3 rounded-xl border border-border bg-background-card px-3 py-3 pr-12 text-left transition-colors hover:border-brand/50 hover:bg-background-tertiary/60 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand">
          <span aria-hidden="true" className={`shrink-0 w-10 h-10 rounded-lg grid place-items-center ${tono}`}><Icono size={20} /></span>
          <span className="min-w-0">
            <span className="block text-base font-medium text-fg leading-snug">{op.label}</span>
            {/* Qué es, en palabras llanas; el efecto fiscal, aparte y breve (#551). */}
            <span className="text-sm text-fg-muted line-clamp-1">{op.description}</span>
            <span className="block text-sm text-fg-subtle">{fiscal === 'Permuta' ? `Permuta. ${efectoBreve(op)}` : efectoBreve(op)}</span>
          </span>
        </button>
        <span className="absolute right-3 top-1/2 -translate-y-1/2">
          <InfoTooltip grande label={`Ayuda sobre ${op.label}`} direction="up"><p>{op.helper}</p>{op.example && <p className="mt-1 italic">{op.example}</p>}</InfoTooltip>
        </span>
      </div>
    )
  }

  return (
    <div className="p-5 space-y-4">
      <div className="relative">
        <Search size={18} aria-hidden="true" className="absolute left-3.5 top-1/2 -translate-y-1/2 text-fg-subtle" />
        <input id="buscar-tipo" type="search" autoFocus value={busqueda} onChange={e => setBusqueda(e.target.value)} onKeyDown={enBuscador}
          placeholder="Buscar: compra, venta, staking..." aria-label="Buscar tipo de operación"
          className={`${fieldClasses()} h-11 pl-11 text-base`} />
      </div>

      <div role="group" aria-label="Filtrar por grupo" className="flex flex-wrap gap-2">
        {[{ id: null, label: 'Todos' }, ...GRUPOS].map(g => (
          <button key={g.id ?? 'todos'} type="button" aria-pressed={grupo === g.id} onClick={() => setGrupo(g.id)}
            className={`h-9 px-4 rounded-full text-sm font-medium border transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand ${grupo === g.id
              ? 'bg-brand-solid text-on-brand border-transparent' : 'border-border text-fg-muted hover:text-fg hover:bg-background-tertiary'}`}>
            {g.label}
          </button>
        ))}
      </div>

      <p role="status" className="sr-only">{resultados.length === 1 ? '1 tipo' : `${resultados.length} tipos`}</p>

      <div ref={lista} onKeyDown={enLista} className="space-y-5">
        {recientesVisibles.length > 0 && (
          <section aria-labelledby="tipos-recientes" className="space-y-2">
            <h3 id="tipos-recientes" className="text-sm font-semibold text-fg">Recientes</h3>
            <div className="grid gap-2 sm:grid-cols-2">{recientesVisibles.map(op => tarjeta(op, `r-${op.id}`))}</div>
          </section>
        )}
        {resultados.length === 0 ? (
          <p className="px-1 py-8 text-center text-base text-fg-muted">Ningún tipo coincide con «{busqueda}». Prueba con otra palabra o quita el filtro.</p>
        ) : (
          porGrupo.map(g => (
            <section key={g.id} aria-labelledby={`grupo-${g.id}`} className="space-y-2">
              <h3 id={`grupo-${g.id}`} className="text-sm font-semibold text-fg">{g.label}</h3>
              <div className="grid gap-2 sm:grid-cols-2">{g.tipos.map(op => tarjeta(op, op.id))}</div>
            </section>
          ))
        )}
      </div>
    </div>
  )
}
