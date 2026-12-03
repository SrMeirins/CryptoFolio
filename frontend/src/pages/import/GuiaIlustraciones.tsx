import type { Ilustracion } from './guiaDatos'

// Esquemas propios de la guía de exportación (#549): formas genéricas de una
// pantalla de exchange, sin capturas de terceros ni logotipos. Son decorativos
// (aria-hidden): el paso ya lo describe el texto.

const MARCO = 'fill-none stroke-border'
const TRAZO = 'fill-none stroke-fg-subtle'
const RESALTE = 'fill-brand/15 stroke-brand'

function Lienzo({ children }: { children: React.ReactNode }) {
  return (
    <svg viewBox="0 0 120 72" width="120" height="72" aria-hidden="true" focusable="false" className="shrink-0 rounded-lg bg-background-tertiary">
      <rect x="6" y="6" width="108" height="60" rx="5" className={MARCO} strokeWidth="1.5" />
      {children}
    </svg>
  )
}

export function IlustracionPaso({ tipo }: { tipo: Ilustracion }) {
  switch (tipo) {
    case 'menu':
      return (
        <Lienzo>
          <rect x="10" y="10" width="22" height="52" rx="3" className={TRAZO} strokeWidth="1" />
          <rect x="13" y="16" width="16" height="5" rx="2" className={TRAZO} strokeWidth="1" />
          <rect x="13" y="26" width="16" height="5" rx="2" className={RESALTE} strokeWidth="1.5" />
          <rect x="13" y="36" width="16" height="5" rx="2" className={TRAZO} strokeWidth="1" />
          <rect x="38" y="16" width="70" height="6" rx="2" className={TRAZO} strokeWidth="1" />
          <rect x="38" y="28" width="70" height="26" rx="3" className={TRAZO} strokeWidth="1" />
        </Lienzo>
      )
    case 'exportar':
      return (
        <Lienzo>
          <rect x="12" y="14" width="60" height="6" rx="2" className={TRAZO} strokeWidth="1" />
          <rect x="92" y="11" width="16" height="12" rx="3" className={RESALTE} strokeWidth="1.5" />
          <path d="M100 14v6m-3-3 3 3 3-3" className="fill-none stroke-brand" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="12" y="32" width="96" height="6" rx="2" className={TRAZO} strokeWidth="1" />
          <rect x="12" y="44" width="96" height="6" rx="2" className={TRAZO} strokeWidth="1" />
        </Lienzo>
      )
    case 'fechas':
      return (
        <Lienzo>
          <rect x="14" y="14" width="40" height="12" rx="3" className={RESALTE} strokeWidth="1.5" />
          <rect x="66" y="14" width="40" height="12" rx="3" className={RESALTE} strokeWidth="1.5" />
          <path d="M57 20h6" className={TRAZO} strokeWidth="1.5" strokeLinecap="round" />
          <rect x="14" y="34" width="20" height="10" rx="3" className={TRAZO} strokeWidth="1" />
          <rect x="40" y="34" width="20" height="10" rx="3" className="fill-brand/15 stroke-brand" strokeWidth="1.5" />
          <rect x="14" y="50" width="30" height="8" rx="3" className={TRAZO} strokeWidth="1" />
        </Lienzo>
      )
    case 'descarga':
      return (
        <Lienzo>
          <rect x="34" y="12" width="52" height="30" rx="3" className={TRAZO} strokeWidth="1" />
          <rect x="40" y="19" width="40" height="4" rx="2" className={TRAZO} strokeWidth="1" />
          <rect x="40" y="28" width="28" height="4" rx="2" className={TRAZO} strokeWidth="1" />
          <rect x="38" y="48" width="44" height="12" rx="4" className={RESALTE} strokeWidth="1.5" />
          <path d="M60 51v5m-3-2 3 2 3-2" className="fill-none stroke-brand" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </Lienzo>
      )
  }
}
