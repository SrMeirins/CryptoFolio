import { Link } from 'react-router-dom'
import { HardDrive, X } from 'lucide-react'
import { cardClasses, iconButtonClasses } from '../../components/ui'
import type { AvisoWallets as Variante } from './avisoWallets'

const TEXTOS: Record<Variante, { titulo: string; cuerpo: string }> = {
  inicial: {
    titulo: 'Configura tus wallets antes de importar',
    cuerpo: 'Si retiras a wallets propias (Tangem, Ledger, Trezor…), créalas para que los retiros no cuenten como ventas.',
  },
  retiros: {
    titulo: 'Hay retiros sin destino: asígnalos o crea la wallet',
    cuerpo: 'Si tus retiros van a wallets propias, créalas para que no cuenten como ventas.',
  },
}

/** Consejo de una línea en el paso «Subir» de Importar, con enlace a Wallets (#727). */
export function AvisoWallets({ variante, onDismiss }: { variante: Variante; onDismiss: () => void }) {
  const { titulo, cuerpo } = TEXTOS[variante]
  return (
    <div role="note" className={cardClasses('sm', 'border-brand/30 bg-brand/5')}>
      <div className="flex items-start gap-3">
        <HardDrive size={16} className="text-brand shrink-0 mt-0.5" aria-hidden="true" />
        <p className="text-xs text-fg-muted leading-relaxed min-w-0 flex-1">
          <span className="font-medium text-sm text-fg">{titulo}.</span>{' '}
          {cuerpo}{' '}
          <Link to="/settings?tab=wallets" className="text-brand-ink underline underline-offset-2 hover:no-underline">Ir a Wallets</Link>
        </p>
        <button type="button" onClick={onDismiss} aria-label="Cerrar aviso" className={iconButtonClasses('sm', false)}>
          <X size={16} />
        </button>
      </div>
    </div>
  )
}
