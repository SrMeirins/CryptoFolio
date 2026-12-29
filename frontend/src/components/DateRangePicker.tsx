import { useState, useRef, useEffect } from 'react'
import { ChevronLeft, ChevronRight, Calendar, X } from 'lucide-react'
import {
  DAYS_ES, MONTHS_ES,
  parseDate, fmtShort, getDaysInGrid, inDateRange,
} from '../utils/date'
import { Popover, iconButtonClasses } from './ui'
import { appToday, datePresets } from '../utils/datePresets'

interface Props {
  from:     string   // 'YYYY-MM-DD' o ''
  to:       string
  onChange: (from: string, to: string) => void
  /** Texto del disparador sin rango elegido. */
  placeholder?: string
  /** Lado al que se alinea el desplegable (a la derecha si el disparador está al borde derecho). */
  align?: 'left' | 'right'
  /** Último día seleccionable (p. ej. hoy); los posteriores quedan deshabilitados. */
  max?: string
}

interface DayCellProps {
  day:        string
  isFrom:     boolean
  isTo:       boolean
  isInRange:  boolean
  isToday:    boolean
  disabled:   boolean
  onClick:    () => void
  onHover:    () => void
  onHoverEnd: () => void
}

function DayCell({ day, isFrom, isTo, isInRange, isToday, disabled, onClick, onHover, onHoverEnd }: DayCellProps) {
  const isSingle = isFrom && isTo
  const isStart  = isFrom && !isSingle
  const isEnd    = isTo   && !isSingle
  const dayNum   = parseInt(day.slice(8))

  return (
    <button
      type="button"
      onClick={onClick}
      onMouseEnter={onHover}
      onMouseLeave={onHoverEnd}
      disabled={disabled}
      className={`
        relative h-8 text-xs font-medium transition-all duration-100 select-none disabled:opacity-30 disabled:pointer-events-none
        ${isInRange ? 'bg-brand/12 text-fg' : ''}
        ${isStart   ? 'rounded-l-full' : ''}
        ${isEnd     ? 'rounded-r-full' : ''}
        ${isSingle  ? 'rounded-full' : ''}
        ${!isFrom && !isTo && !isInRange ? 'hover:bg-overlay/8 rounded-full text-fg' : ''}
      `}
    >
      {/* Fondo del día seleccionado (from/to) */}
      {(isFrom || isTo) && (
        <span className="absolute inset-0 flex items-center justify-center">
          <span className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-semibold bg-brand-solid text-on-brand">
            {dayNum}
          </span>
        </span>
      )}

      {/* Número del día */}
      {!isFrom && !isTo && (
        <span className={`relative z-10 ${isToday ? 'text-brand font-bold' : ''}`}>
          {dayNum}
        </span>
      )}

      {/* Punto "hoy" */}
      {isToday && !isFrom && !isTo && (
        <span className="absolute bottom-0.5 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-brand-solid text-on-brand" />
      )}
    </button>
  )
}

export function DateRangePicker({ from, to, onChange, placeholder = 'Rango de fechas', align = 'left', max }: Props) {
  const [open,     setOpen]     = useState(false)
  const botonRef = useRef<HTMLButtonElement>(null)
  const [hover,    setHover]    = useState<string | null>(null)
  const [picking,  setPicking]  = useState<'from' | 'to'>('from')
  const [tmpFrom,  setTmpFrom]  = useState(from)
  const [tmpTo,    setTmpTo]    = useState(to)

  const now      = new Date()
  const [viewY,  setViewY]  = useState(now.getFullYear())
  const [viewM,  setViewM]  = useState(now.getMonth())

  const ref = useRef<HTMLDivElement>(null)


  function openPicker() {
    setTmpFrom(from); setTmpTo(to); setPicking('from')
    // Navegar al mes del from si existe, si no al mes actual
    const d = parseDate(from) ?? new Date()
    setViewY(d.getFullYear()); setViewM(d.getMonth())
    setOpen(true)
  }

  // El foco entra al calendario al abrirlo (#746): en un modal el portal queda al final de <body>, fuera de
  // la secuencia de Tab del diálogo, y sin esto solo se alcanzaría con el ratón.
  useEffect(() => {
    if (!open) return
    // Mientras entra con su animación el calendario aún no es enfocable: se reintenta unos instantes.
    let intentos = 0
    let id = 0
    const probar = () => {
      const b = document.querySelector<HTMLElement>('[data-modal-portal][aria-label="Elegir rango de fechas"] button:not([disabled])')
      b?.focus()
      if (document.activeElement !== b && ++intentos < 15) id = window.setTimeout(probar, 30)
    }
    id = window.setTimeout(probar, 0)
    return () => window.clearTimeout(id)
  }, [open])

  function close() { setOpen(false); setHover(null) }

  function apply(f: string, t: string) {
    const [a, b] = f && t && f > t ? [t, f] : [f, t]
    onChange(a, b)
    close()
  }

  function handleDayClick(d: string) {
    if (picking === 'from') {
      setTmpFrom(d); setTmpTo(''); setPicking('to')
    } else {
      if (!tmpFrom) { setTmpFrom(d); setPicking('to'); return }
      const [a, b] = d < tmpFrom ? [d, tmpFrom] : [tmpFrom, d]
      setTmpFrom(a); setTmpTo(b)
      setPicking('from')
      apply(a, b)
    }
  }

  function prevMonth() {
    if (viewM === 0) { setViewM(11); setViewY(y => y - 1) }
    else setViewM(m => m - 1)
  }
  function nextMonth() {
    if (viewM === 11) { setViewM(0); setViewY(y => y + 1) }
    else setViewM(m => m + 1)
  }

  function applyShortcut(f: string, t: string) {
    setTmpFrom(f); setTmpTo(t); setPicking('from')
    const d = parseDate(f) ?? new Date()
    setViewY(d.getFullYear()); setViewM(d.getMonth())
    apply(f, t)
  }

  const cells    = getDaysInGrid(viewY, viewM)
  // Hoy y los atajos en días locales de la app (#366), no en la zona del navegador.
  const todayStr = appToday()

  // Rango activo para preview (tmpFrom + hover mientras picking === 'to')
  const previewFrom = tmpFrom
  const previewTo   = picking === 'to' && hover ? hover : tmpTo

  // Etiqueta del botón trigger
  const label = from && to
    ? from === to
      ? fmtShort(from)
      : `${fmtShort(from)} – ${fmtShort(to)}`
    : from
    ? `Desde ${fmtShort(from)}`
    : placeholder

  const hasRange = !!(from || to)

  // Atajos (#366): hoy, últimos 30 días, este mes, mes pasado, este año, año pasado y todo.
  const presets = datePresets(todayStr).filter(p => !max || p.from <= max)

  return (
    <div ref={ref} className="relative">

      {/* Disparador y botón de quitar, hermanos: antes el de quitar iba dentro
          del disparador (un botón dentro de otro no es HTML válido). */}
      <div className={`flex items-center rounded-lg text-xs border transition-all ${
        hasRange
          ? 'bg-brand/10 border-brand/40 text-brand-ink'
          : 'bg-background-tertiary border-border-control text-fg-muted hover:border-fg-subtle hover:text-fg'
      }`}>
        <button
          ref={botonRef}
          type="button"
          onClick={openPicker}
          aria-expanded={open}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand"
        >
          <Calendar size={11} aria-hidden="true" />
          <span className="max-w-[160px] truncate">{label}</span>
        </button>
        {hasRange && (
          <button
            type="button"
            onClick={() => onChange('', '')}
            aria-label="Quitar filtro de fechas"
            className={iconButtonClasses('sm', false, '-ml-1 mr-0.5 size-6', 'brand')}
          >
            <X size={10} />
          </button>
        )}
      </div>

      {/* Desplegable: Popover (#240) se coloca en la ventana y se abre hacia arriba si no cabe debajo */}
      <Popover open={open} onClose={() => { close(); botonRef.current?.focus() }} anchorRef={ref} align={align === 'right' ? 'end' : 'start'}
        ariaProps={{ role: 'dialog', 'aria-label': 'Elegir rango de fechas' }}>
        <div style={{ minWidth: 280 }}>
          {/* Atajos */}
          <div className="grid grid-cols-4 gap-1 px-3 pt-3 pb-2" role="group" aria-label="Atajos de fechas">
            {[...presets, { id: 'todo', label: 'Todo', from: '', to: '' }].map(p => {
              const isActive = from === p.from && to === p.to
              return (
                <button
                  type="button"
                  key={p.id}
                  aria-pressed={isActive}
                  onClick={() => { if (p.id === 'todo') { onChange('', ''); close() } else applyShortcut(p.from, max && p.to > max ? max : p.to) }}
                  className={`py-1.5 px-1 rounded-lg text-xs font-medium transition-all focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand ${
                    isActive
                      ? 'bg-brand/20 text-brand-ink border border-brand/30'
                      : 'bg-overlay/5 text-fg-muted hover:bg-overlay/8 hover:text-fg border border-transparent'
                  }`}
                >
                  {p.label}
                </button>
              )
            })}
          </div>

          <div className="h-px bg-overlay/6 mx-3" />

          {/* Navegación mes */}
          <div className="flex items-center justify-between px-3 py-2.5">
            <button
              type="button"
              onClick={prevMonth}
              aria-label="Mes anterior"
              className={iconButtonClasses('md')}
            >
              <ChevronLeft size={14} />
            </button>
            <span className="text-sm font-semibold">
              {MONTHS_ES[viewM]} <span className="text-fg-subtle font-normal">{viewY}</span>
            </span>
            <button
              type="button"
              onClick={nextMonth}
              aria-label="Mes siguiente"
              className={iconButtonClasses('md')}
            >
              <ChevronRight size={14} />
            </button>
          </div>

          {/* Grid */}
          <div className="px-3 pb-3">
            {/* Cabecera días */}
            <div className="grid grid-cols-7 mb-1">
              {DAYS_ES.map(d => (
                <div key={d} className="text-center text-xs font-medium text-fg-subtle py-1">{d}</div>
              ))}
            </div>

            {/* Días */}
            <div className="grid grid-cols-7 gap-y-0.5">
              {cells.map((d, i) => d
                ? (
                  <DayCell
                    key={d}
                    day={d}
                    isFrom={d === previewFrom}
                    isTo={d === previewTo && previewTo !== ''}
                    isInRange={inDateRange(d, previewFrom, previewTo)}
                    isToday={d === todayStr}
                    disabled={max !== undefined && d > max}
                    onClick={() => handleDayClick(d)}
                    onHover={() => picking === 'to' && setHover(d)}
                    onHoverEnd={() => setHover(null)}
                  />
                )
                : <div key={i} />
              )}
            </div>

            {/* Indicador de selección en curso. «Hasta hoy» (#508): con un inicio
                antiguo no hace falta recorrer el calendario hasta hoy. */}
            {picking === 'to' && tmpFrom && (
              <div className="mt-2 flex items-center justify-between gap-2">
                <p className="text-xs text-fg-subtle">
                  Desde <span className="text-fg-muted">{fmtShort(tmpFrom)}</span>: elige la fecha de fin
                </p>
                <button type="button" onClick={() => { const fin = max && todayStr > max ? max : todayStr; setTmpTo(fin); setPicking('from'); apply(tmpFrom, fin) }}
                  className="shrink-0 px-2 py-1 rounded-lg text-xs font-medium bg-brand/12 text-brand-ink hover:bg-brand/20 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand">
                  Hasta hoy
                </button>
              </div>
            )}
          </div>
        </div>
      </Popover>
    </div>
  )
}
